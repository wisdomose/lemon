//! `lemon connect <agent>`: adds `lemon mcp` to an outside agent's MCP config (the files the app's
//! Settings → MCP writes, src/main/mcp-settings.ts), under the same name, so the agent designs with Lemon
//! whether the app is open (live, in its window) or not (headless). `lemon disconnect` takes it out.

use anyhow::{Context, Result, anyhow, bail};
use serde_json::{Map, Value, json};
use std::path::PathBuf;

const NAME: &str = "lemon";

/// (id, label) of each agent, as the app lists them.
pub const AGENTS: [(&str, &str); 7] = [
    ("claudeCodeCLI", "Claude Code CLI"),
    ("codexCLI", "Codex CLI"),
    ("geminiCLI", "Gemini CLI"),
    ("antigravity", "Antigravity"),
    ("openCodeCLI", "OpenCode CLI"),
    ("kiroCLI", "Kiro CLI"),
    ("claudeDesktop", "Claude Desktop"),
];

/// Short names people type.
pub fn resolve(name: &str) -> Result<&'static str> {
    let n = name.to_lowercase().replace(['-', '_', ' '], "");
    let id = match n.as_str() {
        "claude" | "claudecode" | "claudecodecli" | "cc" => "claudeCodeCLI",
        "codex" | "codexcli" => "codexCLI",
        "gemini" | "geminicli" => "geminiCLI",
        "antigravity" => "antigravity",
        "opencode" | "opencodecli" => "openCodeCLI",
        "kiro" | "kirocli" => "kiroCLI",
        "claudedesktop" | "desktop" => "claudeDesktop",
        _ => bail!("Unknown agent \"{name}\". One of: claude, codex, gemini, antigravity, opencode, kiro, claude-desktop."),
    };
    Ok(id)
}

fn home() -> PathBuf {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default()
}

enum Shape {
    Json { key: &'static str },
    Toml,
}

fn file_of(agent: &str) -> (PathBuf, Shape) {
    let h = home();
    let claude_desktop = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(|| h.join("AppData").join("Roaming")).join("Claude")
    } else if cfg!(target_os = "macos") {
        h.join("Library").join("Application Support").join("Claude")
    } else {
        h.join(".config").join("Claude")
    };
    match agent {
        "claudeCodeCLI" => (h.join(".claude.json"), Shape::Json { key: "mcpServers" }),
        "codexCLI" => (h.join(".codex").join("config.toml"), Shape::Toml),
        "geminiCLI" => (h.join(".gemini").join("settings.json"), Shape::Json { key: "mcpServers" }),
        "antigravity" => (h.join(".gemini").join("antigravity").join("mcp_config.json"), Shape::Json { key: "mcpServers" }),
        "openCodeCLI" => (h.join(".config").join("opencode").join("opencode.json"), Shape::Json { key: "mcp" }),
        "kiroCLI" => (h.join(".kiro").join("settings").join("mcp.json"), Shape::Json { key: "mcpServers" }),
        _ => (claude_desktop.join("claude_desktop_config.json"), Shape::Json { key: "mcpServers" }),
    }
}

/// How the agent starts the CLI: this executable, `mcp --agent <id>`.
fn launch(agent: &str) -> Result<(String, Vec<String>)> {
    let exe = std::env::current_exe().context("Where is this executable?")?;
    let exe = exe.canonicalize().unwrap_or(exe);
    Ok((exe.to_string_lossy().into_owned(), vec!["mcp".into(), "--agent".into(), agent.into()]))
}

fn json_entry(agent: &str, command: &str, args: &[String]) -> Value {
    match agent {
        "claudeCodeCLI" => json!({ "type": "stdio", "command": command, "args": args, "env": {} }),
        // OpenCode waits 30 s for a call by default; designing takes longer.
        "openCodeCLI" => {
            let mut cmd = vec![command.to_string()];
            cmd.extend(args.iter().cloned());
            json!({ "type": "local", "command": cmd, "environment": {}, "enabled": true, "timeout": 600_000 })
        }
        _ => json!({ "command": command, "args": args, "env": {} }),
    }
}

/// `[mcp_servers.lemon]` and its sub-tables taken out of a Codex config.toml.
pub fn toml_without(text: &str) -> String {
    let mut out = Vec::new();
    let mut skipping = false;
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with('[') {
            let inner = t.trim_start_matches('[').trim_end_matches(']').trim();
            skipping = inner == format!("mcp_servers.{NAME}")
                || inner.starts_with(&format!("mcp_servers.{NAME}."))
                || inner == format!("mcp_servers.\"{NAME}\"")
                || inner.starts_with(&format!("mcp_servers.\"{NAME}\"."));
        }
        if !skipping {
            out.push(line);
        }
    }
    let mut s = out.join("\n");
    while s.contains("\n\n\n") {
        s = s.replace("\n\n\n", "\n\n");
    }
    s
}

fn toml_entry(command: &str, args: &[String]) -> String {
    let q = |s: &str| serde_json::to_string(s).unwrap();
    format!("[mcp_servers.{NAME}]\ncommand = {}\nargs = [ {} ]\ntool_timeout_sec = 600\n", q(command), args.iter().map(|a| q(a)).collect::<Vec<_>>().join(", "))
}

/// Puts `lemon mcp` in (`on`) or takes it out of one agent's config. Returns the file and whether it changed.
pub fn configure(agent: &str, on: bool) -> Result<(PathBuf, bool)> {
    let (path, shape) = file_of(agent);
    let before = std::fs::read_to_string(&path).unwrap_or_default();
    if !on && before.is_empty() {
        return Ok((path, false));
    }
    let (command, args) = launch(agent)?;
    let after = match shape {
        Shape::Toml => {
            let without = toml_without(&before);
            if on {
                let sep = if without.trim().is_empty() { "" } else { "\n\n" };
                format!("{}{sep}{}", without.trim_end(), toml_entry(&command, &args))
            } else {
                without
            }
        }
        Shape::Json { key } => {
            let mut data: Map<String, Value> = if before.trim().is_empty() {
                Map::new()
            } else {
                serde_json::from_str(&before).map_err(|_| anyhow!("{} isn't plain JSON, so it was left alone.", path.display()))?
            };
            let servers = data.entry(key).or_insert_with(|| json!({}));
            let servers = servers.as_object_mut().ok_or_else(|| anyhow!("\"{key}\" in {} isn't an object.", path.display()))?;
            if on {
                servers.insert(NAME.into(), json_entry(agent, &command, &args));
            } else {
                servers.remove(NAME);
            }
            serde_json::to_string_pretty(&data)? + "\n"
        }
    };
    if after == before {
        return Ok((path, false));
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&path, after).with_context(|| format!("Couldn't write {}", path.display()))?;
    Ok((path, true))
}

/// The JSON for any other MCP client.
pub fn config_for_others() -> Result<String> {
    let (command, args) = launch("")?;
    let args: Vec<String> = args.into_iter().take(1).collect();
    Ok(serde_json::to_string_pretty(&json!({ "mcpServers": { NAME: { "command": command, "args": args } } }))?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toml_takes_only_ours_out() {
        let text = "model = \"x\"\n\n[mcp_servers.lemon]\ncommand = \"a\"\n\n[mcp_servers.lemon.env]\nA = \"1\"\n\n[mcp_servers.other]\ncommand = \"b\"\n";
        let out = toml_without(text);
        assert!(!out.contains("lemon"));
        assert!(out.contains("[mcp_servers.other]"));
        assert!(out.contains("model = \"x\""));
    }

    #[test]
    fn names() {
        assert_eq!(resolve("claude").unwrap(), "claudeCodeCLI");
        assert_eq!(resolve("Claude-Desktop").unwrap(), "claudeDesktop");
        assert!(resolve("nope").is_err());
    }
}
