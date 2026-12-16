//! The running desktop app, reached the way outside agents reach it (src/mcp/pipe.ts): a local socket (a
//! named pipe on Windows) per user, a first line naming the agent, then MCP's JSON-RPC a line at a time.
//! Changes made through it show in the app's window at once.

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;

const SLUG: &str = "lemon";

/// The app's pipe: $LEMON_MCP_PIPE, else `<tmp>/lemon-mcp-<user>.sock` (`\\.\pipe\lemon-mcp-<user>` on Windows).
/// It must be the very name the app and `lemon serve` listen at (src/mcp/pipe.ts), so the user and the
/// temporary folder are found as Node finds them.
pub fn pipe_path() -> PathBuf {
    if let Some(p) = std::env::var_os("LEMON_MCP_PIPE").filter(|p| !p.is_empty()) {
        return PathBuf::from(p);
    }
    let user = pipe_safe(&user_name());
    if cfg!(windows) {
        PathBuf::from(format!(r"\\.\pipe\{SLUG}-mcp-{user}"))
    } else {
        temp_dir().join(format!("{SLUG}-mcp-{user}.sock"))
    }
}

/// The user's name as Node's `os.userInfo()` gives it (the system's account, not $USER, which a
/// container, sudo or cron may leave unset or set to someone else), else $USER, $LOGNAME or $USERNAME,
/// else "user": the same order as src/mcp/pipe.ts.
fn user_name() -> String {
    account_name()
        .filter(|n| !n.is_empty())
        .or_else(|| ["USER", "LOGNAME", "USERNAME"].iter().find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty())))
        .unwrap_or_else(|| "user".into())
}

/// The effective user's entry in the password database (what libuv's uv_os_get_passwd reads).
#[cfg(unix)]
fn account_name() -> Option<String> {
    let uid = unsafe { libc::geteuid() };
    let mut buf: Vec<libc::c_char> = vec![0; 4096];
    loop {
        let mut pwd: libc::passwd = unsafe { std::mem::zeroed() };
        let mut found: *mut libc::passwd = std::ptr::null_mut();
        let rc = unsafe { libc::getpwuid_r(uid, &mut pwd, buf.as_mut_ptr(), buf.len(), &mut found) };
        if rc == libc::ERANGE && buf.len() < 1 << 20 {
            buf.resize(buf.len() * 2, 0);
            continue;
        }
        if rc != 0 || found.is_null() || pwd.pw_name.is_null() {
            return None;
        }
        return Some(unsafe { std::ffi::CStr::from_ptr(pwd.pw_name) }.to_string_lossy().into_owned());
    }
}

/// The signed-in account's name (what libuv's uv_os_get_passwd reads).
#[cfg(windows)]
fn account_name() -> Option<String> {
    #[link(name = "advapi32")]
    unsafe extern "system" {
        fn GetUserNameW(buffer: *mut u16, size: *mut u32) -> i32;
    }
    let mut buf = [0u16; 257];
    let mut len = buf.len() as u32;
    if unsafe { GetUserNameW(buf.as_mut_ptr(), &mut len) } == 0 {
        return None;
    }
    // `len` counts the closing NUL.
    Some(String::from_utf16_lossy(&buf[..(len as usize).saturating_sub(1)]))
}

/// The name with what can't go in a pipe's name made `_`: pipe.ts's `/[^\w.-]/g`, which replaces each
/// UTF-16 unit of anything but ASCII letters, digits, `_`, `.` and `-`.
fn pipe_safe(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        if c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-') {
            out.push(c);
        } else {
            out.extend(std::iter::repeat_n('_', c.len_utf16()));
        }
    }
    out
}

/// Node's `os.tmpdir()` on Unix: $TMPDIR, $TMP or $TEMP (the first that is set), else /tmp. Rust's own
/// `temp_dir()` reads only $TMPDIR.
#[cfg(unix)]
fn temp_dir() -> PathBuf {
    let dir = ["TMPDIR", "TMP", "TEMP"].iter().find_map(|k| std::env::var_os(k).filter(|v| !v.is_empty())).unwrap_or_else(|| "/tmp".into());
    PathBuf::from(dir)
}

#[cfg(windows)]
fn temp_dir() -> PathBuf {
    std::env::temp_dir()
}

pub trait Duplex: Read + Write + Send {
    fn split(&self) -> Result<Box<dyn Duplex>>;
}

#[cfg(unix)]
impl Duplex for std::os::unix::net::UnixStream {
    fn split(&self) -> Result<Box<dyn Duplex>> {
        Ok(Box::new(self.try_clone()?))
    }
}

#[cfg(windows)]
impl Duplex for std::fs::File {
    fn split(&self) -> Result<Box<dyn Duplex>> {
        Ok(Box::new(self.try_clone()?))
    }
}

/// Connects to the app and says which agent this is; None when the app isn't running.
pub fn connect(agent: &str) -> Option<Box<dyn Duplex>> {
    let path = pipe_path();
    #[cfg(unix)]
    let stream: Option<Box<dyn Duplex>> = std::os::unix::net::UnixStream::connect(&path).ok().map(|s| Box::new(s) as Box<dyn Duplex>);
    #[cfg(windows)]
    let stream: Option<Box<dyn Duplex>> = std::fs::OpenOptions::new().read(true).write(true).open(&path).ok().map(|s| Box::new(s) as Box<dyn Duplex>);
    let mut stream = stream?;
    writeln!(stream, "{}", json!({ "agent": agent })).ok()?;
    Some(stream)
}

pub fn running() -> bool {
    let path = pipe_path();
    #[cfg(unix)]
    {
        std::os::unix::net::UnixStream::connect(&path).is_ok()
    }
    #[cfg(windows)]
    {
        path.exists()
    }
}

/// An MCP client of the app: enough to list and call its tools.
pub struct AppClient {
    out: Box<dyn Duplex>,
    input: BufReader<Box<dyn Duplex>>,
    next: u64,
}

impl AppClient {
    pub fn connect(agent: &str) -> Result<AppClient> {
        let out = connect(agent).ok_or_else(|| anyhow!("Lemon isn't open. Start the app, or leave out --app to work headless."))?;
        let input = BufReader::new(out.split()?);
        let mut c = AppClient { out, input, next: 1 };
        c.request("initialize", json!({ "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "lemon-cli", "version": env!("CARGO_PKG_VERSION") } }))?;
        c.send(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))?;
        Ok(c)
    }

    fn send(&mut self, msg: Value) -> Result<()> {
        writeln!(self.out, "{msg}").context("The app closed the connection.")?;
        self.out.flush()?;
        Ok(())
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value> {
        let id = self.next;
        self.next += 1;
        self.send(json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }))?;
        loop {
            let mut line = String::new();
            if self.input.read_line(&mut line)? == 0 {
                bail!("The app closed the connection.");
            }
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            if msg.get("id").and_then(Value::as_u64) != Some(id) {
                continue;
            }
            if let Some(e) = msg.get("error") {
                bail!("{}", e.get("message").and_then(Value::as_str).unwrap_or("The app refused the call."));
            }
            return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
        }
    }

    pub fn call_tool(&mut self, name: &str, args: Value) -> Result<Value> {
        self.request("tools/call", json!({ "name": name, "arguments": args }))
    }

    pub fn tools(&mut self) -> Result<Vec<(String, String)>> {
        let r = self.request("tools/list", json!({}))?;
        Ok(r["tools"]
            .as_array()
            .map(|a| a.iter().map(|t| (t["name"].as_str().unwrap_or("").to_string(), t["description"].as_str().unwrap_or("").to_string())).collect())
            .unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn escapes_a_name_as_the_app_does() {
        // src/mcp/pipe.ts: `name.replace(/[^\w.-]/g, "_")`, a `_` for each UTF-16 unit.
        assert_eq!(pipe_safe("ana.b-c_1"), "ana.b-c_1");
        assert_eq!(pipe_safe("DOMAIN\\josé m"), "DOMAIN_jos__m");
        assert_eq!(pipe_safe("🍋"), "__");
    }

    #[cfg(unix)]
    #[test]
    fn names_the_user_by_the_account_not_the_environment() {
        // A container may run as a user id with no entry; then there is nothing to compare.
        let Some(name) = account_name() else { return };
        assert_eq!(user_name(), name);
    }
}
