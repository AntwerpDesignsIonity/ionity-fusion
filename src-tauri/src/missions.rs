use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::models::{PathGrant, ToolActivity};
use crate::opencode;
use crate::providers;
use crate::state::AppState;
use crate::util::{display_path, new_id, now_iso, truncate_chars, write_atomic};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissionRecord {
    pub id: String,
    pub title: String,
    pub prompt: String,
    pub mode: String, // "agent" | "aedi" | "answer"
    pub status: String, // "running" | "completed" | "failed" | "cancelled"
    pub workspace_path: String,
    pub worktree_path: Option<String>,
    pub branch: Option<String>,
    pub created_at: String,
    pub finished_at: Option<String>,
    pub output: String,
    pub error: Option<String>,
    pub tools: Vec<ToolActivity>,
}

fn missions_lock() -> &'static Mutex<Vec<MissionRecord>> {
    static LOCK: OnceLock<Mutex<Vec<MissionRecord>>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(Vec::new()))
}

fn mission_pids() -> &'static Mutex<HashMap<String, u32>> {
    static PIDS: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();
    PIDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn missions_file(state: &AppState) -> PathBuf {
    state.dir.join("missions.json")
}

fn ensure_loaded(state: &AppState) {
    if let Ok(mut guard) = missions_lock().lock() {
        if guard.is_empty() {
            if let Ok(bytes) = fs::read(missions_file(state)) {
                if let Ok(mut items) = serde_json::from_slice::<Vec<MissionRecord>>(&bytes) {
                    // Any mission left "running" from a previous app crash becomes "cancelled".
                    for m in &mut items {
                        if m.status == "running" {
                            m.status = "cancelled".into();
                            m.error = Some("Previous app session closed while mission was running.".into());
                        }
                    }
                    *guard = items;
                }
            }
        }
    }
}

fn persist(state_dir: &Path) {
    if let Ok(guard) = missions_lock().lock() {
        if let Ok(bytes) = serde_json::to_vec_pretty(&*guard) {
            let _ = write_atomic(&state_dir.join("missions.json"), &bytes);
        }
    }
}

fn maybe_create_worktree(workspace: &Path, id: &str) -> Option<(PathBuf, String)> {
    let mut check = Command::new("git");
    check.args(["rev-parse", "--is-inside-work-tree"]).current_dir(workspace);
    #[cfg(windows)]
    check.creation_flags(CREATE_NO_WINDOW);
    let ok = check.output().ok().map(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).trim() == "true").unwrap_or(false);
    if !ok {
        return None;
    }
    let short = &id[..id.len().min(8)];
    let branch = format!("fusion/mission-{short}");
    let wt_dir = workspace.parent().unwrap_or(workspace).join(".fusion-worktrees").join(format!("mission-{short}"));
    if let Some(p) = wt_dir.parent() {
        let _ = fs::create_dir_all(p);
    }
    let mut add = Command::new("git");
    add.args(["worktree", "add", "-b", &branch, &wt_dir.to_string_lossy()]).current_dir(workspace);
    #[cfg(windows)]
    add.creation_flags(CREATE_NO_WINDOW);
    if add.output().ok().map(|o| o.status.success()).unwrap_or(false) {
        Some((wt_dir, branch))
    } else {
        None
    }
}

#[tauri::command]
pub fn mission_list(state: State<'_, AppState>) -> Result<Vec<MissionRecord>, String> {
    ensure_loaded(&state);
    let guard = missions_lock().lock().map_err(|_| "Mission store poisoned".to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
pub fn mission_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    prompt: String,
    mode: Option<String>,
    use_worktree: Option<bool>,
) -> Result<MissionRecord, String> {
    ensure_loaded(&state);
    let clean_prompt = prompt.trim().to_string();
    if clean_prompt.is_empty() {
        return Err("Provide a task prompt for the background agent.".into());
    }
    let settings = state.load_settings();
    if settings.no_network_mode {
        let probe_role = if mode.as_deref() == Some("answer") { "orchestrator" } else { "aedi" };
        let probe = state.vault_read(|v| Ok(providers::resolve_role(v, &settings, probe_role)))?;
        if !probe.is_local_only() {
            return Err("No-network mode is ON. Background missions need a local model route (Ollama, LM Studio, llama.cpp, vLLM or Jan). Pick one in Connections -> AI Providers or turn off no-network mode in Settings -> Vault & privacy.".into());
        }
    }
    let base_ws = settings
        .active_workspace
        .as_deref()
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| state.download_dir());
    let _ = fs::create_dir_all(&base_ws);

    let id = new_id();
    let chosen_mode = mode.unwrap_or_else(|| "agent".into());
    let (worktree_path, branch) = if use_worktree.unwrap_or(false) {
        match maybe_create_worktree(&base_ws, &id) {
            Some((wt, br)) => (Some(display_path(&wt)), Some(br)),
            None => (None, None),
        }
    } else {
        (None, None)
    };
    let effective_ws = worktree_path.as_deref().map(PathBuf::from).unwrap_or_else(|| base_ws.clone());
    let mission_title = if title.trim().is_empty() {
        truncate_chars(&clean_prompt.split_whitespace().collect::<Vec<_>>().join(" "), 56)
    } else {
        title.trim().to_string()
    };

    let record = MissionRecord {
        id: id.clone(),
        title: mission_title,
        prompt: clean_prompt.clone(),
        mode: chosen_mode.clone(),
        status: "running".into(),
        workspace_path: display_path(&base_ws),
        worktree_path,
        branch,
        created_at: now_iso(),
        finished_at: None,
        output: String::new(),
        error: None,
        tools: Vec::new(),
    };

    // Snapshot what we need for the background thread before spawning.
    let role = if chosen_mode == "answer" { "orchestrator" } else { "aedi" };
    let resolved = state.vault_read(|v| Ok(providers::resolve_role(v, &settings, role))).ok();
    let grants: Vec<PathGrant> = state.vault_read(|v| Ok(v.path_grants.clone())).unwrap_or_default();
    let (config, model_ref) = state
        .vault_read(|v| Ok(opencode::build_turn_config(&state, v, resolved.as_ref(), &chosen_mode)))
        .map_err(|e| e.to_string())?;
    let exe = opencode::resolve_exe_path(&state).ok_or_else(|| "Bundled OpenCode engine not found.".to_string())?;
    let state_dir = state.dir.clone();
    let dl_dir = state.download_dir();
    let auto_approve = chosen_mode != "answer" && (settings.agent_permission_mode == "speedy" || settings.auto_approve_agent);

    if let Ok(mut guard) = missions_lock().lock() {
        guard.insert(0, record.clone());
        if guard.len() > 40 {
            guard.truncate(40);
        }
    }
    persist(&state_dir);
    let _ = app.emit("mission-update", &record);

    let run_id = id.clone();
    std::thread::spawn(move || {
        let result = opencode::run_mission_process(
            &app,
            &run_id,
            &exe,
            &config,
            model_ref.as_deref(),
            &chosen_mode,
            auto_approve,
            &effective_ws,
            &dl_dir,
            &grants,
            &clean_prompt,
            mission_pids(),
        );

        let updated = if let Ok(mut guard) = missions_lock().lock() {
            if let Some(item) = guard.iter_mut().find(|m| m.id == run_id) {
                if item.status != "cancelled" {
                    match result {
                        Ok(out) => {
                            item.status = "completed".into();
                            item.output = out.text;
                            item.tools = out.tools;
                        }
                        Err(err) => {
                            item.status = "failed".into();
                            item.error = Some(err);
                        }
                    }
                }
                item.finished_at = Some(now_iso());
                Some(item.clone())
            } else {
                None
            }
        } else {
            None
        };
        if let Ok(mut pids) = mission_pids().lock() {
            pids.remove(&run_id);
        }
        persist(&state_dir);
        if let Some(rec) = updated {
            let _ = app.emit("mission-update", &rec);
        }
    });

    Ok(record)
}

#[tauri::command]
pub fn mission_cancel(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    if let Ok(mut pids) = mission_pids().lock() {
        if let Some(pid) = pids.remove(&id) {
            opencode::kill_pid_tree(pid);
        }
    }
    let updated = if let Ok(mut guard) = missions_lock().lock() {
        if let Some(item) = guard.iter_mut().find(|m| m.id == id) {
            item.status = "cancelled".into();
            item.finished_at = Some(now_iso());
            item.error = Some("Cancelled by user.".into());
            Some(item.clone())
        } else {
            None
        }
    } else {
        None
    };
    persist(&state.dir);
    if let Some(rec) = updated {
        let _ = app.emit("mission-update", &rec);
    }
    Ok(())
}

#[tauri::command]
pub fn mission_delete(state: State<'_, AppState>, id: String) -> Result<Vec<MissionRecord>, String> {
    ensure_loaded(&state);
    if let Ok(mut pids) = mission_pids().lock() {
        if let Some(pid) = pids.remove(&id) {
            opencode::kill_pid_tree(pid);
        }
    }
    let out = {
        let mut guard = missions_lock().lock().map_err(|_| "Mission store poisoned".to_string())?;
        guard.retain(|m| m.id != id);
        guard.clone()
    };
    persist(&state.dir);
    Ok(out)
}
