use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::state::AppState;
use crate::util::{display_path, new_id, now_iso, strip_ansi};

const RING_CAP: usize = 12_000;

struct PtySession {
    id: String,
    title: String,
    cwd: String,
    created_at: String,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    ring: Arc<Mutex<VecDeque<u8>>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PtyInfo {
    pub id: String,
    pub title: String,
    pub cwd: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
struct PtyDataEvent {
    id: String,
    data: String,
    closed: bool,
}

fn store() -> &'static Mutex<HashMap<String, PtySession>> {
    static STORE: OnceLock<Mutex<HashMap<String, PtySession>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn default_shell() -> (String, Vec<String>) {
    #[cfg(windows)]
    {
        if which_exists("pwsh.exe") {
            return ("pwsh.exe".into(), vec!["-NoLogo".into()]);
        }
        ("powershell.exe".into(), vec!["-NoLogo".into()])
    }
    #[cfg(not(windows))]
    {
        let sh = std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into());
        (sh, vec![])
    }
}

#[cfg(windows)]
fn which_exists(bin: &str) -> bool {
    if let Ok(paths) = std::env::var("PATH") {
        for p in std::env::split_paths(&paths) {
            if p.join(bin).is_file() {
                return true;
            }
        }
    }
    false
}

#[tauri::command]
pub fn pty_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    cols: Option<u16>,
    rows: Option<u16>,
    cwd: Option<String>,
    title: Option<String>,
) -> Result<PtyInfo, String> {
    let workdir = cwd
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(|| state.load_settings().active_workspace.map(PathBuf::from).filter(|p| p.is_dir()))
        .unwrap_or_else(|| state.download_dir());
    let _ = std::fs::create_dir_all(&workdir);

    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.unwrap_or(24).clamp(6, 200),
            cols: cols.unwrap_or(96).clamp(20, 400),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Could not open PTY: {e}"))?;

    let (shell, args) = default_shell();
    let mut cmd = CommandBuilder::new(&shell);
    for a in args {
        cmd.arg(a);
    }
    cmd.cwd(&workdir);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");

    let child = pair.slave.spawn_command(cmd).map_err(|e| format!("Could not spawn shell {shell}: {e}"))?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| format!("Could not clone PTY reader: {e}"))?;
    let writer = pair.master.take_writer().map_err(|e| format!("Could not open PTY writer: {e}"))?;

    let id = new_id();
    let created_at = now_iso();
    let cwd_disp = display_path(&workdir);
    let label = title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| {
        workdir
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| format!("Terminal · {n}"))
            .unwrap_or_else(|| "Terminal".into())
    });

    let ring = Arc::new(Mutex::new(VecDeque::with_capacity(RING_CAP)));
    let ring_clone = Arc::clone(&ring);
    let id_clone = id.clone();

    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => {
                    let _ = app.emit("pty-data", PtyDataEvent { id: id_clone.clone(), data: String::new(), closed: true });
                    break;
                }
                Ok(n) => {
                    let slice = &buf[..n];
                    if let Ok(mut guard) = ring_clone.lock() {
                        for &b in slice {
                            if guard.len() >= RING_CAP {
                                guard.pop_front();
                            }
                            guard.push_back(b);
                        }
                    }
                    let text = String::from_utf8_lossy(slice).to_string();
                    let _ = app.emit("pty-data", PtyDataEvent { id: id_clone.clone(), data: text, closed: false });
                }
                Err(_) => {
                    let _ = app.emit("pty-data", PtyDataEvent { id: id_clone.clone(), data: String::new(), closed: true });
                    break;
                }
            }
        }
    });

    let info = PtyInfo { id: id.clone(), title: label.clone(), cwd: cwd_disp.clone(), created_at: created_at.clone() };
    let sess = PtySession {
        id: id.clone(),
        title: label,
        cwd: cwd_disp,
        created_at,
        master: pair.master,
        writer,
        child,
        ring,
    };
    store().lock().map_err(|_| "PTY store poisoned".to_string())?.insert(id, sess);
    Ok(info)
}

#[tauri::command]
pub fn pty_write(id: String, data: String) -> Result<(), String> {
    let mut guard = store().lock().map_err(|_| "PTY store poisoned".to_string())?;
    let sess = guard.get_mut(&id).ok_or_else(|| "Terminal session not found.".to_string())?;
    sess.writer.write_all(data.as_bytes()).map_err(|e| format!("PTY write failed: {e}"))?;
    let _ = sess.writer.flush();
    Ok(())
}

#[tauri::command]
pub fn pty_resize(id: String, cols: u16, rows: u16) -> Result<(), String> {
    let guard = store().lock().map_err(|_| "PTY store poisoned".to_string())?;
    let sess = guard.get(&id).ok_or_else(|| "Terminal session not found.".to_string())?;
    sess.master
        .resize(PtySize {
            rows: rows.clamp(6, 200),
            cols: cols.clamp(20, 400),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("PTY resize failed: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn pty_kill(id: String) -> Result<(), String> {
    let mut guard = store().lock().map_err(|_| "PTY store poisoned".to_string())?;
    if let Some(mut sess) = guard.remove(&id) {
        let _ = sess.child.kill();
    }
    Ok(())
}

#[tauri::command]
pub fn pty_list() -> Result<Vec<PtyInfo>, String> {
    let guard = store().lock().map_err(|_| "PTY store poisoned".to_string())?;
    Ok(guard
        .values()
        .map(|s| PtyInfo {
            id: s.id.clone(),
            title: s.title.clone(),
            cwd: s.cwd.clone(),
            created_at: s.created_at.clone(),
        })
        .collect())
}

#[tauri::command]
pub fn pty_recent_output(id: Option<String>, max_chars: Option<usize>) -> Result<String, String> {
    let limit = max_chars.unwrap_or(4000).clamp(200, 12000);
    let guard = store().lock().map_err(|_| "PTY store poisoned".to_string())?;
    let sess = match id {
        Some(ref target) => guard.get(target),
        None => guard.values().next(),
    };
    let Some(sess) = sess else {
        return Ok(String::new());
    };
    let bytes: Vec<u8> = sess.ring.lock().map(|r| r.iter().copied().collect()).unwrap_or_default();
    let cleaned = strip_ansi(&String::from_utf8_lossy(&bytes));
    let tail: String = cleaned.chars().rev().take(limit).collect::<String>().chars().rev().collect();
    Ok(tail)
}
