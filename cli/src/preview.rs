//! The live preview: a page on this computer showing the open files' frames, drawn by the engine, redrawn
//! as they change, with what the agent is doing beside them. The page asks every so often what changed
//! (no connection is kept open), so it works in any browser and survives the CLI restarting.

use crate::host::Host;
use crate::picture::{Format, convert};
use crate::ui;
use anyhow::{Result, anyhow};
use base64::Engine;
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::thread;
use tiny_http::{Header, Request, Response, Server};

const PAGE: &str = include_str!("preview.html");
const KEEP_EVENTS: usize = 400;
const KEEP_PICTURES: usize = 160;

/// The app's interface fonts, so the page looks like it.
const FONTS: [(&str, &[u8]); 3] = [
    ("selawk.ttf", include_bytes!("../../src/renderer/ui-fonts/selawk.ttf")),
    ("selawksl.ttf", include_bytes!("../../src/renderer/ui-fonts/selawksl.ttf")),
    ("selawksb.ttf", include_bytes!("../../src/renderer/ui-fonts/selawksb.ttf")),
];

struct State {
    host: Arc<Host>,
    seq: Mutex<u64>,
    events: Mutex<VecDeque<(u64, Value)>>,
    versions: Mutex<HashMap<String, u64>>,
    pictures: Mutex<VecDeque<(String, Vec<u8>, String)>>,
    /// Where each agent last worked, by file and agent: the page follows the newest.
    focus: Mutex<HashMap<String, Value>>,
}

/// Starts the preview of every file open in the engine on `port` (the next free one if it is
/// taken); returns its address. It runs until the program ends.
pub fn start(host: Arc<Host>, port: u16) -> Result<String> {
    let (server, port) = bind(port)?;
    let state = Arc::new(State {
        host: host.clone(),
        seq: Mutex::new(0),
        events: Mutex::new(VecDeque::new()),
        versions: Mutex::new(HashMap::new()),
        pictures: Mutex::new(VecDeque::new()),
        focus: Mutex::new(HashMap::new()),
    });
    {
        let state = state.clone();
        let notes = host.subscribe();
        thread::spawn(move || {
            for n in notes {
                match n.method.as_str() {
                    "changed" => {
                        let file = n.params["file"].as_str().unwrap_or("").to_string();
                        state.versions.lock().unwrap().insert(file, n.params["version"].as_u64().unwrap_or(0));
                        bump(&state, json!({ "type": "changed", "file": n.params["file"] }), false);
                    }
                    "agent" => {
                        let mut e = n.params["event"].clone();
                        e["file"] = n.params["file"].clone();
                        match e["type"].as_str() {
                            // Where the script being written will go: the landing (step-progress) says it better.
                            Some("step-target") => {}
                            // Many a second: only the newest place counts, not a list of them.
                            Some("step-progress") => focus(&state, &e, &e["focus"]),
                            Some("step-end" | "mcp-step") => {
                                if e["focus"].is_object() {
                                    focus(&state, &e, &e["focus"]);
                                }
                                bump(&state, e, true);
                            }
                            _ => bump(&state, e, true),
                        }
                    }
                    _ => {}
                }
            }
        });
    }
    let server = Arc::new(server);
    for _ in 0..4 {
        let server = server.clone();
        let state = state.clone();
        thread::spawn(move || {
            for req in server.incoming_requests() {
                let state = state.clone();
                thread::spawn(move || answer(&state, req));
            }
        });
    }
    Ok(format!("http://127.0.0.1:{port}/"))
}

/// Notes where an agent is working (a box on the canvas).
fn focus(state: &State, e: &Value, f: &Value) {
    let who = match (&e["agent"], &e["who"]) {
        (Value::Number(n), _) => n.to_string(),
        (_, Value::String(w)) => w.clone(),
        _ => "0".into(),
    };
    let file = e["file"].as_str().unwrap_or("").to_string();
    let seq = {
        let mut seq = state.seq.lock().unwrap();
        *seq += 1;
        *seq
    };
    let mut entry = json!({ "seq": seq, "file": file, "who": who, "x": f["x"], "y": f["y"], "w": f["w"], "h": f["h"], "id": f["id"], "created": f["created"] });
    if let Some(i) = e["index"].as_u64().or_else(|| e["step"]["index"].as_u64()) {
        entry["step"] = json!(i);
    }
    state.focus.lock().unwrap().insert(format!("{file}\u{0}{who}"), entry);
}

/// Notes that something happened; agent events are kept for the page to show.
fn bump(state: &State, e: Value, keep: bool) {
    let mut seq = state.seq.lock().unwrap();
    *seq += 1;
    if keep {
        let mut events = state.events.lock().unwrap();
        events.push_back((*seq, e));
        while events.len() > KEEP_EVENTS {
            events.pop_front();
        }
    }
}

fn bind(port: u16) -> Result<(Server, u16)> {
    if port == 0 {
        let s = Server::http("127.0.0.1:0").map_err(|e| anyhow!("{e}"))?;
        let p = s.server_addr().to_ip().map(|a| a.port()).unwrap_or(0);
        return Ok((s, p));
    }
    for p in port..port.saturating_add(20) {
        if let Ok(s) = Server::http(("127.0.0.1", p)) {
            return Ok((s, p));
        }
    }
    Err(anyhow!("No free port from {port} on for the preview; pass --port."))
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap()
}

fn query(url: &str) -> HashMap<String, String> {
    let q = url.split_once('?').map(|(_, q)| q).unwrap_or("");
    q.split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (decode(k), decode(v)))
        .collect()
}

fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                if let Ok(b) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or(""), 16) {
                    out.push(b);
                    i += 2;
                } else {
                    out.push(b'%');
                }
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn json_response(v: Value) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_data(v.to_string().into_bytes()).with_header(header("Content-Type", "application/json")).with_header(header("Cache-Control", "no-store"))
}

fn answer(state: &State, req: Request) {
    let url = req.url().to_string();
    let path = url.split('?').next().unwrap_or("/").to_string();
    let q = query(&url);
    let open_files = || -> Vec<String> {
        state.host.call("files", json!({})).ok().and_then(|v| v.as_array().map(|a| a.iter().filter_map(|f| f["file"].as_str().map(str::to_string)).collect())).unwrap_or_default()
    };
    let file_ok = |f: &str| open_files().iter().any(|x| x == f);
    let response = match path.as_str() {
        "/" => Response::from_data(PAGE.as_bytes().to_vec()).with_header(header("Content-Type", "text/html; charset=utf-8")),
        p if p.starts_with("/fonts/") => match FONTS.iter().find(|(name, _)| p == format!("/fonts/{name}")) {
            Some((_, bytes)) => Response::from_data(bytes.to_vec()).with_header(header("Content-Type", "font/ttf")).with_header(header("Cache-Control", "max-age=86400")),
            None => Response::from_string("not found").with_status_code(404),
        },
        "/api/files" => {
            let files = open_files();
            let versions = state.versions.lock().unwrap().clone();
            let list: Vec<Value> = files
                .iter()
                .map(|f| {
                    let frames = state.host.call("frames", json!({ "file": f })).unwrap_or_else(|e| json!({ "error": e.to_string() }));
                    json!({ "file": f, "name": std::path::Path::new(f).file_name().map(|n| n.to_string_lossy().into_owned()), "version": versions.get(f).copied().unwrap_or(0), "frames": frames })
                })
                .collect();
            json_response(json!(list))
        }
        "/api/poll" => {
            let since: u64 = q.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let seq = *state.seq.lock().unwrap();
            let events: Vec<Value> = state.events.lock().unwrap().iter().filter(|(s, _)| *s > since).map(|(_, e)| e.clone()).collect();
            let focus: Vec<Value> = state.focus.lock().unwrap().values().cloned().collect();
            json_response(json!({ "seq": seq, "versions": *state.versions.lock().unwrap(), "events": events, "focus": focus }))
        }
        "/render" | "/download" => {
            let file = q.get("file").cloned().unwrap_or_default();
            if !file_ok(&file) {
                let _ = req.respond(Response::from_string("not open").with_status_code(404));
                return;
            }
            let download = path == "/download";
            let mut p = json!({ "file": file });
            if let Some(n) = q.get("node").filter(|n| !n.is_empty()) {
                p["node"] = json!(n);
            }
            let format = q.get("format").and_then(|f| Format::named(f)).unwrap_or(Format::Png);
            if download {
                p["scale"] = json!(q.get("scale").and_then(|s| s.parse::<f64>().ok()).unwrap_or(2.0));
            } else {
                p["scale"] = json!(2);
                p["maxSide"] = json!(q.get("max").and_then(|s| s.parse::<f64>().ok()).unwrap_or(1600.0));
            }
            let key = url.clone();
            let cached = state.pictures.lock().unwrap().iter().find(|(k, _, _)| *k == key).map(|(_, b, m)| (b.clone(), m.clone()));
            let got = match cached {
                Some(c) => Ok(c),
                None => state.host.call("render", p).and_then(|r| {
                    let png = base64::engine::general_purpose::STANDARD.decode(r["data"].as_str().unwrap_or(""))?;
                    let bytes = convert(png, format)?;
                    let mime = format.mime().to_string();
                    let mut pics = state.pictures.lock().unwrap();
                    pics.push_back((key.clone(), bytes.clone(), mime.clone()));
                    while pics.len() > KEEP_PICTURES {
                        pics.pop_front();
                    }
                    Ok((bytes, mime))
                }),
            };
            match got {
                Ok((bytes, mime)) => {
                    let mut r = Response::from_data(bytes).with_header(header("Content-Type", &mime)).with_header(header("Cache-Control", "max-age=3600"));
                    if download {
                        let ext = format.ext();
                        r = r.with_header(header("Content-Disposition", &format!("attachment; filename=\"{}.{ext}\"", q.get("node").cloned().unwrap_or_else(|| "canvas".into()))));
                    }
                    r
                }
                Err(e) => Response::from_string(e.to_string()).with_status_code(500),
            }
        }
        _ => Response::from_string("not found").with_status_code(404),
    };
    let _ = req.respond(response);
}

/// Opens the address in the person's browser (unless LEMON_NO_BROWSER is set); it is printed either way.
pub fn open_browser(url: &str) {
    ui::info(&format!("{} {}", ui::lemon("preview"), ui::bold(url)));
    if std::env::var_os("LEMON_NO_BROWSER").is_some() {
        return;
    }
    let (cmd, args): (&str, Vec<&str>) = if cfg!(target_os = "macos") {
        ("open", vec![url])
    } else if cfg!(windows) {
        ("cmd", vec!["/c", "start", "", url])
    } else {
        ("xdg-open", vec![url])
    };
    let _ = std::process::Command::new(cmd).args(args).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn();
}
