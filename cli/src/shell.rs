//! `lemon shell`: the design tools by hand, one call a line, on a file opened headless or (with --app) in
//! the running app, where each change shows at once.
//!
//!   execute({ input: 'Insert(null, {type: "frame", width: 400, height: 300})' })   a tool, JSON5 arguments
//!   Insert(null, {type: "frame", width: 400, height: 300})                         anything else: run as a script
//!   save()  save("copy.pen")  export("card.png", "nodeId")  preview()  help()  help("execute")  exit()

use crate::app::AppClient;
use crate::host::{Host, absolute};
use crate::{preview, ui};
use anyhow::{Result, anyhow, bail};
use rustyline::DefaultEditor;
use rustyline::error::ReadlineError;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub enum Backend {
    Headless { host: Arc<Host>, file: String, preview: Option<String> },
    /// In the app: the file named when the shell started ("" is the app's shown file).
    App(AppClient, String),
}

pub struct Shell {
    backend: Backend,
    json: bool,
}

const COMMANDS: &str = "save([path])  export(path, [nodeId], [scale])  open(path)  preview()  help([tool])  exit()";

impl Shell {
    pub fn new(backend: Backend, json: bool) -> Shell {
        Shell { backend, json }
    }

    fn tools(&mut self) -> Result<Vec<(String, String)>> {
        match &mut self.backend {
            Backend::Headless { host, .. } => Ok(host
                .call("tool.list", json!({}))?
                .as_array()
                .map(|a| a.iter().map(|t| (t["name"].as_str().unwrap_or("").to_string(), t["description"].as_str().unwrap_or("").to_string())).collect())
                .unwrap_or_default()),
            Backend::App(c, _) => c.tools(),
        }
    }

    /// Calls a tool; the tools that work on a file get this shell's when no filePath is given.
    fn call(&mut self, name: &str, mut args: Value) -> Result<Value> {
        if let (true, Value::Object(m)) = (matches!(name, "execute" | "browser") && args.get("filePath").is_none(), &mut args) {
            let file = match &self.backend {
                Backend::Headless { file, .. } => file.clone(),
                Backend::App(_, file) => file.clone(),
            };
            m.insert("filePath".into(), json!(file));
        }
        match &mut self.backend {
            Backend::Headless { host, .. } => host.call("tool.call", json!({ "name": name, "args": args })),
            Backend::App(c, _) => c.call_tool(name, args),
        }
    }

    /// Runs one line (or a block of lines); Ok(false) asks to leave.
    pub fn run_line(&mut self, line: &str) -> Result<bool> {
        let line = line.trim();
        if line.is_empty() || line.starts_with("//") {
            return Ok(true);
        }
        let (name, inner) = match split_call(line) {
            Some((n, a)) => (n, Some(a)),
            None => (line.trim_end_matches(';'), None),
        };
        match (name, inner) {
            ("exit" | "quit", _) | (".exit", None) => return Ok(false),
            ("help", a) => self.help(a.map(unquote).filter(|s| !s.is_empty()).as_deref())?,
            ("save", Some(a)) => {
                let to = args_list(a)?.first().and_then(Value::as_str).map(str::to_string);
                match &self.backend {
                    Backend::Headless { host, file, .. } => {
                        let mut p = json!({ "file": file });
                        if let Some(to) = &to {
                            p["to"] = json!(absolute(Path::new(to)));
                        }
                        let r = host.call("save", p)?;
                        println!("{} {}", ui::green("saved"), r["file"].as_str().unwrap_or(""));
                        if let (Backend::Headless { file, .. }, Some(path)) = (&mut self.backend, r["file"].as_str()) {
                            *file = path.to_string();
                        }
                    }
                    Backend::App(..) => println!("{}", ui::dim("The app saves its files itself.")),
                }
            }
            ("export", Some(a)) => {
                let a = args_list(a)?;
                let out = a.first().and_then(Value::as_str).ok_or_else(|| anyhow!("export(path, [nodeId], [scale])"))?;
                let Backend::Headless { host, file, .. } = &self.backend else { bail!("export() works headless; in the app, use its Export.") };
                let node = a.get(1).and_then(Value::as_str);
                let scale = a.get(2).and_then(Value::as_f64).unwrap_or(1.0);
                let done = crate::export(host, file, Path::new(out), node, scale)?;
                println!("{} {}", ui::green("exported"), done);
            }
            ("open", Some(a)) => {
                let path = args_list(a)?.first().and_then(Value::as_str).map(PathBuf::from).ok_or_else(|| anyhow!("open(path)"))?;
                let Backend::Headless { host, file, .. } = &mut self.backend else { bail!("open() works headless; open files in the app itself.") };
                let r = host.open(&path, None, true)?;
                *file = r["file"].as_str().unwrap_or("").to_string();
                println!("{} {}{}", ui::green("open"), file, if r["created"].as_bool() == Some(true) { ui::dim(" (new)") } else { String::new() });
            }
            ("preview", Some(_)) => {
                let Backend::Headless { host, preview: shown, .. } = &mut self.backend else { bail!("The app is its own preview.") };
                let url = match shown {
                    Some(u) => u.clone(),
                    None => {
                        let u = preview::start(host.clone(), 4545)?;
                        *shown = Some(u.clone());
                        u
                    }
                };
                preview::open_browser(&url);
            }
            (tool, Some(a)) if tool.chars().all(|c| c.is_ascii_lowercase() || c == '_') && !tool.is_empty() => {
                let args = if a.trim().is_empty() {
                    json!({})
                } else {
                    let v: Value = json5::from_str(a).map_err(|e| anyhow!("Couldn't read the arguments of {tool}(…): {e}"))?;
                    // execute("…") is a script.
                    if let (Value::String(s), "execute") = (&v, tool) { json!({ "input": s }) } else { v }
                };
                let r = self.call(tool, args)?;
                ui::tool_result(&r, self.json);
            }
            _ => {
                // Anything else is a script for execute.
                let r = self.call("execute", json!({ "input": line }))?;
                ui::tool_result(&r, self.json);
            }
        }
        Ok(true)
    }

    fn help(&mut self, tool: Option<&str>) -> Result<()> {
        let tools = self.tools()?;
        if let Some(t) = tool {
            let (_, d) = tools.iter().find(|(n, _)| n == t).ok_or_else(|| anyhow!("There is no tool \"{t}\". help() lists them."))?;
            println!("{}\n\n{d}", ui::bold(t));
            return Ok(());
        }
        println!("{}", ui::bold("Tools") + &ui::dim("  (call as name({ … }), arguments in JSON5; help(\"name\") for one)"));
        for (n, d) in &tools {
            println!("  {}  {}", ui::lemon(n), ui::dim(d.lines().next().unwrap_or("")));
        }
        println!("{}\n  {}", ui::bold("Shell"), ui::dim(COMMANDS));
        println!("{}", ui::dim("Any other line runs as a script, as execute({ input: line }) would: Insert(…), Update(…), Get(…), TakeScreenshot([id]) …"));
        Ok(())
    }

    /// The prompt loop.
    pub fn repl(&mut self, history: Option<PathBuf>) -> Result<()> {
        let mut rl = DefaultEditor::new()?;
        if let Some(h) = &history {
            let _ = rl.load_history(h);
        }
        let where_ = match &self.backend {
            Backend::Headless { file, .. } => format!("{} {}", ui::dim("headless ·"), file),
            Backend::App(..) => ui::dim("connected to the Lemon app"),
        };
        ui::info(&format!("{} {where_}\n{}", ui::lemon("lemon shell"), ui::dim("help() for the tools, exit() to leave. Lines that aren't a call run as a script.")));
        let mut block = String::new();
        loop {
            let prompt = if block.is_empty() { "lemon > " } else { "    ... " };
            match rl.readline(prompt) {
                Ok(line) => {
                    block.push_str(&line);
                    block.push('\n');
                    if !balanced(&block) {
                        continue;
                    }
                    let text = std::mem::take(&mut block);
                    let _ = rl.add_history_entry(text.trim_end());
                    match self.run_line(&text) {
                        Ok(true) => {}
                        Ok(false) => break,
                        Err(e) => println!("{} {e}", ui::red("error:")),
                    }
                }
                Err(ReadlineError::Interrupted) => {
                    if block.is_empty() {
                        println!("{}", ui::dim("(exit() to leave)"));
                    }
                    block.clear();
                }
                Err(ReadlineError::Eof) => break,
                Err(e) => return Err(e.into()),
            }
        }
        if let Some(h) = &history {
            let _ = rl.save_history(h);
        }
        Ok(())
    }
}

/// `name(args)` → (name, args); None when the line isn't one call.
fn split_call(line: &str) -> Option<(&str, &str)> {
    let line = line.trim().trim_end_matches(';').trim();
    let open = line.find('(')?;
    let name = line[..open].trim();
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '.') || !line.ends_with(')') {
        return None;
    }
    // The bracket opened after the name must be the one that closes the line: `a(1) + b(2)` is not one call.
    if closing(&line[open..]) != Some(line.len() - open - 1) {
        return None;
    }
    Some((name, &line[open + 1..line.len() - 1]))
}

/// Where the bracket `s` starts with closes (a byte offset), skipping strings.
fn closing(s: &str) -> Option<usize> {
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for (i, c) in s.char_indices() {
        if let Some(q) = quote {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' | '`' => quote = Some(c),
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

/// The arguments of a shell command as a list: `"a.png", "id", 2`.
fn args_list(inner: &str) -> Result<Vec<Value>> {
    if inner.trim().is_empty() {
        return Ok(vec![]);
    }
    json5::from_str::<Vec<Value>>(&format!("[{inner}]")).map_err(|e| anyhow!("Couldn't read the arguments: {e}"))
}

fn unquote(s: &str) -> String {
    s.trim().trim_matches(|c| c == '"' || c == '\'' || c == '`').to_string()
}

/// Whether brackets and quotes are closed (a block typed over several lines goes on until they are).
pub fn balanced(s: &str) -> bool {
    let mut depth = 0i32;
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for c in s.chars() {
        if let Some(q) = quote {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' | '`' => quote = Some(c),
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => depth -= 1,
            _ => {}
        }
    }
    depth <= 0 && quote.is_none()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calls_and_scripts() {
        assert_eq!(split_call("execute({ input: 'x' })"), Some(("execute", "{ input: 'x' }")));
        assert_eq!(split_call("save()"), Some(("save", "")));
        assert_eq!(split_call("Insert(null, {a: 1});"), Some(("Insert", "null, {a: 1}")));
        assert_eq!(split_call("a(1) + b(2)"), None);
        assert_eq!(split_call("x = Insert(null, {})"), None);
    }

    #[test]
    fn blocks() {
        assert!(!balanced("Insert(null, {\n"));
        assert!(balanced("Insert(null, {\n type: \"frame\" })\n"));
        assert!(balanced("Print(\"(\")"));
    }

    #[test]
    fn arguments() {
        assert_eq!(args_list(r#""a.png", 'id', 2"#).unwrap(), vec![json!("a.png"), json!("id"), json!(2)]);
    }
}
