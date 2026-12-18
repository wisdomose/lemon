//! What the terminal shows: agent progress, tool results and messages. Colour only on a terminal, and
//! never with NO_COLOR. With --json, events go out as they come, one JSON object a line, for scripts.

use base64::Engine;
use serde_json::Value;
use std::io::{IsTerminal, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};

/// The agents' names, in the order they join a run (src/agent/models.ts).
pub const AGENTS: [&str; 6] = ["Pip", "Zest", "Rind", "Yuzu", "Lime", "Kumquat"];

fn colour() -> bool {
    std::env::var_os("NO_COLOR").is_none() && std::io::stderr().is_terminal()
}

fn paint(code: &str, s: &str) -> String {
    if colour() { format!("\x1b[{code}m{s}\x1b[0m") } else { s.to_string() }
}

pub fn dim(s: &str) -> String {
    paint("2", s)
}
pub fn bold(s: &str) -> String {
    paint("1", s)
}
pub fn green(s: &str) -> String {
    paint("32", s)
}
pub fn red(s: &str) -> String {
    paint("31", s)
}
pub fn yellow(s: &str) -> String {
    paint("33", s)
}
pub fn lemon(s: &str) -> String {
    paint("38;5;220", s)
}

/// A line of the result, on stdout (main.rs's `println!`). When whatever reads it stops early (`| head`,
/// `| grep -m1`), there is no one left to tell: stop quietly, as other command-line tools do, instead of
/// std's panic over the broken pipe.
pub fn out(line: std::fmt::Arguments) {
    let mut stdout = std::io::stdout().lock();
    let written = stdout.write_fmt(line).and_then(|_| stdout.write_all(b"\n"));
    match written {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::BrokenPipe => {
            drop(stdout);
            crate::quit(0)
        }
        Err(e) => {
            drop(stdout);
            eprintln!("{} couldn't write the result: {e}", red("error:"));
            crate::quit(1)
        }
    }
}

/// A line about what is happening (stderr, so stdout stays the result).
pub fn info(s: &str) {
    eprintln!("{s}");
}

fn secs(ms: f64) -> String {
    if ms >= 60_000.0 { format!("{}m{:02}s", (ms / 60_000.0) as u64, ((ms % 60_000.0) / 1000.0) as u64) } else { format!("{:.1}s", ms / 1000.0) }
}

/// One agent event, as the terminal shows it.
pub fn agent_event(e: &Value, json: bool) {
    if json {
        println!("{e}");
        return;
    }
    let who = e.get("agent").and_then(Value::as_u64).and_then(|i| AGENTS.get(i as usize)).map(|n| format!("{} ", lemon(&format!("[{n}]")))).unwrap_or_default();
    let s = |k: &str| e.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    match e["type"].as_str().unwrap_or("") {
        "started" => info(&format!("{who}{} {} is designing {}", lemon("●"), bold(&s("name")), dim(&format!("with {}", s("model"))))),
        "thought" => info(&dim(&format!("{who}  thought for {}s", e["seconds"].as_f64().unwrap_or(0.0).round()))),
        "step-writing" => info(&format!("{who}  {} step {}: {}", dim("…"), e["index"], s("title"))),
        "step-end" => {
            let st = &e["step"];
            let ms = st["timings"]["totalMs"].as_f64().unwrap_or(0.0);
            let issues = st["issues"].as_u64().unwrap_or(0);
            let title = st["title"].as_str().unwrap_or("");
            if st["ok"].as_bool() == Some(true) {
                let extra = if issues > 0 { yellow(&format!(", {issues} issue{}", if issues == 1 { "" } else { "s" })) } else { String::new() };
                info(&format!("{who}  {} step {}: {title} {}{}", green("✓"), st["index"], dim(&format!("({}", secs(ms))), dim(&format!("{extra})"))));
            } else {
                let err = st["error"].as_str().unwrap_or("failed").lines().next().unwrap_or("");
                info(&format!("{who}  {} step {}: {title} — {}", red("✗"), st["index"], red(err)));
            }
        }
        "text" => {
            let t = s("text");
            if !t.trim().is_empty() {
                info(&format!("{who}{}", t.trim()));
            }
        }
        "iterating" => info(&format!("{who}{} on to the next variation", lemon("↻"))),
        "error" => info(&format!("{who}{} {}", red("error:"), s("message"))),
        "done" => {
            let st = &e["stats"];
            let steps = st["steps"].as_array().map(|a| a.len()).unwrap_or(0);
            let cost = st["costUsd"].as_f64().unwrap_or(0.0);
            let tokens = &st["tokens"];
            let mark = if st["ok"].as_bool() == Some(true) { green("done") } else { red("stopped") };
            info(&format!(
                "{who}{} {mark} in {} · {steps} step{} · {}",
                lemon("●"),
                secs(st["durationMs"].as_f64().unwrap_or(0.0)),
                if steps == 1 { "" } else { "s" },
                dim(&if cost > 0.0 { format!("${cost:.2}") } else { format!("{} in / {} out tokens", tokens["input"], tokens["output"]) })
            ));
        }
        _ => {}
    }
}

static SHOTS: AtomicU32 = AtomicU32::new(0);

/// Where pictures from tool results are written: $LEMON_SHOTS, else a folder in the temp dir.
fn shots_dir() -> PathBuf {
    let dir = std::env::var_os("LEMON_SHOTS").map(PathBuf::from).unwrap_or_else(|| std::env::temp_dir().join("lemon-shots"));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

/// A tool's result: its text, and each picture written to a file whose path is shown.
pub fn tool_result(r: &Value, json: bool) -> bool {
    let failed = r["isError"].as_bool() == Some(true);
    if json {
        println!("{r}");
        return !failed;
    }
    for part in r["content"].as_array().into_iter().flatten() {
        match part["type"].as_str() {
            Some("text") => {
                let t = part["text"].as_str().unwrap_or("");
                if failed { println!("{}", red(t)) } else { println!("{t}") }
            }
            Some("image") => {
                let Some(data) = part["data"].as_str() else { continue };
                let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(data) else { continue };
                let ext = if part["mimeType"].as_str() == Some("image/jpeg") { "jpg" } else { "png" };
                let n = SHOTS.fetch_add(1, Ordering::Relaxed);
                let path = shots_dir().join(format!("shot-{}-{n}.{ext}", std::process::id()));
                if std::fs::write(&path, bytes).is_ok() {
                    println!("{} {}", dim("picture:"), path.display());
                }
            }
            _ => {}
        }
    }
    !failed
}
