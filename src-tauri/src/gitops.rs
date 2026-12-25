use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::State;
use walkdir::WalkDir;

use crate::state::AppState;
use crate::util::{display_path, new_id, now_iso, write_atomic};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitChangedFile {
    pub path: String,
    pub status: String, // "M" | "A" | "D" | "??" | "R"
    pub staged: bool,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitStatusSummary {
    pub is_repo: bool,
    pub branch: String,
    pub clean: bool,
    pub files: Vec<GitChangedFile>,
    pub raw_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiffLine {
    pub kind: String, // "hunk" | "add" | "del" | "ctx" | "meta"
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitFileDiff {
    pub path: String,
    pub raw: String,
    pub lines: Vec<DiffLine>,
    pub additions: u32,
    pub deletions: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CheckpointRecord {
    pub id: String,
    pub label: String,
    pub created_at: String,
    pub workspace_path: String,
    pub file_count: usize,
    pub kind: String, // "snapshot"
}

fn git_cmd(cwd: &Path, args: &[&str]) -> Result<(i32, String, String), String> {
    let mut cmd = Command::new("git");
    cmd.args(args).current_dir(cwd);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().map_err(|e| format!("git failed: {e}"))?;
    let code = out.status.code().unwrap_or(-1);
    Ok((
        code,
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
    ))
}

fn active_ws(state: &AppState) -> Result<PathBuf, String> {
    state
        .load_settings()
        .active_workspace
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .ok_or_else(|| "Open a workspace folder first.".to_string())
}

#[tauri::command]
pub fn git_status_summary(state: State<'_, AppState>) -> Result<GitStatusSummary, String> {
    let root = active_ws(&state)?;
    let (code, top, _) = git_cmd(&root, &["rev-parse", "--is-inside-work-tree"]).unwrap_or((-1, String::new(), String::new()));
    if code != 0 || top.trim() != "true" {
        return Ok(GitStatusSummary {
            is_repo: false,
            branch: "not a git repo".into(),
            clean: true,
            files: vec![],
            raw_summary: "Folder is not initialized as a Git repository. Snapshots & Checkpoints still work natively.".into(),
        });
    }
    let (_, branch_out, _) = git_cmd(&root, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or((0, "main".into(), String::new()));
    let branch = branch_out.trim().to_string();
    let (_, porcelain, _) = git_cmd(&root, &["status", "--porcelain=v1"]).unwrap_or((0, String::new(), String::new()));
    let (_, numstat, _) = git_cmd(&root, &["diff", "--numstat", "HEAD"]).unwrap_or((0, String::new(), String::new()));

    let mut stats = std::collections::HashMap::<String, (u32, u32)>::new();
    for line in numstat.lines() {
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() >= 3 {
            let add = parts[0].parse::<u32>().unwrap_or(0);
            let del = parts[1].parse::<u32>().unwrap_or(0);
            stats.insert(parts[2].replace('\\', "/"), (add, del));
        }
    }

    let mut files = Vec::new();
    for line in porcelain.lines() {
        if line.len() < 4 {
            continue;
        }
        let x = &line[0..1];
        let y = &line[1..2];
        let rel = line[3..].trim().trim_matches('"').replace('\\', "/");
        let status = if x == "?" && y == "?" {
            "??".to_string()
        } else if y != " " {
            y.to_string()
        } else {
            x.to_string()
        };
        let staged = x != " " && x != "?";
        let (additions, deletions) = stats.get(&rel).copied().unwrap_or((0, 0));
        files.push(GitChangedFile {
            path: rel,
            status,
            staged,
            additions,
            deletions,
        });
    }
    let clean = files.is_empty();
    let raw_summary = if clean {
        format!("Branch {branch} · working tree clean")
    } else {
        format!("Branch {branch} · {} changed file(s)", files.len())
    };
    Ok(GitStatusSummary { is_repo: true, branch, clean, files, raw_summary })
}

pub fn parse_unified_diff(raw: &str) -> (Vec<DiffLine>, u32, u32) {
    let mut lines = Vec::new();
    let mut old_ln: u32 = 0;
    let mut new_ln: u32 = 0;
    let mut adds: u32 = 0;
    let mut dels: u32 = 0;

    for raw_line in raw.lines() {
        if raw_line.starts_with("@@") {
            // Parse @@ -a,b +c,d @@
            if let Some(rest) = raw_line.strip_prefix("@@ -") {
                let mut parts = rest.split_whitespace();
                if let Some(old_part) = parts.next() {
                    old_ln = old_part.split(',').next().and_then(|s| s.parse().ok()).unwrap_or(1);
                }
                if let Some(new_part) = parts.next() {
                    new_ln = new_part.trim_start_matches('+').split(',').next().and_then(|s| s.parse().ok()).unwrap_or(1);
                }
            }
            lines.push(DiffLine { kind: "hunk".into(), old_line: None, new_line: None, text: raw_line.into() });
        } else if raw_line.starts_with("+++") || raw_line.starts_with("---") || raw_line.starts_with("diff --git") || raw_line.starts_with("index ") {
            lines.push(DiffLine { kind: "meta".into(), old_line: None, new_line: None, text: raw_line.into() });
        } else if let Some(rest) = raw_line.strip_prefix('+') {
            adds += 1;
            lines.push(DiffLine { kind: "add".into(), old_line: None, new_line: Some(new_ln), text: rest.into() });
            new_ln += 1;
        } else if let Some(rest) = raw_line.strip_prefix('-') {
            dels += 1;
            lines.push(DiffLine { kind: "del".into(), old_line: Some(old_ln), new_line: None, text: rest.into() });
            old_ln += 1;
        } else {
            let text = raw_line.strip_prefix(' ').unwrap_or(raw_line);
            lines.push(DiffLine { kind: "ctx".into(), old_line: Some(old_ln), new_line: Some(new_ln), text: text.into() });
            old_ln += 1;
            new_ln += 1;
        }
    }
    (lines, adds, dels)
}

#[tauri::command]
pub fn git_file_diff(state: State<'_, AppState>, relative_path: String) -> Result<GitFileDiff, String> {
    let root = active_ws(&state)?;
    let rel = relative_path.trim().replace('\\', "/");
    let (_, mut raw, _) = git_cmd(&root, &["diff", "HEAD", "--", &rel]).unwrap_or((0, String::new(), String::new()));
    if raw.trim().is_empty() {
        // Untracked file: synthesize an all-additions preview.
        let full = root.join(&rel);
        if full.is_file() {
            let content = fs::read_to_string(&full).unwrap_or_default();
            let mut synth = format!("--- /dev/null\n+++ b/{rel}\n@@ -0,0 +1,{} @@\n", content.lines().count());
            for l in content.lines().take(600) {
                synth.push('+');
                synth.push_str(l);
                synth.push('\n');
            }
            raw = synth;
        }
    }
    let (lines, additions, deletions) = parse_unified_diff(&raw);
    Ok(GitFileDiff { path: rel, raw, lines, additions, deletions })
}

#[tauri::command]
pub fn git_revert_file(state: State<'_, AppState>, relative_path: String) -> Result<String, String> {
    let root = active_ws(&state)?;
    let rel = relative_path.trim().replace('\\', "/");
    let (code, _, err) = git_cmd(&root, &["checkout", "HEAD", "--", &rel])?;
    if code == 0 {
        return Ok(format!("Reverted {rel} to HEAD."));
    }
    // Check if untracked
    let (st_code, st_out, _) = git_cmd(&root, &["status", "--porcelain=v1", "--", &rel])?;
    if st_code == 0 && st_out.trim_start().starts_with("??") {
        let full = root.join(&rel);
        if full.is_file() {
            fs::remove_file(&full).map_err(|e| format!("Could not remove untracked file: {e}"))?;
            return Ok(format!("Removed untracked file {rel}."));
        }
    }
    Err(format!("Could not revert {rel}: {}", err.trim()))
}

fn checkpoints_dir(state: &AppState) -> PathBuf {
    let dir = state.dir.join("checkpoints");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn checkpoints_manifest_path(state: &AppState) -> PathBuf {
    checkpoints_dir(state).join("manifest.json")
}

fn load_checkpoints(state: &AppState) -> Vec<CheckpointRecord> {
    let p = checkpoints_manifest_path(state);
    fs::read(&p)
        .ok()
        .and_then(|b| serde_json::from_slice::<Vec<CheckpointRecord>>(&b).ok())
        .unwrap_or_default()
}

fn save_checkpoints(state: &AppState, items: &[CheckpointRecord]) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(items).map_err(|e| e.to_string())?;
    write_atomic(&checkpoints_manifest_path(state), &bytes).map_err(|e| e.to_string())
}

pub fn create_snapshot_internal(state: &AppState, label: &str) -> Result<CheckpointRecord, String> {
    let root = active_ws(state)?;
    let id = new_id();
    let snap_dir = checkpoints_dir(state).join(&id);
    fs::create_dir_all(&snap_dir).map_err(|e| format!("Could not create checkpoint folder: {e}"))?;

    let mut count = 0usize;
    let mut total_bytes = 0u64;
    const MAX_SNAP_BYTES: u64 = 20 * 1024 * 1024;
    const MAX_FILE_BYTES: u64 = 1024 * 1024;

    for entry in WalkDir::new(&root)
        .max_depth(8)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                let n = e.file_name().to_string_lossy();
                return !crate::util::is_ignored_dir(&n) && n != ".git";
            }
            true
        })
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let len = entry.metadata().map(|m| m.len()).unwrap_or(0);
        if len > MAX_FILE_BYTES || total_bytes + len > MAX_SNAP_BYTES {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(&root) else { continue };
        let dst = snap_dir.join(rel);
        if let Some(parent) = dst.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::copy(entry.path(), &dst).is_ok() {
            count += 1;
            total_bytes += len;
        }
        if count >= 400 {
            break;
        }
    }

    let rec = CheckpointRecord {
        id: id.clone(),
        label: if label.trim().is_empty() { "Workspace checkpoint".into() } else { label.trim().into() },
        created_at: now_iso(),
        workspace_path: display_path(&root),
        file_count: count,
        kind: "snapshot".into(),
    };
    let mut items = load_checkpoints(state);
    items.insert(0, rec.clone());
    // Keep the most recent 15 checkpoints on disk to avoid unbounded disk growth.
    while items.len() > 15 {
        if let Some(old) = items.pop() {
            let _ = fs::remove_dir_all(checkpoints_dir(state).join(&old.id));
        }
    }
    save_checkpoints(state, &items)?;
    Ok(rec)
}

#[tauri::command]
pub fn checkpoint_create(state: State<'_, AppState>, label: Option<String>) -> Result<CheckpointRecord, String> {
    create_snapshot_internal(&state, label.as_deref().unwrap_or("Manual checkpoint"))
}

#[tauri::command]
pub fn checkpoint_list(state: State<'_, AppState>) -> Result<Vec<CheckpointRecord>, String> {
    let ws = state.load_settings().active_workspace;
    let items = load_checkpoints(&state);
    Ok(match ws {
        Some(ref w) => items.into_iter().filter(|c| c.workspace_path.eq_ignore_ascii_case(w)).collect(),
        None => items,
    })
}

#[tauri::command]
pub fn checkpoint_restore(state: State<'_, AppState>, id: String) -> Result<String, String> {
    let items = load_checkpoints(&state);
    let rec = items.iter().find(|c| c.id == id).ok_or_else(|| "Checkpoint not found.".to_string())?;
    let snap_dir = checkpoints_dir(&state).join(&rec.id);
    if !snap_dir.is_dir() {
        return Err("Checkpoint files are missing on disk.".into());
    }
    let root = PathBuf::from(&rec.workspace_path);
    if !root.is_dir() {
        return Err("Target workspace folder no longer exists.".into());
    }
    let mut restored = 0usize;
    for entry in WalkDir::new(&snap_dir).into_iter().flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(&snap_dir) else { continue };
        let dst = root.join(rel);
        if let Some(parent) = dst.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::copy(entry.path(), &dst).is_ok() {
            restored += 1;
        }
    }
    Ok(format!("Restored {} file(s) from checkpoint \"{}\".", restored, rec.label))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_unified_diff_hunks() {
        let raw = "--- a/foo.rs\n+++ b/foo.rs\n@@ -1,3 +1,3 @@\n fn a() {}\n-let x = 1;\n+let x = 2;\n fn b() {}\n";
        let (lines, add, del) = parse_unified_diff(raw);
        assert_eq!(add, 1);
        assert_eq!(del, 1);
        assert!(lines.iter().any(|l| l.kind == "add" && l.text == "let x = 2;"));
        assert!(lines.iter().any(|l| l.kind == "del" && l.text == "let x = 1;"));
    }
}
