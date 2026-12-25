use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::state::AppState;
use crate::util::{display_path, new_id, now_iso};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewInfo {
    pub id: String,
    pub url: String,
    pub port: u16,
    pub root: String,
    pub entry: String,
    pub wsl: bool,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WslStatus {
    pub available: bool,
    pub distros: Vec<String>,
}

struct PreviewServerState {
    port: u16,
    root: Arc<Mutex<PathBuf>>,
    entry: Arc<Mutex<String>>,
    stop: Arc<AtomicBool>,
}

fn preview_server() -> &'static Mutex<Option<PreviewServerState>> {
    static SERVER: OnceLock<Mutex<Option<PreviewServerState>>> = OnceLock::new();
    SERVER.get_or_init(|| Mutex::new(None))
}

fn wsl_children() -> &'static Mutex<Vec<Child>> {
    static PIDS: OnceLock<Mutex<Vec<Child>>> = OnceLock::new();
    PIDS.get_or_init(|| Mutex::new(Vec::new()))
}

fn mime_for(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" | "cjs" | "jsx" => "application/javascript; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "woff" => "font/woff",
        "ttf" => "font/ttf",
        "wasm" => "application/wasm",
        "pdf" => "application/pdf",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        "txt" | "md" | "py" | "rs" | "ts" | "tsx" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&input[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn listing_html(root: &Path) -> String {
    let mut body = String::from("<!doctype html><html><head><meta charset='utf-8'><title>Fusion Preview</title><style>body{font-family:Inter,system-ui,sans-serif;background:#081226;color:#e2e8f0;padding:28px} a{color:#7dd3fc;text-decoration:none;display:block;padding:6px 0;font-size:14px} li{list-style:none} h1{font-size:18px}</style></head><body><h1>Fusion Preview · Live Backend Server</h1><ul>");
    if let Ok(rd) = fs::read_dir(root) {
        let mut entries: Vec<_> = rd.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().to_string();
            let slash = if e.path().is_dir() { "/" } else { "" };
            body.push_str(&format!("<li><a href='/{}{}'>{}{}</a></li>", name, slash, name, slash));
        }
    }
    body.push_str("</ul></body></html>");
    body
}

fn handle_connection(mut stream: TcpStream, root_dir: PathBuf, entry: String) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf).unwrap_or(0);
    if n == 0 {
        return;
    }
    let req = String::from_utf8_lossy(&buf[..n]);
    let first_line = req.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let raw_path = parts.next().unwrap_or("/");
    if method != "GET" && method != "HEAD" {
        let _ = stream.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\n\r\n");
        return;
    }
    let path_only = raw_path.split('?').next().unwrap_or("/");
    let decoded = percent_decode(path_only);
    let trimmed = decoded.trim_start_matches('/');
    let rel = if trimmed.is_empty() { entry.trim_start_matches('/') } else { trimmed };
    let candidate = if rel.is_empty() { root_dir.clone() } else { root_dir.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR)) };
    let resolved = fs::canonicalize(&candidate).unwrap_or_else(|_| candidate.clone());
    let root_canon = fs::canonicalize(&root_dir).unwrap_or(root_dir.clone());
    if !resolved.starts_with(&root_canon) {
        let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    }
    let (body, content_type): (Vec<u8>, &str) = if resolved.is_dir() {
        let index = resolved.join("index.html");
        if index.is_file() {
            (fs::read(&index).unwrap_or_default(), "text/html; charset=utf-8")
        } else {
            (listing_html(&resolved).into_bytes(), "text/html; charset=utf-8")
        }
    } else if resolved.is_file() {
        (fs::read(&resolved).unwrap_or_default(), mime_for(&resolved))
    } else {
        let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        return;
    };
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        content_type,
        body.len()
    );
    let _ = stream.write_all(header.as_bytes());
    if method != "HEAD" {
        let _ = stream.write_all(&body);
    }
}

fn ensure_server() -> Result<(u16, Arc<Mutex<PathBuf>>, Arc<Mutex<String>>), String> {
    let mut guard = preview_server().lock().map_err(|_| "Preview server lock poisoned".to_string())?;
    if let Some(srv) = guard.as_ref() {
        if !srv.stop.load(Ordering::SeqCst) {
            return Ok((srv.port, Arc::clone(&srv.root), Arc::clone(&srv.entry)));
        }
    }
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Could not bind preview server: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let root = Arc::new(Mutex::new(PathBuf::from(".")));
    let entry = Arc::new(Mutex::new(String::new()));
    let stop = Arc::new(AtomicBool::new(false));
    let root_bg = Arc::clone(&root);
    let entry_bg = Arc::clone(&entry);
    let stop_bg = Arc::clone(&stop);
    let _ = listener.set_nonblocking(true);
    thread::spawn(move || {
        while !stop_bg.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, _)) => {
                    let r = root_bg.lock().map(|g| g.clone()).unwrap_or_else(|_| PathBuf::from("."));
                    let e = entry_bg.lock().map(|g| g.clone()).unwrap_or_default();
                    thread::spawn(move || handle_connection(stream, r, e));
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(35));
                }
                Err(_) => thread::sleep(Duration::from_millis(60)),
            }
        }
    });
    *guard = Some(PreviewServerState { port, root: Arc::clone(&root), entry: Arc::clone(&entry), stop });
    Ok((port, root, entry))
}

fn guess_base(state: &AppState) -> PathBuf {
    state
        .active_workspace()
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| state.download_dir())
}

#[tauri::command]
pub fn preview_start(state: State<'_, AppState>, relative_path: Option<String>, port: Option<u16>) -> Result<PreviewInfo, String> {
    let base = guess_base(&state);
    let rel = relative_path.unwrap_or_default().trim().replace('\\', "/");
    let rel = rel.trim_matches('/').to_string();
    let target = if rel.is_empty() { base.clone() } else { base.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR)) };
    let target = if target.exists() { target } else { base.clone() };
    let (root, entry) = if target.is_file() {
        let parent = target.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| base.clone());
        let name = target.file_name().and_then(|n| n.to_str()).unwrap_or("index.html").to_string();
        (parent, name)
    } else {
        let index = target.join("index.html");
        let entry = if index.is_file() { "index.html".into() } else { String::new() };
        (target, entry)
    };

    // Optional fixed port requested by the user (best-effort static server on ephemeral port when omitted).
    let (used_port, root_arc, entry_arc) = if let Some(want) = port.filter(|p| *p >= 1024) {
        match TcpListener::bind(("127.0.0.1", want)) {
            Ok(l) => {
                let p = l.local_addr().map(|a| a.port()).unwrap_or(want);
                drop(l);
                let (p0, r, e) = ensure_server()?;
                let _ = p0;
                let _ = p;
                (p0, r, e)
            }
            Err(_) => ensure_server()?,
        }
    } else {
        ensure_server()?
    };

    if let Ok(mut g) = root_arc.lock() {
        *g = root.clone();
    }
    if let Ok(mut g) = entry_arc.lock() {
        *g = entry.clone();
    }
    let url = format!("http://127.0.0.1:{used_port}/");
    Ok(PreviewInfo {
        id: new_id(),
        url,
        port: used_port,
        root: display_path(&root),
        entry,
        wsl: false,
        note: format!("Backend static preview server live on 127.0.0.1:{used_port} at {}", now_iso()),
    })
}

#[tauri::command]
pub fn preview_html_inline(state: State<'_, AppState>, html: String, title: Option<String>) -> Result<PreviewInfo, String> {
    let dir = state.dir.join("preview-sandbox");
    let _ = fs::create_dir_all(&dir);
    let safe_title = title.unwrap_or_else(|| "Fusion Preview".into()).replace(['<', '>'], "");
    let doc = if html.to_ascii_lowercase().contains("<html") || html.to_ascii_lowercase().contains("<!doctype") {
        html
    } else {
        format!(
            "<!doctype html><html><head><meta charset='utf-8'><title>{safe_title}</title><style>html,body{{margin:0;min-height:100%;}}body{{font-family:Inter,system-ui,sans-serif;background:#071127;color:#e2e8f0;padding:16px;}}</style></head><body>{html}</body></html>"
        )
    };
    let index = dir.join("index.html");
    fs::write(&index, doc.as_bytes()).map_err(|e| format!("Could not stage preview document: {e}"))?;
    let (port, root_arc, entry_arc) = ensure_server()?;
    if let Ok(mut g) = root_arc.lock() {
        *g = dir.clone();
    }
    if let Ok(mut g) = entry_arc.lock() {
        *g = "index.html".into();
    }
    Ok(PreviewInfo {
        id: new_id(),
        url: format!("http://127.0.0.1:{port}/"),
        port,
        root: display_path(&dir),
        entry: "index.html".into(),
        wsl: false,
        note: format!("Inline HTML running on backend preview server 127.0.0.1:{port} at {}", now_iso()),
    })
}

#[tauri::command]
pub fn preview_stop() -> Result<bool, String> {
    let mut guard = preview_server().lock().map_err(|_| "Preview lock poisoned".to_string())?;
    if let Some(srv) = guard.take() {
        srv.stop.store(true, Ordering::SeqCst);
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub fn wsl_status() -> Result<WslStatus, String> {
    #[cfg(not(windows))]
    {
        let bash = std::path::Path::new("/bin/bash").is_file() || std::path::Path::new("/usr/bin/bash").is_file();
        return Ok(WslStatus { available: bash, distros: if bash { vec!["native-linux".into()] } else { vec![] } });
    }
    #[cfg(windows)]
    {
        let mut cmd = Command::new("wsl.exe");
        cmd.args(["-l", "-q"]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        match cmd.output() {
            Ok(out) if out.status.success() => {
                let mut raw = String::from_utf8_lossy(&out.stdout).to_string();
                if raw.contains('\u{fffd}') || raw.contains('\0') || raw.trim().is_empty() {
                    let u16s: Vec<u16> = out.stdout.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                    raw = String::from_utf16_lossy(&u16s);
                }
                let distros: Vec<String> = raw
                    .replace('\0', "")
                    .lines()
                    .map(|l| l.trim().to_string())
                    .filter(|l| !l.is_empty() && !l.starts_with("Windows Subsystem"))
                    .collect();
                Ok(WslStatus { available: !distros.is_empty(), distros })
            }
            _ => Ok(WslStatus { available: false, distros: vec![] }),
        }
    }
}

fn to_wsl_path(win: &Path) -> String {
    let s = display_path(win).replace('\\', "/");
    let bytes = s.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        format!("/mnt/{}{}", drive, &s[2..])
    } else {
        s
    }
}

#[tauri::command]
pub fn preview_wsl_start(state: State<'_, AppState>, relative_path: Option<String>, port: Option<u16>) -> Result<PreviewInfo, String> {
    let base = guess_base(&state);
    let rel = relative_path.unwrap_or_default().trim().replace('\\', "/");
    let rel = rel.trim_matches('/');
    let target = if rel.is_empty() { base.clone() } else { base.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR)) };
    let (dir, entry) = if target.is_file() {
        (target.parent().map(|p| p.to_path_buf()).unwrap_or_else(|| base.clone()), target.file_name().and_then(|n| n.to_str()).unwrap_or("index.html").to_string())
    } else {
        let has_index = target.join("index.html").is_file();
        (target.clone(), if has_index { "index.html".into() } else { String::new() })
    };
    let _ = fs::create_dir_all(&dir);
    let pick_port = port.filter(|p| *p >= 1024).unwrap_or_else(|| {
        TcpListener::bind("127.0.0.1:0").ok().and_then(|l| l.local_addr().ok()).map(|a| a.port()).unwrap_or(8765)
    });
    let wsl_dir = to_wsl_path(&dir);

    #[cfg(not(windows))]
    {
        // Native Linux backend: spawn python/node static server directly.
        let mut cmd = Command::new("sh");
        cmd.args(["-c", &format!("cd '{}' && (python3 -m http.server {} >/dev/null 2>&1 || python -m http.server {} >/dev/null 2>&1 || npx --yes serve -l {} . >/dev/null 2>&1)", wsl_dir.replace('\'', "'\\''"), pick_port, pick_port, pick_port)]);
        let child = cmd.spawn().map_err(|e| format!("Could not start Linux preview server: {e}"))?;
        if let Ok(mut g) = wsl_children().lock() {
            g.push(child);
        }
        thread::sleep(Duration::from_millis(900));
        return Ok(PreviewInfo {
            id: new_id(),
            url: format!("http://127.0.0.1:{pick_port}/"),
            port: pick_port,
            root: display_path(&dir),
            entry,
            wsl: false,
            note: format!("Native Linux preview server on port {pick_port}"),
        });
    }

    #[cfg(windows)]
    {
        let wsl = wsl_status()?;
        if !wsl.available {
            return Err("WSL is not installed or no Linux distro is available on this PC.".into());
        }
        let script = format!(
            "cd '{}' && (python3 -m http.server {} >/dev/null 2>&1 || python -m http.server {} >/dev/null 2>&1 || npx --yes serve -l {} . >/dev/null 2>&1)",
            wsl_dir.replace('\'', "'\\''"),
            pick_port,
            pick_port,
            pick_port
        );
        let mut cmd = Command::new("wsl.exe");
        cmd.args(["-e", "bash", "-lc", &script]);
        cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        cmd.creation_flags(CREATE_NO_WINDOW);
        let child = cmd.spawn().map_err(|e| format!("Could not start WSL preview server: {e}"))?;
        if let Ok(mut g) = wsl_children().lock() {
            g.push(child);
        }
        // Wait briefly for the WSL server port to answer on localhost.
        let deadline = Instant::now() + Duration::from_millis(3500);
        let mut up = false;
        while Instant::now() < deadline {
            let addr: std::net::SocketAddr = format!("127.0.0.1:{pick_port}").parse().map_err(|e| format!("Bad port address: {e}"))?;
            if TcpStream::connect_timeout(&addr, Duration::from_millis(180)).is_ok() {
                up = true;
                break;
            }
            thread::sleep(Duration::from_millis(180));
        }
        if !up {
            return Err(format!("WSL server did not answer on port {pick_port}. Ensure python3 or npx is installed inside your WSL distro ({}).", wsl.distros.join(", ")));
        }
        Ok(PreviewInfo {
            id: new_id(),
            url: format!("http://127.0.0.1:{pick_port}/"),
            port: pick_port,
            root: display_path(&dir),
            entry,
            wsl: true,
            note: format!("WSL Linux preview server running on port {pick_port} ({})", wsl.distros.join(", ")),
        })
    }
}

#[tauri::command]
pub fn preview_wsl_stop() -> Result<usize, String> {
    let mut stopped = 0usize;
    if let Ok(mut g) = wsl_children().lock() {
        for mut child in g.drain(..) {
            let _ = child.kill();
            let _ = child.wait();
            stopped += 1;
        }
    }
    Ok(stopped)
}
