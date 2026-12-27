//! ai.ionity folder system + top-level `roadmap.ionity`.
//!
//! Branding: the Ionity folder memory system is **ai.ionity** - `.ionity.ai` is the append-only,
//! hash-chained folder memory note, and `roadmap.ionity` is the visible **top-level** roadmap that
//! lives in the workspace root (never nested inside `.Ionity Fusion/AEDi`). It is also pushed to
//! the server-side ai.ionity Roadmap memory on `https://ai.ionity.co.za` (KV + MCP) so AEDi and any
//! other AI system can remember and recall it.

use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, write_atomic};
use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::State;

pub const ROADMAP_FILE: &str = "roadmap.ionity";
pub const ROADMAP_SCHEMA: &str = "ionity.roadmap/1";
pub const FOLDER_BRAND: &str = "ai.ionity";
pub const DEFAULT_API_BASE: &str = "https://ai.ionity.co.za";
const MAX_ITEMS: usize = 500;

fn api_base() -> String {
    std::env::var("IONITY_ROADMAP_API").ok().map(|s| s.trim().trim_end_matches('/').to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| DEFAULT_API_BASE.to_string())
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct RoadmapItem {
    pub id: String,
    pub title: String,
    /// planned | in_progress | done | blocked | parked
    pub status: String,
    /// now | next | later | done
    pub phase: String,
    pub notes: String,
    pub tags: Vec<String>,
    /// system | manual | chat | mcp | fusion-desktop
    pub source: String,
    pub created_at: String,
    pub updated_at: String,
}

impl Default for RoadmapItem {
    fn default() -> Self {
        Self { id: new_id(), title: String::new(), status: "planned".into(), phase: "next".into(), notes: String::new(), tags: Vec::new(), source: "manual".into(), created_at: now_iso(), updated_at: now_iso() }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(default)]
pub struct RoadmapDoc {
    pub schema: String,
    pub brand: String,
    /// Capability key for server-side recall (random, generated once per roadmap file).
    pub workspace_key: String,
    /// Workspace display name only (never the full local path - privacy for server pushes).
    pub workspace: String,
    pub name: String,
    pub updated_at: String,
    pub server_synced_at: Option<String>,
    pub items: Vec<RoadmapItem>,
}

impl Default for RoadmapDoc {
    fn default() -> Self {
        Self { schema: ROADMAP_SCHEMA.into(), brand: FOLDER_BRAND.into(), workspace_key: String::new(), workspace: String::new(), name: "ai.ionity Roadmap".into(), updated_at: now_iso(), server_synced_at: None, items: Vec::new() }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct RoadmapView {
    pub path: String,
    pub exists: bool,
    pub brand: &'static str,
    pub file: &'static str,
    pub folder_system: &'static str,
    pub doc: RoadmapDoc,
}

#[derive(Serialize, Clone, Debug)]
pub struct RoadmapPushResult {
    pub ok: bool,
    pub item_count: usize,
    pub recall_url: String,
    pub mcp_url: String,
    pub server_updated_at: String,
    pub local_path: String,
}

fn normalize_status(value: Option<&str>, fallback: &str) -> String {
    match value.map(|s| s.trim().to_lowercase()).as_deref() {
        Some("in_progress") | Some("in-progress") | Some("doing") | Some("active") => "in_progress".into(),
        Some("done") | Some("complete") | Some("completed") => "done".into(),
        Some("blocked") => "blocked".into(),
        Some("parked") | Some("later") | Some("backlog") => "parked".into(),
        Some("planned") | Some("todo") | Some("open") => "planned".into(),
        _ => fallback.into(),
    }
}

fn normalize_phase(value: Option<&str>, status: &str, fallback: &str) -> String {
    let phase = match value.map(|s| s.trim().to_lowercase()).as_deref() {
        Some("now") | Some("current") | Some("today") => "now",
        Some("next") | Some("soon") => "next",
        Some("later") | Some("backlog") => "later",
        Some("done") | Some("shipped") => "done",
        _ => return if status == "done" { "done".into() } else { fallback.into() },
    };
    phase.into()
}

fn slug_title(title: &str) -> String {
    let mut out = String::new();
    for ch in title.to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() { out.push(ch); } else if ch.is_whitespace() || ch == '-' || ch == '_' { if !out.ends_with('-') && !out.is_empty() { out.push('-'); } }
        if out.len() >= 42 { break; }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() { format!("item-{}", &new_id()[..8]) } else { trimmed }
}

/// Stable id from title so pushes/merges update the same item instead of duplicating it.
pub fn stable_item_id(title: &str) -> String {
    let mut h: u32 = 5381;
    for b in title.trim().to_lowercase().bytes() { h = h.wrapping_mul(33) ^ (b as u32); }
    format!("rm-{h:08x}")
}

pub fn roadmap_path(workspace: &Path) -> PathBuf {
    workspace.join(ROADMAP_FILE)
}

fn workspace_name(workspace: &Path) -> String {
    workspace.file_name().and_then(|n| n.to_str()).map(|s| s.to_string()).filter(|s| !s.trim().is_empty()).unwrap_or_else(|| "Workspace".into())
}

fn new_workspace_key() -> String {
    let raw = new_id().replace('-', "");
    format!("ws_{}", &raw[..raw.len().min(28)])
}

fn read_doc(path: &Path) -> Result<Option<RoadmapDoc>> {
    if !path.is_file() { return Ok(None); }
    let text = fs::read_to_string(path).with_context(|| format!("Could not read {}", path.display()))?;
    let doc: RoadmapDoc = serde_json::from_str(&text).with_context(|| format!("{} is not valid JSON roadmap data. Fix or remove the file; it was not overwritten.", path.display()))?;
    Ok(Some(doc))
}

fn save_doc(path: &Path, doc: &mut RoadmapDoc) -> Result<()> {
    doc.schema = ROADMAP_SCHEMA.into();
    doc.brand = FOLDER_BRAND.into();
    doc.updated_at = now_iso();
    if doc.items.len() > MAX_ITEMS { doc.items.truncate(MAX_ITEMS); }
    let bytes = serde_json::to_vec_pretty(doc)?;
    write_atomic(path, &bytes).with_context(|| format!("Could not write {}", path.display()))?;
    Ok(())
}

/// Ensure the visible top-level `<workspace>/roadmap.ionity` exists. Creates a starter roadmap on
/// first use; never overwrites an existing file (invalid JSON is reported, not replaced).
pub fn ensure_roadmap(workspace: &Path) -> Result<RoadmapDoc> {
    let path = roadmap_path(workspace);
    if let Some(doc) = read_doc(&path)? { return Ok(doc); }
    let name = workspace_name(workspace);
    let now = now_iso();
    let mut doc = RoadmapDoc {
        workspace_key: new_workspace_key(),
        workspace: name.clone(),
        name: format!("{} - ai.ionity Roadmap", name),
        updated_at: now.clone(),
        items: vec![
            RoadmapItem {
                id: stable_item_id("maintain top-level roadmap.ionity"),
                title: "Maintain the top-level roadmap.ionity + ai.ionity folder memory".into(),
                status: "in_progress".into(),
                phase: "now".into(),
                notes: "This file lives at the workspace root (never nested in .Ionity Fusion/AEDi). Edit it directly, ask AEDi, or push via the ai.ionity Roadmap MCP.".into(),
                tags: vec!["ai.ionity".into(), "roadmap".into(), "folder-system".into()],
                source: "system".into(),
                created_at: now.clone(),
                updated_at: now.clone(),
            },
            RoadmapItem {
                id: stable_item_id("push roadmap.ionity to ai.ionity server"),
                title: "Push roadmap.ionity to the ai.ionity server for AI recall".into(),
                status: "planned".into(),
                phase: "next".into(),
                notes: "Run `fusion roadmap push` or call the roadmap_push MCP tool (https://ai.ionity.co.za/api/roadmap/mcp) with this file's workspace_key. Any AI system can then recall it with roadmap_recall.".into(),
                tags: vec!["ai.ionity".into(), "mcp".into(), "server-memory".into()],
                source: "system".into(),
                created_at: now.clone(),
                updated_at: now,
            },
        ],
        ..Default::default()
    };
    save_doc(&path, &mut doc)?;
    Ok(doc)
}

pub fn view(workspace: &Path, doc: RoadmapDoc, exists: bool) -> RoadmapView {
    RoadmapView {
        path: display_path(&roadmap_path(workspace)),
        exists,
        brand: FOLDER_BRAND,
        file: ROADMAP_FILE,
        folder_system: "ai.ionity folder system (top-level roadmap.ionity + append-only .ionity.ai memory)",
        doc,
    }
}

/// Called from AppState::bootstrap: best-effort creation in the active workspace.
pub fn ensure_active(state: &AppState) -> Result<Option<PathBuf>> {
    let Some(ws) = state.active_workspace() else { return Ok(None); };
    ensure_roadmap(&ws)?;
    Ok(Some(roadmap_path(&ws)))
}

fn active_workspace_or_error(state: &AppState) -> Result<PathBuf, String> {
    state.active_workspace().ok_or_else(|| "Open a folder first so Fusion can create its top-level roadmap.ionity.".to_string())
}

fn log_roadmap_note(state: &AppState, workspace: &Path, title: &str, summary: &str, details: &str, tags: Vec<String>) {
    let actor = state.actor();
    let _ = crate::notes::append_entry(workspace, workspace, &actor, crate::notes::NoteInput::new("roadmap", title, summary, details).with_tags(tags));
}

fn merge_items(local: &mut Vec<RoadmapItem>, remote: &[RoadmapItem]) {
    let mut index: HashMap<String, usize> = local.iter().enumerate().map(|(i, item)| (item.id.clone(), i)).collect();
    for item in remote {
        let mut incoming = item.clone();
        if incoming.id.trim().is_empty() { incoming.id = stable_item_id(&incoming.title); }
        if let Some(&i) = index.get(&incoming.id) {
            if incoming.updated_at >= local[i].updated_at || local[i].updated_at.is_empty() {
                let created = if local[i].created_at.is_empty() { incoming.created_at.clone() } else { local[i].created_at.clone() };
                local[i] = incoming;
                local[i].created_at = created;
            }
        } else {
            index.insert(incoming.id.clone(), local.len());
            local.push(incoming);
        }
    }
    if local.len() > MAX_ITEMS { local.truncate(MAX_ITEMS); }
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn roadmap_get(state: State<'_, AppState>) -> Result<RoadmapView, String> {
    let ws = active_workspace_or_error(&state)?;
    let existed = roadmap_path(&ws).is_file();
    let doc = ensure_roadmap(&ws).map_err(|e| format!("{e:#}"))?;
    Ok(view(&ws, doc, existed))
}

#[tauri::command]
pub fn roadmap_add_item(state: State<'_, AppState>, title: String, phase: Option<String>, status: Option<String>, notes: Option<String>, tags: Option<Vec<String>>) -> Result<RoadmapView, String> {
    let title = title.trim().to_string();
    if title.is_empty() { return Err("A roadmap item title is required.".into()); }
    let ws = active_workspace_or_error(&state)?;
    let path = roadmap_path(&ws);
    let mut doc = ensure_roadmap(&ws).map_err(|e| format!("{e:#}"))?;
    let now = now_iso();
    let status_v = normalize_status(status.as_deref(), "planned");
    let phase_v = normalize_phase(phase.as_deref(), &status_v, "next");
    let id = stable_item_id(&title);
    if let Some(existing) = doc.items.iter_mut().find(|i| i.id == id) {
        existing.title = title.clone();
        existing.status = status_v;
        existing.phase = phase_v;
        if let Some(n) = notes.filter(|n| !n.trim().is_empty()) { existing.notes = n.trim().to_string(); }
        if let Some(t) = tags { existing.tags = t; }
        existing.updated_at = now;
    } else {
        doc.items.push(RoadmapItem {
            id,
            title: title.clone(),
            status: status_v,
            phase: phase_v,
            notes: notes.unwrap_or_default().trim().to_string(),
            tags: tags.unwrap_or_default(),
            source: "manual".into(),
            created_at: now.clone(),
            updated_at: now,
        });
    }
    save_doc(&path, &mut doc).map_err(|e| format!("{e:#}"))?;
    log_roadmap_note(&state, &ws, "Roadmap updated (top-level roadmap.ionity)", &crate::util::truncate_chars(&title, 180), &format!("File: {}\nWorkspace key: {}\nPush to server memory with `fusion roadmap push` or the roadmap_push MCP tool.", display_path(&path), doc.workspace_key), vec!["roadmap".into(), "ai.ionity".into()]);
    Ok(view(&ws, doc, true))
}

#[tauri::command]
pub fn roadmap_update_item(state: State<'_, AppState>, id: String, title: Option<String>, phase: Option<String>, status: Option<String>, notes: Option<String>) -> Result<RoadmapView, String> {
    let ws = active_workspace_or_error(&state)?;
    let path = roadmap_path(&ws);
    let mut doc = ensure_roadmap(&ws).map_err(|e| format!("{e:#}"))?;
    let Some(item) = doc.items.iter_mut().find(|i| i.id == id) else { return Err("Roadmap item not found.".into()); };
    if let Some(t) = title.filter(|t| !t.trim().is_empty()) { item.title = t.trim().to_string(); }
    if let Some(s) = status { item.status = normalize_status(Some(&s), &item.status); }
    if let Some(p) = phase { item.phase = normalize_phase(Some(&p), &item.status, &item.phase); }
    if let Some(n) = notes { item.notes = n.trim().to_string(); }
    item.updated_at = now_iso();
    save_doc(&path, &mut doc).map_err(|e| format!("{e:#}"))?;
    Ok(view(&ws, doc, true))
}

/// Push the top-level roadmap.ionity to the server-side ai.ionity Roadmap memory (KV + MCP).
#[tauri::command]
pub fn roadmap_push(state: State<'_, AppState>) -> Result<RoadmapPushResult, String> {
    let ws = active_workspace_or_error(&state)?;
    let path = roadmap_path(&ws);
    let mut doc = ensure_roadmap(&ws).map_err(|e| format!("{e:#}"))?;
    let keys_ok = doc.workspace_key.len() >= 8 && doc.workspace_key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !keys_ok {
        doc.workspace_key = new_workspace_key();
        save_doc(&path, &mut doc).map_err(|e| format!("{e:#}"))?;
    }
    let base = api_base();
    let payload = json!({
        "key": doc.workspace_key,
        "name": doc.name,
        "workspace": doc.workspace,
        "source": "ionity-fusion-desktop",
        "updated_at": doc.updated_at,
        "items": doc.items,
    });
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(6)).timeout(Duration::from_secs(25)).build();
    let resp = agent.post(&format!("{base}/api/roadmap/push")).send_json(payload).map_err(|e| match e {
        ureq::Error::Status(code, r) => {
            let detail = r.into_string().unwrap_or_default();
            format!("ai.ionity Roadmap push failed (HTTP {code}): {}", crate::util::truncate_chars(detail.trim(), 300))
        }
        other => format!("Could not reach the ai.ionity Roadmap server at {base}: {other}"),
    })?;
    let value: Value = resp.into_json().context("ai.ionity Roadmap server returned invalid JSON").map_err(|e| format!("{e:#}"))?;
    if !value.get("ok").and_then(|v| v.as_bool()).unwrap_or(false) {
        return Err(value.get("error").and_then(|v| v.as_str()).unwrap_or("ai.ionity Roadmap push failed.").to_string());
    }
    let now = now_iso();
    let server_updated_at = value.pointer("/roadmap/server_updated_at").and_then(|v| v.as_str()).unwrap_or(&now).to_string();
    let recall_url = value.get("recall_url").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| format!("{base}/api/roadmap/recall?key={}", doc.workspace_key));
    let mcp_url = value.get("mcp_url").and_then(|v| v.as_str()).map(String::from).unwrap_or_else(|| format!("{base}/api/roadmap/mcp"));
    doc.server_synced_at = Some(server_updated_at.clone());
    save_doc(&path, &mut doc).map_err(|e| format!("{e:#}"))?;
    let count = value.get("item_count").and_then(|v| v.as_u64()).unwrap_or(doc.items.len() as u64) as usize;
    let actor = state.actor();
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "roadmap", "ai.ionity Roadmap pushed to server", &format!("{count} items stored server-side for AI recall (key {}).", doc.workspace_key), Some(&display_path(&ws)), Some(actor.clone()));
        Ok(())
    });
    log_roadmap_note(&state, &ws, "ai.ionity Roadmap pushed to server", &format!("{count} item(s) remembered server-side for recall."), &format!("Top-level file: {}\nWorkspace key: {}\nRecall: {recall_url}\nMCP: {mcp_url}\nAny AI system can call roadmap_recall with the workspace key.", display_path(&path), doc.workspace_key), vec!["roadmap".into(), "mcp".into(), "server-memory".into()]);
    Ok(RoadmapPushResult { ok: true, item_count: count, recall_url, mcp_url, server_updated_at, local_path: display_path(&path) })
}

/// Pull/recall the server-side roadmap for this workspace key and merge it into the local top-level file.
#[tauri::command]
pub fn roadmap_pull(state: State<'_, AppState>, key: Option<String>) -> Result<RoadmapView, String> {
    let ws = active_workspace_or_error(&state)?;
    let path = roadmap_path(&ws);
    let mut doc = ensure_roadmap(&ws).map_err(|e| format!("{e:#}"))?;
    let use_key = key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).unwrap_or_else(|| doc.workspace_key.clone());
    if use_key.len() < 8 { return Err("This roadmap.ionity has no valid workspace_key yet. Push once to generate one.".into()); }
    let url = format!("{}/api/roadmap/recall?key={}", api_base(), use_key);
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(6)).timeout(Duration::from_secs(20)).build();
    let value: Value = agent.get(&url).call().map_err(|e| match e {
        ureq::Error::Status(404, _) => "No server-side roadmap stored for this workspace key yet. Push it first.".to_string(),
        ureq::Error::Status(code, r) => format!("ai.ionity Roadmap recall failed (HTTP {code}): {}", crate::util::truncate_chars(r.into_string().unwrap_or_default().trim(), 240)),
        other => format!("Could not reach the ai.ionity Roadmap server: {other}"),
    })?.into_json().map_err(|e| format!("ai.ionity Roadmap server returned invalid JSON: {e}"))?;
    let remote_items: Vec<RoadmapItem> = value.pointer("/roadmap/items").cloned().map(serde_json::from_value).transpose().map_err(|e| format!("Invalid remote roadmap items: {e}"))?.unwrap_or_default();
    merge_items(&mut doc.items, &remote_items);
    doc.server_synced_at = value.pointer("/roadmap/server_updated_at").and_then(|v| v.as_str()).map(String::from);
    save_doc(&path, &mut doc).map_err(|e| format!("{e:#}"))?;
    log_roadmap_note(&state, &ws, "ai.ionity Roadmap recalled from server", &format!("{} remote item(s) merged into the top-level roadmap.ionity.", remote_items.len()), &format!("Top-level file: {}\nRecall URL: {url}", display_path(&path)), vec!["roadmap".into(), "mcp".into(), "recall".into()]);
    Ok(view(&ws, doc, true))
}

/// Expose the top-level roadmap as a compact prompt block for Main AI / AEDi / Agent and CLI.
pub fn roadmap_prompt_block(state: &AppState) -> Option<String> {
    let ws = state.active_workspace()?;
    let doc = ensure_roadmap(&ws).ok()?;
    let mut lines = String::new();
    for item in doc.items.iter().filter(|i| i.status != "done" && i.status != "parked").take(12) {
        lines.push_str(&format!("- [{} / {}] {} ({})\n", item.phase, item.status, crate::util::truncate_chars(&item.title, 140), item.id));
    }
    if lines.is_empty() { lines.push_str("- (no open items)\n"); }
    Some(format!("AI.IONITY TOP-LEVEL ROADMAP ({}; workspace_key: {}; server recall via https://ai.ionity.co.za/api/roadmap/mcp -> roadmap_recall):\n{}", display_path(&roadmap_path(&ws)), doc.workspace_key, lines))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_workspace(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ionity-roadmap-{tag}-{}", new_id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn creates_top_level_roadmap_and_stable_ids() {
        let ws = temp_workspace("create");
        let doc = ensure_roadmap(&ws).unwrap();
        let path = roadmap_path(&ws);
        assert!(path.is_file(), "roadmap.ionity must live at the workspace root");
        assert_eq!(doc.schema, ROADMAP_SCHEMA);
        assert_eq!(doc.brand, FOLDER_BRAND);
        assert!(doc.workspace_key.starts_with("ws_") && doc.workspace_key.len() >= 12);
        assert!(doc.items.len() >= 2);
        // Never nested inside the AI side.
        assert!(!ws.join(".Ionity Fusion").exists());
        // Existing file is reused, not reset.
        let again = ensure_roadmap(&ws).unwrap();
        assert_eq!(again.workspace_key, doc.workspace_key);
        assert_eq!(stable_item_id("Ship Roadmap"), stable_item_id("  ship roadmap "));
        assert_ne!(stable_item_id("A"), stable_item_id("B"));
        let _ = fs::remove_dir_all(&ws);
    }

    #[test]
    fn merge_updates_newer_and_adds_new_items() {
        let mut local = vec![RoadmapItem { id: "a".into(), title: "Old".into(), updated_at: "2026-01-01T00:00:00Z".into(), ..Default::default() }];
        let remote = vec![
            RoadmapItem { id: "a".into(), title: "New".into(), updated_at: "2026-02-01T00:00:00Z".into(), ..Default::default() },
            RoadmapItem { id: "b".into(), title: "Added".into(), updated_at: "2026-02-01T00:00:00Z".into(), ..Default::default() },
        ];
        merge_items(&mut local, &remote);
        assert_eq!(local.len(), 2);
        assert_eq!(local.iter().find(|i| i.id == "a").unwrap().title, "New");
        // Older remote does not overwrite newer local.
        merge_items(&mut local, &[RoadmapItem { id: "a".into(), title: "Stale".into(), updated_at: "2025-01-01T00:00:00Z".into(), ..Default::default() }]);
        assert_eq!(local.iter().find(|i| i.id == "a").unwrap().title, "New");
    }

    #[test]
    fn status_and_phase_normalisation() {
        assert_eq!(normalize_status(Some("in-progress"), "planned"), "in_progress");
        assert_eq!(normalize_status(Some("bogus"), "planned"), "planned");
        assert_eq!(normalize_phase(Some("now"), "planned", "next"), "now");
        assert_eq!(normalize_phase(None, "done", "next"), "done");
        assert_eq!(normalize_phase(Some("later"), "planned", "next"), "later");
    }
}
