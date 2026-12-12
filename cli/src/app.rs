//! The running desktop app, reached the way outside agents reach it (src/mcp/pipe.ts): a local socket (a
//! named pipe on Windows) per user, a first line naming the agent, then MCP's JSON-RPC a line at a time.
//! Changes made through it show in the app's window at once.

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;

const SLUG: &str = "lemon";

/// The app's pipe: $LEMON_MCP_PIPE, else `<tmp>/lemon-mcp-<user>.sock` (`\\.\pipe\lemon-mcp-<user>` on Windows).
pub fn pipe_path() -> PathBuf {
    if let Ok(p) = std::env::var("LEMON_MCP_PIPE") {
        return PathBuf::from(p);
    }
    let user: String = ["USER", "LOGNAME", "USERNAME"]
        .iter()
        .find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()))
        .unwrap_or_else(|| "user".into())
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '_' || c == '.' || c == '-' { c } else { '_' })
        .collect();
    if cfg!(windows) {
        PathBuf::from(format!(r"\\.\pipe\{SLUG}-mcp-{user}"))
    } else {
        std::env::temp_dir().join(format!("{SLUG}-mcp-{user}.sock"))
    }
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
