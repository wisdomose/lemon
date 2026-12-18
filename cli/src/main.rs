//! `lemon`: Lemon from the terminal, with no window. Designs with the agent, exports, previews live in a
//! browser, gives outside agents Lemon's tools over MCP, and has a shell for calling the tools by hand.
//! The engine (layout, drawing, the sandbox, the agents) is Lemon's own TypeScript, run beside this
//! program (see host.rs), so a design made here is the same as one made in the app.

/// Every result line goes through this rather than std's `println!`, which panics once the reader of
/// stdout has gone (`lemon inspect big.pen | head`): see `ui::out`. Defined before the modules, so it is
/// the `println!` of all of them.
macro_rules! println {
    () => {
        $crate::ui::out(format_args!(""))
    };
    ($($arg:tt)*) => {
        $crate::ui::out(format_args!($($arg)*))
    };
}

mod app;
mod connect;
mod host;
mod picture;
mod preview;
mod shell;
mod ui;

use anyhow::{Context, Result, anyhow, bail};
use base64::Engine;
use clap::{Args, Parser, Subcommand};
use host::{Host, absolute};
use serde_json::{Value, json};
use std::io::{BufRead, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};
use std::thread;

#[derive(Parser)]
#[command(name = "lemon", version, about = "Lemon from the terminal: design with AI agents, export, preview live and serve MCP — no window needed.")]
struct Cli {
    /// Print machine-readable JSON (events as JSON lines) instead of text.
    #[arg(long, global = true)]
    json: bool,
    /// Show the engine's log.
    #[arg(long, short, global = true)]
    verbose: bool,
    #[command(subcommand)]
    command: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Design with the agent: edits FILE (made if it isn't there) and saves as it goes.
    Design(DesignArgs),
    /// Export a file, a frame or any node: PNG, JPEG or WEBP pictures, or SVG and PDF in vectors with real text (by the extension). A PDF has a page for each frame.
    Export {
        file: PathBuf,
        /// The file to write (.png, .jpg, .webp, .svg or .pdf).
        #[arg(short, long)]
        out: PathBuf,
        /// The node to draw (`lemon inspect` lists them); the whole canvas when left out.
        #[arg(short, long)]
        node: Option<String>,
        #[arg(short, long, default_value_t = 2.0)]
        scale: f64,
    },
    /// Show files in the browser, redrawn live as they change (here, in the app or in another `lemon`).
    Preview {
        #[arg(required = true)]
        files: Vec<PathBuf>,
        #[arg(long, default_value_t = 4545)]
        port: u16,
        /// Don't open the browser (the address is printed).
        #[arg(long)]
        no_open: bool,
    },
    /// The design tools by hand: one call a line, headless, or in the running app with --app.
    Shell {
        /// The file to work on (made if it isn't there). Leave out with --app to use the app's open file.
        file: Option<PathBuf>,
        /// Work in the running Lemon app: every change shows in its window.
        #[arg(long)]
        app: bool,
        /// Start from this file (or `style:<design system>`) instead.
        #[arg(long)]
        from: Option<String>,
        /// Only write the file on save().
        #[arg(long)]
        no_autosave: bool,
        /// Open the live preview too.
        #[arg(long)]
        preview: bool,
    },
    /// List a file's nodes, and what the automatic check finds (clipped, overflowing, low-contrast…).
    Inspect {
        file: PathBuf,
        /// How many levels deep to list.
        #[arg(short, long)]
        depth: Option<u32>,
    },
    /// Make a new file, empty or from one of Lemon's design systems (`lemon library` lists them).
    New {
        file: PathBuf,
        #[arg(long)]
        style: Option<String>,
    },
    /// Run several designs from a JSON file: {"tasks": [{"file", "prompt"?, "from"?, "model"?, "attach"?, "export"?}]}. A task without a prompt only exports.
    Tasks {
        file: PathBuf,
        /// How many to run at once.
        #[arg(short, long, default_value_t = 1)]
        jobs: usize,
        #[arg(short, long)]
        model: Option<String>,
    },
    /// MCP server for outside agents (Claude Code, Codex…) over stdin/stdout: works in the app when it's
    /// open (live), headless when it isn't.
    Mcp {
        /// Files to open headless (an agent can open others by path).
        files: Vec<PathBuf>,
        /// Which agent this is (shown in the app): claudeCodeCLI, codexCLI, …
        #[arg(long, default_value = "")]
        agent: String,
        /// Never use the running app.
        #[arg(long, conflicts_with = "app")]
        headless: bool,
        /// Only use the running app.
        #[arg(long)]
        app: bool,
        /// Show the files live in the browser (headless).
        #[arg(long)]
        preview: bool,
        #[arg(long, default_value_t = 4545)]
        port: u16,
    },
    /// Lemon without a window, reachable as the app is: outside agents and `lemon shell --app` work in
    /// the files it has open, and the preview shows them live.
    Serve {
        files: Vec<PathBuf>,
        #[arg(long)]
        preview: bool,
        #[arg(long, default_value_t = 4545)]
        port: u16,
    },
    /// Let an outside agent use Lemon: adds `lemon mcp` to its MCP config.
    Connect {
        /// claude, codex, gemini, antigravity, opencode, kiro or claude-desktop.
        agent: Option<String>,
        /// Print the config for any other MCP client.
        #[arg(long)]
        print: bool,
    },
    /// Take `lemon mcp` out of an outside agent's config.
    Disconnect { agent: String },
    /// What is set up: the engine, the agents' sign-ins, keys, MCP servers, the app.
    Status,
    /// The models the agent can use (pass one with --model).
    Models,
    /// API-key providers (Kimi, DeepSeek, Together, your own…).
    #[command(subcommand)]
    Providers(ProvidersCmd),
    /// The image model scripts' Generate("ai", …) asks.
    Images {
        #[arg(long)]
        server: Option<String>,
        /// Read the key from stdin.
        #[arg(long)]
        key_stdin: bool,
        #[arg(long)]
        clear_key: bool,
    },
    /// The MCP servers the agent gets (Linear, Notion, your own…).
    #[command(subcommand)]
    Servers(ServersCmd),
    /// Sign in to Codex with your ChatGPT account, or see whether you are.
    Codex {
        #[arg(value_parser = ["login", "status"], default_value = "status")]
        action: String,
    },
    /// What comes with Lemon: design systems, scripts and shaders; `add` puts one in a file.
    Library {
        #[arg(value_parser = ["list", "add"], default_value = "list")]
        action: String,
        /// For add: script or shader.
        kind: Option<String>,
        id: Option<String>,
        file: Option<PathBuf>,
    },
}

#[derive(Args)]
struct DesignArgs {
    file: PathBuf,
    /// What to design (several words are joined; `-` reads it from stdin).
    prompt: Vec<String>,
    /// Read the prompt from a file.
    #[arg(long, conflicts_with = "prompt")]
    prompt_file: Option<PathBuf>,
    /// Start from this file (or `style:<design system>`), saving to FILE.
    #[arg(long)]
    from: Option<String>,
    /// Attach an image, PDF or text file to the prompt (repeatable).
    #[arg(short, long)]
    attach: Vec<PathBuf>,
    /// claude-opus-5-5, codex, codex:<model>, prov:<provider>:<model>… (`lemon models` lists them).
    #[arg(short, long)]
    model: Option<String>,
    /// Reasoning effort (low, medium, high…).
    #[arg(long)]
    effort: Option<String>,
    /// Several agents: "3 split" (parts of one design) or "2 side" (a version each).
    #[arg(long)]
    team: Option<String>,
    /// More variations after the first: "2 layout" or "3 style".
    #[arg(long)]
    variants: Option<String>,
    /// Export the result when done (.png, .jpg, .webp, .svg or .pdf).
    #[arg(short, long)]
    export: Option<PathBuf>,
    #[arg(long, default_value_t = 2.0)]
    scale: f64,
    /// Watch it being designed in the browser (stays open after; Ctrl+C to leave).
    #[arg(long)]
    preview: bool,
    #[arg(long, default_value_t = 4545)]
    port: u16,
}

#[derive(Subcommand)]
enum ProvidersCmd {
    List,
    /// Set a provider's key (read from stdin), or clear it.
    Key {
        id: String,
        #[arg(long)]
        clear: bool,
    },
    /// Add or change your own provider from a JSON file (name, apiType, baseUrl, models, key?).
    Add { file: PathBuf },
    Remove { id: String },
}

#[derive(Subcommand)]
enum ServersCmd {
    List,
    /// Add a server on the web (--url) or one this computer runs (--command).
    Add {
        name: String,
        #[arg(long, conflicts_with = "command")]
        url: Option<String>,
        /// A header for a web server, `Name: value` (repeatable).
        #[arg(long)]
        header: Vec<String>,
        #[arg(long)]
        command: Option<String>,
        /// The command's arguments (repeatable).
        #[arg(long = "arg", allow_hyphen_values = true)]
        args: Vec<String>,
    },
    Remove { name: String },
    /// Sign in to a server that asks for it (opens the browser).
    SignIn { name: String },
    SignOut { name: String },
}

fn main() {
    let cli = Cli::parse();
    let code = match run(cli) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("{} {e:#}", ui::red("error:"));
            1
        }
    };
    quit(code);
}

/// Stops the engine, if it was started, and leaves.
fn quit(code: i32) -> ! {
    if let Some(h) = HOST.get() {
        h.shutdown();
    }
    std::process::exit(code);
}

static HOST: OnceLock<Arc<Host>> = OnceLock::new();

/// The engine, started the first time a command needs it.
fn host(verbose: bool) -> Result<Arc<Host>> {
    if let Some(h) = HOST.get() {
        return Ok(h.clone());
    }
    let h = Host::start(verbose)?;
    let _ = HOST.set(h.clone());
    Ok(h)
}

/// Ctrl+C stops the agent (the file keeps what it made); a second one leaves at once.
fn on_interrupt() {
    static PRESSED: AtomicU32 = AtomicU32::new(0);
    let _ = ctrlc::set_handler(|| {
        if PRESSED.fetch_add(1, Ordering::SeqCst) == 0 {
            ui::info(&ui::yellow("stopping… (Ctrl+C again to leave now)"));
            if let Some(h) = HOST.get() {
                let h = h.clone();
                thread::spawn(move || {
                    let _ = h.call("stop", json!({}));
                });
            }
        } else {
            std::process::exit(130);
        }
    });
}

fn run(cli: Cli) -> Result<i32> {
    let json = cli.json;
    let v = cli.verbose;
    match cli.command {
        Cmd::Design(a) => design(a, json, v),
        Cmd::Export { file, out, node, scale } => {
            let h = host(v)?;
            let f = open_existing(&h, &file)?;
            let done = export(&h, &f, &out, node.as_deref(), scale)?;
            if json { println!("{}", json!({ "file": done })) } else { println!("{done}") }
            Ok(0)
        }
        Cmd::Preview { files, port, no_open } => {
            let h = host(v)?;
            for f in &files {
                h.call("open", json!({ "file": absolute(f), "autosave": false, "follow": true }))?;
            }
            let url = preview::start(h, port)?;
            if no_open { ui::info(&format!("{} {}", ui::lemon("preview"), ui::bold(&url))) } else { preview::open_browser(&url) }
            ui::info(&ui::dim("Follows the files as they change. Ctrl+C to stop."));
            wait_for_interrupt();
            Ok(0)
        }
        Cmd::Shell { file, app, from, no_autosave, preview: with_preview } => {
            let backend = if app {
                // The app opens the file (or shows its tab) on the first call naming it.
                shell::Backend::App(app::AppClient::connect("lemonCLI")?, file.as_deref().map(absolute).unwrap_or_default())
            } else {
                let file = file.ok_or_else(|| anyhow!("Which file? `lemon shell design.pen` (or --app to use the app's)."))?;
                let h = host(v)?;
                let r = h.open(&file, from.as_deref().map(style_source).as_deref(), !no_autosave)?;
                let path = r["file"].as_str().unwrap_or("").to_string();
                let mut url = None;
                if with_preview {
                    let u = preview::start(h.clone(), 4545)?;
                    preview::open_browser(&u);
                    url = Some(u);
                }
                shell::Backend::Headless { host: h, file: path, preview: url }
            };
            let mut sh = shell::Shell::new(backend, json);
            if std::io::IsTerminal::is_terminal(&std::io::stdin()) {
                sh.repl(Some(home().join("shell_history")))?;
            } else {
                // Piped in: one call a line (or a block until its brackets close).
                let mut block = String::new();
                let mut failed = false;
                for line in std::io::stdin().lock().lines() {
                    block.push_str(&line?);
                    block.push('\n');
                    if !shell::balanced(&block) {
                        continue;
                    }
                    let text = std::mem::take(&mut block);
                    match sh.run_line(&text) {
                        Ok(true) => {}
                        Ok(false) => break,
                        Err(e) => {
                            eprintln!("{} {e:#}", ui::red("error:"));
                            failed = true;
                        }
                    }
                }
                return Ok(if failed { 1 } else { 0 });
            }
            Ok(0)
        }
        Cmd::Inspect { file, depth } => {
            let h = host(v)?;
            let f = open_existing(&h, &file)?;
            let mut p = json!({ "file": f });
            if let Some(d) = depth {
                p["depth"] = json!(d);
            }
            let r = h.call("inspect", p)?;
            if json {
                println!("{r}");
                return Ok(0);
            }
            let outline = r["outline"].as_str().unwrap_or("");
            println!("{}", if outline.is_empty() { ui::dim("The canvas is empty.") } else { outline.to_string() });
            let issues = r["issues"].as_array().cloned().unwrap_or_default();
            if issues.is_empty() {
                ui::info(&format!("\n{} {} node{}, no problems found", ui::green("✓"), r["nodes"], if r["nodes"].as_u64() == Some(1) { "" } else { "s" }));
            } else {
                ui::info(&format!("\n{} {} problem{}:", ui::yellow("!"), issues.len(), if issues.len() == 1 { "" } else { "s" }));
                for i in issues {
                    ui::info(&format!("  {} {} {}", ui::yellow(i["kind"].as_str().unwrap_or("")), i["id"].as_str().unwrap_or(""), i["message"].as_str().unwrap_or("")));
                }
            }
            Ok(0)
        }
        Cmd::New { file, style } => {
            if file.exists() {
                bail!("{} is already there.", file.display());
            }
            let h = host(v)?;
            let r = h.open(&file, style.as_deref().map(|s| format!("design-system:{}", s.trim_start_matches("style:"))).as_deref(), true)?;
            h.call("save", json!({ "file": r["file"] }))?;
            println!("{}", r["file"].as_str().unwrap_or(""));
            Ok(0)
        }
        Cmd::Tasks { file, jobs, model } => tasks(&file, jobs, model, json, v),
        Cmd::Mcp { files, agent, headless, app: app_only, preview: with_preview, port } => mcp(files, &agent, headless, app_only, with_preview, port, v),
        Cmd::Serve { files, preview: with_preview, port } => {
            if app::running() {
                bail!("Lemon is already open (the app, or another `lemon serve`): agents reach that one.");
            }
            let h = host(v)?;
            for f in &files {
                h.open(f, None, true)?;
            }
            let notes = h.subscribe();
            h.call("serve", json!({}))?;
            ui::info(&format!("{} {}", ui::lemon("lemon serve"), ui::dim(&format!("listening at {}", app::pipe_path().display()))));
            if with_preview {
                let url = preview::start(h.clone(), port)?;
                preview::open_browser(&url);
            }
            thread::spawn(move || {
                for n in notes {
                    if n.method == "log" {
                        ui::info(&ui::dim(n.params["message"].as_str().unwrap_or("")));
                    }
                }
            });
            ui::info(&ui::dim("Ctrl+C to stop."));
            wait_for_interrupt();
            Ok(0)
        }
        Cmd::Connect { agent, print } => {
            if print || agent.is_none() {
                println!("{}", connect::config_for_others()?);
                if agent.is_none() && !print {
                    ui::info(&ui::dim(&format!("\nOr `lemon connect <agent>` for one of: {}", connect::AGENTS.iter().map(|(_, l)| *l).collect::<Vec<_>>().join(", "))));
                }
                return Ok(0);
            }
            let id = connect::resolve(&agent.unwrap())?;
            let (path, changed) = connect::configure(id, true)?;
            let label = connect::AGENTS.iter().find(|(i, _)| *i == id).map(|(_, l)| *l).unwrap_or(id);
            println!("{} {label} {} {}", ui::green("✓"), if changed { "can use Lemon now:" } else { "could already use Lemon:" }, path.display());
            ui::info(&ui::dim("Restart the agent to pick it up. It works in the app when it's open, headless when it isn't."));
            Ok(0)
        }
        Cmd::Disconnect { agent } => {
            let id = connect::resolve(&agent)?;
            let (path, changed) = connect::configure(id, false)?;
            println!("{} {}", if changed { "removed from" } else { "wasn't in" }, path.display());
            Ok(0)
        }
        Cmd::Status => status(json, v),
        Cmd::Models => models(json, v),
        Cmd::Providers(c) => providers(c, json, v),
        Cmd::Images { server, key_stdin, clear_key } => {
            let h = host(v)?;
            if server.is_some() || key_stdin || clear_key {
                let mut p = json!({});
                if let Some(s) = server {
                    p["baseUrl"] = json!(s);
                }
                if key_stdin {
                    p["key"] = json!(read_secret("image model key")?);
                } else if clear_key {
                    p["key"] = json!("");
                }
                h.call("images.set", p)?;
            }
            let r = h.call("images.get", json!({}))?;
            if json { println!("{r}") } else if r["key"].as_bool() == Some(true) {
                println!("{} Generate(\"ai\", …) uses {}", ui::green("✓"), r["baseUrl"].as_str().unwrap_or(""));
            } else {
                println!("{} No image model key: `lemon images --key-stdin` (or LEMON_IMAGE_KEY).", ui::yellow("!"));
            }
            Ok(0)
        }
        Cmd::Servers(c) => servers(c, json, v),
        Cmd::Codex { action } => {
            let h = host(v)?;
            let r = if action == "login" {
                ui::info(&ui::dim("Opening the browser to sign in with your ChatGPT account…"));
                h.call("codex.login", json!({}))?
            } else {
                h.call("codex.status", json!({}))?
            };
            if json {
                println!("{r}");
            } else if r["loggedIn"].as_bool() == Some(true) {
                println!("{} Codex: signed in{}", ui::green("✓"), r["email"].as_str().map(|e| format!(" as {e}")).unwrap_or_default());
            } else {
                println!("{} Codex: not signed in{} — `lemon codex login`", ui::yellow("!"), r["error"].as_str().map(|e| format!(" ({e})")).unwrap_or_default());
            }
            Ok(0)
        }
        Cmd::Library { action, kind, id, file } => {
            let h = host(v)?;
            if action == "add" {
                let (Some(kind), Some(id), Some(file)) = (kind, id, file) else { bail!("lemon library add <script|shader> <id> <file.pen>") };
                let f = open_existing(&h, &file)?;
                let r = h.call("library.add", json!({ "file": f, "kind": kind, "id": id }))?;
                h.call("save", json!({ "file": f }))?;
                if json { println!("{r}") } else if let Some(node) = r["node"].as_str() {
                    println!("{} added script node {node} ({})", ui::green("✓"), r["uri"].as_str().unwrap_or(""));
                } else {
                    println!("{} shader file beside the file: {} — use it as a shader fill's url", ui::green("✓"), r["url"].as_str().unwrap_or(""));
                }
                return Ok(0);
            }
            let r = h.call("library", json!({}))?;
            if json {
                println!("{r}");
                return Ok(0);
            }
            println!("{}", ui::bold("Design systems") + &ui::dim("  (lemon new <file> --style <id>)"));
            for d in r["designSystems"].as_array().into_iter().flatten() {
                println!("  {:<12} {}", ui::lemon(d["id"].as_str().unwrap_or("")), ui::dim(d["brief"].as_str().unwrap_or("")));
            }
            println!("{}", ui::bold("Scripts") + &ui::dim("  (lemon library add script <id> <file>)"));
            for d in r["scripts"].as_array().into_iter().flatten() {
                println!("  {:<12} {}", ui::lemon(d["id"].as_str().unwrap_or("")), ui::dim(&format!("{} × {}", d["width"], d["height"])));
            }
            println!("{}", ui::bold("Shaders") + &ui::dim("  (lemon library add shader <id> <file>)"));
            for d in r["shaders"].as_array().into_iter().flatten() {
                println!("  {:<16} {}", ui::lemon(d["id"].as_str().unwrap_or("")), ui::dim(&format!("{} · {}", d["kind"].as_str().unwrap_or(""), d["example"].as_str().unwrap_or(""))));
            }
            Ok(0)
        }
    }
}

/// `style:graphite` → the engine's name for a design system; a path stays as it is.
fn style_source(from: &str) -> String {
    match from.strip_prefix("style:") {
        Some(id) => format!("design-system:{id}"),
        None => absolute(Path::new(from)),
    }
}

/// The CLI's data folder (the engine's: $LEMON_HOME or ~/.lemon).
fn home() -> PathBuf {
    let dir = std::env::var_os("LEMON_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default().join(".lemon"));
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn open_existing(h: &Host, file: &Path) -> Result<String> {
    if !file.exists() {
        bail!("There is no file at {}.", file.display());
    }
    Ok(h.open(file, None, false)?["file"].as_str().unwrap_or("").to_string())
}

/// Writes a picture of `file` (or its node) to `out`; the format is the extension's.
pub fn export(h: &Host, file: &str, out: &Path, node: Option<&str>, scale: f64) -> Result<String> {
    let name = out.to_string_lossy().to_lowercase();
    let mut p = json!({ "file": file, "scale": scale });
    if let Some(n) = node {
        p["node"] = json!(n);
    }
    let b64 = |r: &Value| base64::engine::general_purpose::STANDARD.decode(r["data"].as_str().unwrap_or(""));
    // SVG and PDF are drawn as vectors with real text; the others are pictures.
    let bytes = if name.ends_with(".svg") {
        h.call("svg", p)?["svg"].as_str().unwrap_or("").as_bytes().to_vec()
    } else if name.ends_with(".pdf") {
        let r = h.call("pdf", p)?;
        if r["vector"].as_bool() == Some(false) {
            ui::info(&ui::dim("No Chromium to print with, so the PDF holds pictures of its pages (set LEMON_CHROMIUM or run `npx playwright install chromium` for vectors)."));
        }
        b64(&r)?
    } else {
        let format = picture::Format::of(&out.to_string_lossy())?;
        let png = b64(&h.call("render", p)?)?;
        picture::convert(png, format)?
    };
    if let Some(dir) = out.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(out, bytes).with_context(|| format!("Couldn't write {}", out.display()))?;
    Ok(absolute(out))
}

fn parse_pair(s: &str, what: &str, modes: [&str; 2]) -> Result<Value> {
    let mut parts = s.split_whitespace();
    let count: u32 = parts.next().and_then(|n| n.parse().ok()).ok_or_else(|| anyhow!("--{what} takes a count and a mode, like \"3 {}\".", modes[0]))?;
    let mode = parts.next().unwrap_or(modes[0]);
    if !modes.contains(&mode) {
        bail!("--{what}'s mode is {} or {}.", modes[0], modes[1]);
    }
    Ok(json!({ "count": count, "mode": mode }))
}

/// The design request the engine gets.
#[allow(clippy::too_many_arguments)]
fn design_params(file: &str, prompt: &str, model: Option<&str>, effort: Option<&str>, attach: &[PathBuf], team: Option<&str>, variants: Option<&str>) -> Result<Value> {
    let mut p = json!({ "file": file, "prompt": prompt, "attach": attach.iter().map(|a| absolute(a)).collect::<Vec<_>>() });
    if let Some(m) = model {
        p["model"] = json!(m);
    }
    if let Some(e) = effort {
        p["effort"] = json!(e);
    }
    if let Some(t) = team {
        p["team"] = parse_pair(t, "team", ["split", "side"])?;
    }
    if let Some(v) = variants {
        p["variants"] = parse_pair(v, "variants", ["layout", "style"])?;
    }
    for a in attach {
        if !a.exists() {
            bail!("There is no file to attach at {}.", a.display());
        }
    }
    Ok(p)
}

/// Prints the agent events of `file` (all files when None) until the channel closes.
fn follow_events(h: &Host, file: Option<String>, json: bool, prefix: Option<String>) {
    let notes = h.subscribe();
    thread::spawn(move || {
        for n in notes {
            if n.method != "agent" || file.as_deref().is_some_and(|f| n.params["file"].as_str() != Some(f)) {
                continue;
            }
            if let (Some(p), false) = (&prefix, json) {
                eprint!("{} ", ui::dim(p));
            }
            ui::agent_event(&n.params["event"], json);
        }
    });
}

fn design(a: DesignArgs, json: bool, v: bool) -> Result<i32> {
    let prompt = match (&a.prompt_file, a.prompt.as_slice()) {
        (Some(p), _) => std::fs::read_to_string(p).with_context(|| format!("Couldn't read {}", p.display()))?,
        (None, [dash]) if dash == "-" => {
            let mut s = String::new();
            std::io::stdin().read_to_string(&mut s)?;
            s
        }
        (None, words) if !words.is_empty() => words.join(" "),
        _ => bail!("What should it design? `lemon design page.pen \"a landing page for a coffee shop\"`"),
    };
    let h = host(v)?;
    on_interrupt();
    let opened = h.open(&a.file, a.from.as_deref().map(style_source).as_deref(), true)?;
    let file = opened["file"].as_str().unwrap_or("").to_string();
    if !json {
        let what = if opened["created"].as_bool() == Some(true) || a.from.is_some() { "new file" } else { "editing" };
        ui::info(&format!("{} {} {}", ui::lemon("lemon"), file, ui::dim(&format!("({what})"))));
    }
    if a.preview {
        let url = preview::start(h.clone(), a.port)?;
        preview::open_browser(&url);
    }
    follow_events(&h, Some(file.clone()), json, None);
    let params = design_params(&file, &prompt, a.model.as_deref(), a.effort.as_deref(), &a.attach, a.team.as_deref(), a.variants.as_deref())?;
    let r = h.call("design", params)?;
    let ok = r["stats"].as_array().is_some_and(|s| !s.is_empty() && s.iter().all(|s| s["ok"].as_bool() == Some(true)));
    if let Some(out) = &a.export {
        match export(&h, &file, out, None, a.scale) {
            Ok(path) => ui::info(&format!("{} {path}", ui::green("exported"))),
            Err(e) => {
                ui::info(&format!("{} {e:#}", ui::red("export failed:")));
                return Ok(1);
            }
        }
    }
    if !json {
        // The agent's last words are the reply.
        if let Some(reply) = r["stats"].as_array().and_then(|s| s.last()).and_then(|s| s["reply"].as_str()).filter(|s| !s.trim().is_empty()) {
            println!("\n{}", reply.trim());
        }
        ui::info(&format!("{} {file}", ui::dim("saved")));
    } else {
        println!("{}", json!({ "type": "result", "file": file, "ok": ok, "stats": r["stats"] }));
    }
    if a.preview {
        ui::info(&ui::dim("The preview stays open. Ctrl+C to leave."));
        wait_for_interrupt();
    }
    Ok(if ok { 0 } else { 1 })
}

fn wait_for_interrupt() {
    let (tx, rx) = std::sync::mpsc::channel();
    let _ = ctrlc::set_handler(move || {
        let _ = tx.send(());
    });
    let _ = rx.recv();
}

/// One design of a tasks file.
#[derive(serde::Deserialize, Clone)]
struct Task {
    #[serde(alias = "out")]
    file: PathBuf,
    /// Leave out to only export.
    #[serde(default)]
    prompt: Option<String>,
    #[serde(default, alias = "in")]
    from: Option<String>,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    effort: Option<String>,
    #[serde(default, alias = "promptFiles")]
    attach: Vec<PathBuf>,
    #[serde(default)]
    export: Option<PathBuf>,
    #[serde(default)]
    scale: Option<f64>,
    #[serde(default)]
    team: Option<String>,
    #[serde(default)]
    variants: Option<String>,
}

fn tasks(path: &Path, jobs: usize, model: Option<String>, json: bool, v: bool) -> Result<i32> {
    let text = std::fs::read_to_string(path).with_context(|| format!("Couldn't read {}", path.display()))?;
    let value: Value = json5::from_str(&text).map_err(|e| anyhow!("{} isn't JSON: {e}", path.display()))?;
    let list = value.get("tasks").cloned().unwrap_or(value);
    let mut list: Vec<Task> = serde_json::from_value(list).map_err(|e| anyhow!("Each task needs a \"file\" ({e})."))?;
    // Paths are read from the tasks file's folder.
    let base = path.parent().map(Path::to_path_buf).unwrap_or_default();
    let at = |p: &Path| if p.is_absolute() { p.to_path_buf() } else { base.join(p) };
    for t in &mut list {
        t.file = at(&t.file);
        t.attach = t.attach.iter().map(|p| at(p)).collect();
        t.export = t.export.as_deref().map(at);
        t.from = t.from.as_deref().map(|f| if f.starts_with("style:") { f.to_string() } else { at(Path::new(f)).to_string_lossy().into_owned() });
        if t.model.is_none() {
            t.model = model.clone();
        }
        if t.prompt.is_none() && t.export.is_none() {
            bail!("A task for {} has nothing to do: give it a \"prompt\", an \"export\" or both.", t.file.display());
        }
    }
    let h = host(v)?;
    on_interrupt();
    let total = list.len();
    let queue = Arc::new(std::sync::Mutex::new(list.into_iter().enumerate().collect::<Vec<_>>()));
    let results = Arc::new(std::sync::Mutex::new(Vec::new()));
    let workers: Vec<_> = (0..jobs.max(1).min(total.max(1)))
        .map(|_| {
            let (h, queue, results) = (h.clone(), queue.clone(), results.clone());
            thread::spawn(move || {
                loop {
                    let next = queue.lock().unwrap().pop();
                    let Some((i, t)) = next else { break };
                    let label = format!("[{}/{total}]", i + 1);
                    let outcome = (|| -> Result<bool> {
                        // Exporting alone needs a file that's there, and leaves it as it is.
                        if t.prompt.is_none() && t.from.is_none() && !t.file.exists() {
                            bail!("{} doesn't exist", t.file.display());
                        }
                        let r = h.open(&t.file, t.from.as_deref().map(style_source).as_deref(), t.prompt.is_some() || t.from.is_some())?;
                        let file = r["file"].as_str().unwrap_or("").to_string();
                        let what = t.prompt.as_deref().map(|p| p.chars().take(60).collect::<String>()).unwrap_or_else(|| "export".into());
                        if !json {
                            ui::info(&format!("{} {} {}", ui::lemon(&label), ui::bold(&file), ui::dim(&what)));
                        }
                        let mut ok = true;
                        if let Some(prompt) = &t.prompt {
                            follow_events(&h, Some(file.clone()), json, Some(label.clone()));
                            let p = design_params(&file, prompt, t.model.as_deref(), t.effort.as_deref(), &t.attach, t.team.as_deref(), t.variants.as_deref())?;
                            let r = h.call("design", p)?;
                            ok = r["stats"].as_array().is_some_and(|s| s.iter().all(|s| s["ok"].as_bool() == Some(true)));
                        }
                        if let Some(out) = &t.export {
                            export(&h, &file, out, None, t.scale.unwrap_or(2.0))?;
                        }
                        h.call("close", json!({ "file": file }))?;
                        Ok(ok)
                    })();
                    results.lock().unwrap().push((i, t.file.clone(), outcome.map_err(|e| format!("{e:#}"))));
                }
            })
        })
        .collect();
    // Tasks are taken from the end of the queue: put them back in order first.
    queue.lock().unwrap().reverse();
    for w in workers {
        let _ = w.join();
    }
    let mut results = results.lock().unwrap().clone();
    results.sort_by_key(|(i, _, _)| *i);
    let failed = results.iter().filter(|(_, _, r)| !matches!(r, Ok(true))).count();
    if json {
        println!("{}", json!({ "type": "tasks", "ok": failed == 0, "results": results.iter().map(|(i, f, r)| json!({ "task": i + 1, "file": absolute(f), "ok": matches!(r, Ok(true)), "error": r.as_ref().err() })).collect::<Vec<_>>() }));
    } else {
        ui::info(&format!("\n{}", ui::bold("Tasks")));
        for (i, f, r) in &results {
            let mark = match r {
                Ok(true) => ui::green("✓"),
                Ok(false) => ui::yellow("!"),
                Err(_) => ui::red("✗"),
            };
            ui::info(&format!("  {mark} {} {}{}", i + 1, f.display(), r.as_ref().err().map(|e| format!(" — {}", ui::red(e))).unwrap_or_default()));
        }
    }
    Ok(if failed == 0 { 0 } else { 1 })
}

/// The MCP server: passed through to the app when it's open, else served by the engine here.
fn mcp(files: Vec<PathBuf>, agent: &str, headless: bool, app_only: bool, with_preview: bool, port: u16, v: bool) -> Result<i32> {
    if !headless {
        if let Some(conn) = app::connect(agent) {
            ui::info(&ui::dim("lemon mcp: working in the Lemon app"));
            let mut to_app = conn.split()?;
            let mut from_app = conn;
            let up = thread::spawn(move || {
                let _ = std::io::copy(&mut std::io::stdin().lock(), &mut to_app);
            });
            let _ = std::io::copy(&mut from_app, &mut std::io::stdout().lock());
            drop(up);
            return Ok(0);
        }
        if app_only {
            bail!("Lemon isn't open.");
        }
    }
    let h = host(v)?;
    for f in &files {
        h.open(f, None, true)?;
    }
    let session = h.call("mcp.open", json!({ "agent": agent }))?["session"].as_str().unwrap_or("").to_string();
    if with_preview {
        let url = preview::start(h.clone(), port)?;
        preview::open_browser(&url);
    }
    ui::info(&ui::dim("lemon mcp: working headless"));
    let notes = h.subscribe();
    let out_session = session.clone();
    thread::spawn(move || {
        let mut out = std::io::stdout();
        for n in notes {
            if n.method == "mcp" && n.params["session"].as_str() == Some(&out_session) {
                let _ = writeln!(out, "{}", n.params["message"].as_str().unwrap_or(""));
                let _ = out.flush();
            }
        }
    });
    for line in std::io::stdin().lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        h.call("mcp.send", json!({ "session": session, "message": line }))?;
    }
    Ok(0)
}

fn read_secret(what: &str) -> Result<String> {
    if std::io::IsTerminal::is_terminal(&std::io::stdin()) {
        eprint!("Paste the {what} and press Enter: ");
        std::io::stderr().flush()?;
    }
    let mut s = String::new();
    std::io::stdin().lock().read_line(&mut s)?;
    let s = s.trim().to_string();
    if s.is_empty() {
        bail!("No key was given.");
    }
    Ok(s)
}

fn status(json: bool, v: bool) -> Result<i32> {
    let engine = host::engine_path();
    let node = std::process::Command::new(host::node()).arg("--version").output().ok().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
    let app_open = app::running();
    let mut out = json!({ "engine": engine.as_ref().map(|p| p.display().to_string()).ok(), "node": node, "app": app_open, "home": home().display().to_string() });
    if engine.is_ok() && node.is_some() {
        let h = host(v)?;
        let models = h.call("models", json!({}))?;
        out["claude"] = json!({ "ok": models["claudeError"].is_null(), "error": models["claudeError"], "models": models["claude"].as_array().map(|a| a.len()) });
        out["codex"] = h.call("codex.status", json!({}))?;
        out["images"] = h.call("images.get", json!({}))?;
        out["providers"] = json!(models["providers"].as_array().map(|a| a.iter().filter(|p| p["keyMasked"].is_string()).map(|p| p["name"].clone()).collect::<Vec<_>>()));
        let s = h.call("servers.list", json!({}))?;
        out["servers"] = s["status"].clone();
    }
    if json {
        println!("{out}");
        return Ok(0);
    }
    let line = |ok: bool, what: &str, detail: String| println!("  {} {:<10} {}", if ok { ui::green("✓") } else { ui::yellow("!") }, what, ui::dim(&detail));
    println!("{}", ui::bold("lemon status"));
    line(engine.is_ok(), "engine", engine.as_ref().map(|p| p.display().to_string()).unwrap_or_else(|e| e.to_string()));
    line(node.is_some(), "node", node.clone().unwrap_or_else(|| "not found (install Node 22+, or set LEMON_NODE)".into()));
    line(true, "data", out["home"].as_str().unwrap_or("").into());
    line(app_open, "app", if app_open { "open: `lemon mcp` and `lemon shell --app` work in it".into() } else { "not open: everything runs headless".into() });
    if out.get("claude").is_some() {
        let c = &out["claude"];
        line(c["ok"].as_bool() == Some(true), "claude", if c["ok"].as_bool() == Some(true) { format!("signed in ({} models)", c["models"]) } else { { let e = c["error"].as_str().unwrap_or("not available"); if e.contains("install") { e.to_string() } else { format!("{e} — sign in with `claude` (Claude Code)") } } });
        let x = &out["codex"];
        line(x["loggedIn"].as_bool() == Some(true), "codex", if x["loggedIn"].as_bool() == Some(true) { format!("signed in{}", x["email"].as_str().map(|e| format!(" as {e}")).unwrap_or_default()) } else { "not signed in — `lemon codex login`".into() });
        let i = &out["images"];
        line(i["key"].as_bool() == Some(true), "images", if i["key"].as_bool() == Some(true) { i["baseUrl"].as_str().unwrap_or("").into() } else { "no key — `lemon images --key-stdin`".into() });
        let p = out["providers"].as_array().cloned().unwrap_or_default();
        line(true, "providers", if p.is_empty() { "none with a key".into() } else { p.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ") });
        let s = out["servers"].as_object().cloned().unwrap_or_default();
        line(true, "servers", if s.is_empty() { "no MCP servers for the agent".into() } else { s.iter().map(|(n, st)| format!("{n} ({})", st["state"].as_str().unwrap_or("?"))).collect::<Vec<_>>().join(", ") });
    }
    Ok(0)
}

fn models(json: bool, v: bool) -> Result<i32> {
    let h = host(v)?;
    let r = h.call("models", json!({}))?;
    if json {
        println!("{r}");
        return Ok(0);
    }
    println!("{}{}", ui::bold("Claude"), r["claudeError"].as_str().map(|e| ui::dim(&format!("  (couldn't ask Claude Code: {e}; these are the usual ones)"))).unwrap_or_default());
    for m in r["claude"].as_array().into_iter().flatten() {
        println!("  {:<28} {}", ui::lemon(m["id"].as_str().unwrap_or("")), ui::dim(m["label"].as_str().unwrap_or("")));
    }
    println!("{}", ui::bold("Codex"));
    println!("  {:<28} {}", ui::lemon("codex"), ui::dim("Codex chooses"));
    for m in r["codex"].as_array().into_iter().flatten() {
        println!("  {:<28} {}", ui::lemon(&format!("codex:{}", m["id"].as_str().unwrap_or(""))), ui::dim(m["label"].as_str().unwrap_or("")));
    }
    if let Some(e) = r["codexError"].as_str() {
        println!("  {}", ui::dim(&format!("(couldn't list Codex's models: {e})")));
    }
    println!("{}", ui::bold("Providers") + &ui::dim("  (need a key: lemon providers key <id>)"));
    for p in r["providers"].as_array().into_iter().flatten() {
        let has_key = p["keyMasked"].is_string();
        for m in p["models"].as_array().into_iter().flatten() {
            let id = format!("prov:{}:{}", p["id"].as_str().unwrap_or(""), m["id"].as_str().unwrap_or(""));
            println!("  {:<40} {}", if has_key { ui::lemon(&id) } else { ui::dim(&id) }, ui::dim(&format!("{} · {}", p["name"].as_str().unwrap_or(""), m["label"].as_str().unwrap_or(m["id"].as_str().unwrap_or("")))));
        }
    }
    Ok(0)
}

fn providers(c: ProvidersCmd, json: bool, v: bool) -> Result<i32> {
    let h = host(v)?;
    match c {
        ProvidersCmd::List => {
            let r = h.call("providers.list", json!({}))?;
            if json {
                println!("{r}");
            } else {
                for p in r.as_array().into_iter().flatten() {
                    let key = p["keyMasked"].as_str().map(|k| ui::green(&format!("key {k}"))).unwrap_or_else(|| ui::dim("no key"));
                    println!("  {:<12} {:<22} {key}  {}", ui::lemon(p["id"].as_str().unwrap_or("")), p["name"].as_str().unwrap_or(""), ui::dim(p["baseUrl"].as_str().unwrap_or("")));
                }
            }
        }
        ProvidersCmd::Key { id, clear } => {
            let key = if clear { String::new() } else { read_secret(&format!("{id} key"))? };
            h.call("providers.key", json!({ "id": id, "key": key }))?;
            println!("{} {id}: key {}", ui::green("✓"), if clear { "cleared" } else { "saved" });
        }
        ProvidersCmd::Add { file } => {
            let draft: Value = json5::from_str(&std::fs::read_to_string(&file)?).map_err(|e| anyhow!("{} isn't JSON: {e}", file.display()))?;
            let r = h.call("providers.save", json!({ "draft": draft }))?;
            println!("{} {} ({})", ui::green("✓"), r["name"].as_str().unwrap_or(""), r["id"].as_str().unwrap_or(""));
        }
        ProvidersCmd::Remove { id } => {
            h.call("providers.remove", json!({ "id": id }))?;
            println!("{} removed {id}", ui::green("✓"));
        }
    }
    Ok(0)
}

fn servers(c: ServersCmd, json: bool, v: bool) -> Result<i32> {
    let h = host(v)?;
    let list = h.call("servers.list", json!({}))?;
    let mut servers = list["servers"].as_object().cloned().unwrap_or_default();
    match c {
        ServersCmd::List => {
            if json {
                println!("{list}");
            } else if servers.is_empty() {
                println!("{}", ui::dim("No MCP servers yet. `lemon servers add linear --url https://mcp.linear.app/mcp`"));
            } else {
                for (name, s) in &servers {
                    let state = list["status"][name]["state"].as_str().unwrap_or("?");
                    let where_ = s["url"].as_str().map(str::to_string).or_else(|| s["command"].as_str().map(str::to_string)).unwrap_or_default();
                    let mark = if matches!(state, "needs-sign-in" | "key-rejected" | "unreachable") { ui::yellow(state) } else { ui::green(state) };
                    println!("  {:<14} {mark}  {}", ui::lemon(name), ui::dim(&where_));
                }
            }
        }
        ServersCmd::Add { name, url, header, command, args } => {
            let entry = match (url, command) {
                (Some(url), None) => {
                    let mut headers = serde_json::Map::new();
                    for hd in header {
                        let (k, v) = hd.split_once(':').ok_or_else(|| anyhow!("A header reads `Name: value`."))?;
                        headers.insert(k.trim().into(), json!(v.trim()));
                    }
                    if headers.is_empty() { json!({ "url": url }) } else { json!({ "url": url, "headers": headers }) }
                }
                (None, Some(command)) => json!({ "command": command, "args": args }),
                _ => bail!("Give a --url, or a --command to run."),
            };
            servers.insert(name.clone(), entry);
            h.call("servers.set", json!({ "servers": servers }))?;
            println!("{} added {name}", ui::green("✓"));
        }
        ServersCmd::Remove { name } => {
            if servers.remove(&name).is_none() {
                bail!("There is no server \"{name}\".");
            }
            h.call("servers.set", json!({ "servers": servers }))?;
            println!("{} removed {name}", ui::green("✓"));
        }
        ServersCmd::SignIn { name } => {
            ui::info(&ui::dim("Opening the browser to sign in…"));
            h.call("servers.signIn", json!({ "name": name }))?;
            println!("{} signed in to {name}", ui::green("✓"));
        }
        ServersCmd::SignOut { name } => {
            h.call("servers.signOut", json!({ "name": name }))?;
            println!("{} signed out of {name}", ui::green("✓"));
        }
    }
    Ok(0)
}
