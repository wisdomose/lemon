//! The engine host: Lemon's TypeScript engine (src/cli/host.ts, built to out/cli/host.mjs), run with Node
//! as a child process. One JSON message a line each way: requests carry an id and get an answer with the
//! same id; the engine's notifications ("agent", "changed", "mcp") have none and go to every subscriber.

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// A notification from the engine.
#[derive(Clone, Debug)]
pub struct Note {
    pub method: String,
    pub params: Value,
}

type Pending = Arc<Mutex<HashMap<u64, Sender<Result<Value>>>>>;
type Subscribers = Arc<Mutex<Vec<Sender<Note>>>>;

pub struct Host {
    child: Mutex<Child>,
    stdin: Mutex<ChildStdin>,
    next: AtomicU64,
    pending: Pending,
    subscribers: Subscribers,
}

/// Where the engine is: $LEMON_ENGINE, or out/cli/host.mjs in a folder above the executable or the
/// current folder (a build from source), or beside the executable (an installed CLI).
pub fn engine_path() -> Result<PathBuf> {
    if let Ok(p) = std::env::var("LEMON_ENGINE") {
        return Ok(PathBuf::from(p));
    }
    let mut starts: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        let exe = exe.canonicalize().unwrap_or(exe);
        if let Some(dir) = exe.parent() {
            starts.push(dir.to_path_buf());
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        starts.push(cwd);
    }
    for start in &starts {
        let beside = start.join("engine").join("host.mjs");
        if beside.exists() {
            return Ok(beside);
        }
        for dir in start.ancestors() {
            let built = dir.join("out").join("cli").join("host.mjs");
            if built.exists() {
                return Ok(built);
            }
        }
    }
    bail!("Lemon's engine wasn't found. Build it with `pnpm build:cli` in the Lemon folder, or set LEMON_ENGINE to out/cli/host.mjs.")
}

/// The Node that runs the engine: LEMON_NODE, else the one packaged beside it (a release), else the one on PATH.
pub fn node() -> String {
    if let Ok(n) = std::env::var("LEMON_NODE") {
        return n;
    }
    if let Ok(engine) = engine_path() {
        let packaged = engine.with_file_name(if cfg!(windows) { "node.exe" } else { "node" });
        if packaged.exists() {
            return packaged.to_string_lossy().into_owned();
        }
    }
    "node".into()
}

impl Host {
    /// Starts the engine. With `debug`, it logs to stderr.
    pub fn start(debug: bool) -> Result<Arc<Host>> {
        let engine = engine_path()?;
        let mut cmd = Command::new(node());
        cmd.arg(&engine).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit());
        if debug {
            cmd.env("LEMON_DEBUG", "1");
        }
        // Ctrl+C in the terminal is the CLI's to handle (it stops the agent first), not the engine's.
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }
        let mut child = cmd.spawn().with_context(|| format!("Couldn't start Node (`{}`) for Lemon's engine. Install Node 22 or newer, or set LEMON_NODE.", node()))?;
        let stdin = child.stdin.take().ok_or_else(|| anyhow!("no stdin"))?;
        let stdout = child.stdout.take().ok_or_else(|| anyhow!("no stdout"))?;
        let pending: Pending = Arc::default();
        let subscribers: Subscribers = Arc::default();
        {
            let pending = pending.clone();
            let subscribers = subscribers.clone();
            thread::spawn(move || {
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                    if let Some(id) = msg.get("id").and_then(Value::as_u64) {
                        if let Some(tx) = pending.lock().unwrap().remove(&id) {
                            let answer = match msg.get("error") {
                                Some(e) => Err(anyhow!("{}", e.get("message").and_then(Value::as_str).unwrap_or("The engine failed."))),
                                None => Ok(msg.get("result").cloned().unwrap_or(Value::Null)),
                            };
                            let _ = tx.send(answer);
                        }
                    } else if let Some(method) = msg.get("method").and_then(Value::as_str) {
                        let note = Note { method: method.to_string(), params: msg.get("params").cloned().unwrap_or(Value::Null) };
                        subscribers.lock().unwrap().retain(|s| s.send(note.clone()).is_ok());
                    }
                }
                // The engine is gone: whoever waits hears so.
                for (_, tx) in pending.lock().unwrap().drain() {
                    let _ = tx.send(Err(anyhow!("Lemon's engine stopped.")));
                }
            });
        }
        Ok(Arc::new(Host { child: Mutex::new(child), stdin: Mutex::new(stdin), next: AtomicU64::new(1), pending, subscribers }))
    }

    /// Sends a request and waits for its answer.
    pub fn call(&self, method: &str, params: Value) -> Result<Value> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = channel();
        self.pending.lock().unwrap().insert(id, tx);
        let line = json!({ "id": id, "method": method, "params": params }).to_string();
        {
            let mut stdin = self.stdin.lock().unwrap();
            writeln!(stdin, "{line}").and_then(|_| stdin.flush()).context("Lemon's engine stopped.")?;
        }
        rx.recv().map_err(|_| anyhow!("Lemon's engine stopped."))?
    }

    /// Every notification from now on.
    pub fn subscribe(&self) -> Receiver<Note> {
        let (tx, rx) = channel();
        self.subscribers.lock().unwrap().push(tx);
        rx
    }

    /// Opens a file in the engine (made if it isn't there); returns what the engine says of it.
    pub fn open(&self, file: &Path, from: Option<&str>, autosave: bool) -> Result<Value> {
        let mut p = json!({ "file": absolute(file), "autosave": autosave });
        if let Some(from) = from {
            p["from"] = json!(from);
        }
        self.call("open", p)
    }

    /// Lets the engine write what it has and stop (it is stopped after a few seconds either way).
    pub fn shutdown(&self) {
        {
            let mut stdin = self.stdin.lock().unwrap();
            let _ = writeln!(stdin, "{}", json!({ "method": "shutdown", "params": {} })).and_then(|_| stdin.flush());
        }
        let mut child = self.child.lock().unwrap();
        for _ in 0..100 {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = child.kill();
    }
}

/// The absolute path of `p` as a string (the engine names files by it).
pub fn absolute(p: &Path) -> String {
    let abs = if p.is_absolute() { p.to_path_buf() } else { std::env::current_dir().map(|d| d.join(p)).unwrap_or_else(|_| p.to_path_buf()) };
    abs.to_string_lossy().into_owned()
}
