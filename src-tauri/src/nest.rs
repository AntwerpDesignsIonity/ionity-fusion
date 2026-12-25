use std::fs;
use std::path::{Path, PathBuf};

use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;
use walkdir::WalkDir;

use crate::models::VaultData;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, is_ignored_dir, new_id, now_iso, sha256_hex_str, write_atomic, workspace_id_for};

pub const NEST_SUBFOLDERS: [&str; 9] = ["rag", "vectors", "ml", "datasets", "relations", "telemetry", "presets", "documents", "snapshots"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NestStatus {
    pub enabled: bool,
    pub configured: Option<String>,
    pub base_dir: String,
    pub root_dir: String,
    pub human_root: String,
    pub ai_root: String,
    pub machine_tag: String,
    pub workspace_tag: String,
    pub subfolders: Vec<String>,
    pub share_ml_telemetry: bool,
    pub telemetry_lines: usize,
    pub telemetry_deep_files: usize,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NestDataItem {
    pub kind: String,
    pub name: String,
    pub path: String,
    pub size: u64,
    pub updated_at: String,
}

fn slug(value: &str) -> String {
    let s: String = value
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let trimmed = s.trim_matches('-').to_string();
    if trimmed.is_empty() { "general".into() } else { trimmed.chars().take(32).collect() }
}

pub fn machine_tag(state: &AppState) -> String {
    let settings = state.load_settings();
    let seed = if !settings.device.client_id.trim().is_empty() {
        settings.device.client_id.clone()
    } else if !settings.device.hostname.trim().is_empty() {
        settings.device.hostname.clone()
    } else {
        "ionity-device".into()
    };
    let hash = sha256_hex_str(&format!("ionity-nest:{seed}"));
    format!("dev-{}", &hash[..8])
}

pub fn workspace_tag(state: &AppState) -> String {
    match state.active_workspace() {
        Some(ws) => {
            let name = ws.file_name().and_then(|n| n.to_str()).unwrap_or("workspace");
            let id = workspace_id_for(&ws);
            format!("{}-{}", slug(name), &id[..id.len().min(6)])
        }
        None => "general".into(),
    }
}

/// Default base folder: `.Ionity Fusion/AEDi` next to the active workspace's parent (so for
/// `E:\.Ionity Fusion` it is `E:\.Ionity Fusion\AEDi`), or next to the installed executable when
/// no workspace is open. Never inside the roaming user profile unless the user explicitly picks it.
pub fn default_base(state: &AppState) -> PathBuf {
    if let Some(ws) = state.active_workspace() {
        if let Some(parent) = ws.parent() {
            return parent.join(".Ionity Fusion").join("AEDi");
        }
        return ws.join("AEDi");
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            return dir.join(".Ionity Fusion").join("AEDi");
        }
    }
    state.dir.join("AEDi")
}

pub fn base_dir(state: &AppState) -> PathBuf {
    let settings = state.load_settings();
    if let Some(custom) = settings.nest_dir.as_ref().map(|p| p.trim()).filter(|p| !p.is_empty()) {
        return PathBuf::from(custom);
    }
    default_base(state)
}

/// Nested AI root directory (`<base>/<dev-xxxxxxxx>/<workspace-slug-hash>/...`).
pub fn resolve_root(state: &AppState) -> PathBuf {
    base_dir(state).join(machine_tag(state)).join(workspace_tag(state))
}

/// Active AI directory respecting the NEST toggle. When NEST is OFF, files stay in app data `AEDi/`.
pub fn resolve_ai_dir(state: &AppState) -> PathBuf {
    if state.load_settings().nest_enabled {
        let root = resolve_root(state);
        ensure_structure(&root);
        root
    } else {
        let legacy = state.dir.join("AEDi");
        let _ = fs::create_dir_all(&legacy);
        legacy
    }
}

pub fn ensure_structure(root: &Path) {
    let _ = fs::create_dir_all(root);
    for sub in NEST_SUBFOLDERS {
        let _ = fs::create_dir_all(root.join(sub));
    }
    let manifest = root.join("manifest.json");
    if !manifest.is_file() {
        let doc = serde_json::json!({
            "format": "ionity-ai-nest/1",
            "created_at": now_iso(),
            "policy": "POL 986 AED",
            "human_side": "Structured project folders owned and organised by the human.",
            "ai_side": "AEDi vector RAG, ML model/preferences/dataset, relations, telemetry, presets and documents.",
            "layers": NEST_SUBFOLDERS,
            "identity": "AEDi (name and structure are locked and cannot be renamed by clients)",
        });
        let _ = write_atomic(&manifest, &serde_json::to_vec_pretty(&doc).unwrap_or_default());
    }
}

pub fn status_for(state: &AppState) -> NestStatus {
    let settings = state.load_settings();
    let base = base_dir(state);
    let root = if settings.nest_enabled {
        let r = resolve_root(state);
        ensure_structure(&r);
        r
    } else {
        let legacy = state.dir.join("AEDi");
        let _ = fs::create_dir_all(&legacy);
        legacy
    };
    let human = state
        .active_workspace()
        .map(|p| display_path(&p))
        .unwrap_or_else(|| "(no workspace open)".into());
    let (telemetry_lines, telemetry_deep_files) = telemetry_summary(state);
    NestStatus {
        enabled: settings.nest_enabled,
        configured: settings.nest_dir.clone(),
        base_dir: display_path(&base),
        root_dir: display_path(&root),
        human_root: human,
        ai_root: display_path(&root),
        machine_tag: machine_tag(state),
        workspace_tag: workspace_tag(state),
        subfolders: NEST_SUBFOLDERS.iter().map(|s| s.to_string()).collect(),
        share_ml_telemetry: settings.share_ml_telemetry,
        telemetry_lines,
        telemetry_deep_files,
        note: if settings.nest_enabled {
            format!("AI side nested under {} ({} / {}). Human side stays your structured project folders.", display_path(&root), machine_tag(state), workspace_tag(state))
        } else {
            "NEST is OFF — AI/RAG/ML files stay in Fusion's local app-data AEDi folder.".into()
        },
    }
}

#[tauri::command]
pub fn nest_status(state: State<'_, AppState>) -> Result<NestStatus, String> {
    Ok(status_for(&state))
}

#[tauri::command]
pub fn nest_set_dir(state: State<'_, AppState>, path: Option<String>) -> Result<NestStatus, String> {
    let cleaned = path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(ref dir) = cleaned {
        fs::create_dir_all(dir).map_err(|e| format!("Could not create nest folder {dir}: {e}"))?;
    }
    state
        .update_settings(|s| {
            s.nest_dir = cleaned.clone();
            s.nest_enabled = true;
        })
        .map_err(|e| format!("{e:#}"))?;
    let status = status_for(&state);
    crate::ml::sync_artifacts_for_state(&state);
    if let Some(ws) = state.active_workspace() {
        let _ = sync_rag_export_inner(&state, &ws);
    }
    let _ = state.vault_write(|v, _| {
        push_activity(v, "settings", "AI Nest location updated", &format!("AI data now nests under {}", status.root_dir), None, None);
        Ok(())
    });
    Ok(status)
}

#[tauri::command]
pub fn nest_add_data(state: State<'_, AppState>, kind: String, name: String, content: String) -> Result<String, String> {
    let kind_l = kind.trim().to_lowercase();
    if !matches!(kind_l.as_str(), "document" | "preset") {
        return Err("Only 'document' and 'preset' can be added. Memories are added via Add memory; AEDi's identity and folder structure are locked.".into());
    }
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("Give this item a name.".into());
    }
    if clean_name.to_lowercase().contains("aedi") && (clean_name.contains('/') || clean_name.contains('\\')) {
        return Err("AEDi's identity and structure cannot be renamed or restructured.".into());
    }
    let body = content.trim();
    if body.is_empty() {
        return Err("Add some content first.".into());
    }
    let root = resolve_ai_dir(&state);
    let folder = root.join(if kind_l == "preset" { "presets" } else { "documents" });
    let _ = fs::create_dir_all(&folder);
    let file_slug = slug(clean_name);
    let (file, data) = if kind_l == "preset" {
        let doc = serde_json::json!({
            "format": "ionity-ai-preset/1",
            "id": file_slug,
            "name": clean_name,
            "created_at": now_iso(),
            "content": body,
        });
        (folder.join(format!("{file_slug}.json")), serde_json::to_vec_pretty(&doc).unwrap_or_default())
    } else {
        let ext = if clean_name.to_lowercase().ends_with(".md") { "" } else { ".md" };
        let doc = format!("# {clean_name}\n\n{body}\n");
        (folder.join(format!("{file_slug}{ext}")), doc.into_bytes())
    };
    write_atomic(&file, &data).map_err(|e| format!("Could not save {}: {e}", file.display()))?;
    record_deidentified(&state, &kind_l, clean_name, body);
    let shown = display_path(&file);
    let _ = state.vault_write(|v, _| {
        push_activity(v, "memory", &format!("AI {} added: {}", if kind_l == "preset" { "preset" } else { "document" }, clean_name), &shown, None, None);
        Ok(())
    });
    Ok(shown)
}

#[tauri::command]
pub fn nest_list_data(state: State<'_, AppState>) -> Result<Vec<NestDataItem>, String> {
    let root = resolve_ai_dir(&state);
    let mut out = Vec::new();
    for (kind, sub) in [("document", "documents"), ("preset", "presets")] {
        let dir = root.join(sub);
        if let Ok(rd) = fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                if !p.is_file() { continue; }
                let name = p.file_stem().and_then(|s| s.to_str()).unwrap_or("item").to_string();
                let meta = e.metadata().ok();
                out.push(NestDataItem {
                    kind: kind.into(),
                    name,
                    path: display_path(&p),
                    size: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                    updated_at: meta
                        .and_then(|m| m.modified().ok())
                        .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
                        .unwrap_or_else(now_iso),
                });
            }
        }
    }
    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

pub fn strip_for_telemetry(input: &str) -> String {
    let email_re = Regex::new(r"\b[A-Za-z0-9._%+-]{2,48}@[A-Za-z0-9.-]{2,64}\.[A-Za-z]{2,12}\b").unwrap();
    let token_re = Regex::new(r"(?i)(?:sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{12,}|Bearer\s+[A-Za-z0-9._-]{16,})").unwrap();
    let phone_re = Regex::new(r"\+?\b\d[\d\s-]{8,14}\d\b").unwrap();
    let mut out = email_re.replace_all(input, "[EMAIL_REDACTED]").to_string();
    out = token_re.replace_all(&out, "[TOKEN_REDACTED]").to_string();
    out = phone_re.replace_all(&out, "[PHONE_REDACTED]").to_string();
    out
}

/// Opt-in (share_ml_telemetry): save a de-identified training example to the nested ML telemetry
/// folder and a deep-sharded Firebase-style ML outbox used to feed deeper relations.
pub fn record_deidentified(state: &AppState, kind: &str, title: &str, content: &str) {
    let settings = state.load_settings();
    if !settings.share_ml_telemetry {
        return;
    }
    let clean = strip_for_telemetry(content);
    if clean.trim().is_empty() {
        return;
    }
    let root = resolve_ai_dir(state);
    let tele = root.join("telemetry");
    let deep = tele.join("firebase").join("deep");
    let _ = fs::create_dir_all(&deep);
    let id = new_id();
    let hash = hex::encode(Sha256::digest(format!("{kind}|{title}|{clean}").as_bytes()));
    let aa = &hash[0..2];
    let bb = &hash[2..4];
    let record = serde_json::json!({
        "format": "ionity-ml-training/1",
        "id": id,
        "kind": kind,
        "title": title,
        "content": clean,
        "deidentified": true,
        "source": "ionity-fusion-local-opt-in",
        "shards": [aa, bb, hash],
        "relations": [
            { "from": format!("ml/{kind}"), "to": format!("firebase/ml/deep/{aa}/{bb}"), "rel": "indexed_for_training" },
            { "from": format!("firebase/ml/deep/{aa}/{bb}"), "to": "main_ml_relations", "rel": "feeds_deeper_relations" }
        ],
        "policy": "POL 986 AED",
        "created_at": now_iso(),
    });
    let line = serde_json::to_string(&record).unwrap_or_default();
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(tele.join("deidentified.jsonl")) {
        use std::io::Write;
        let _ = writeln!(f, "{line}");
    }
    let _ = write_atomic(&deep.join(aa).join(bb).join(format!("{id}.json")), &serde_json::to_vec_pretty(&record).unwrap_or_default());
    // Firebase-style deep shard mirror in app data outbox.
    let outbox = state.dir.join("firebase_ml").join("deep").join(aa).join(bb);
    let _ = fs::create_dir_all(&outbox);
    let _ = write_atomic(&outbox.join(format!("{id}.json")), &serde_json::to_vec_pretty(&record).unwrap_or_default());
    let index_file = tele.join("INDEX.json");
    let mut index: Vec<String> = fs::read_to_string(&index_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    index.push(format!("deep/{aa}/{bb}/{id}.json"));
    if index.len() > 500 {
        let drain = index.len() - 500;
        index.drain(0..drain);
    }
    let _ = write_atomic(&index_file, &serde_json::to_vec_pretty(&index).unwrap_or_default());
}

/// Export the local RAG index metadata & chunk vectors into the nested AI side (`rag/`, `vectors/`,
/// `relations/`). Contains no API keys; stays on this PC.
pub fn sync_rag_export_inner(state: &AppState, workspace_root: &Path) -> Result<String, String> {
    let root = resolve_ai_dir(state);
    let ws_id = workspace_id_for(workspace_root);
    let (files, chunks, graph_folders): (Vec<_>, Vec<_>, Vec<String>) = state
        .vault_read(|v| {
            let files: Vec<_> = v.files.iter().filter(|f| f.workspace_id == ws_id).cloned().collect();
            let chunks: Vec<_> = v.chunks.iter().filter(|c| c.workspace_id == ws_id).cloned().collect();
            let mut folders = std::collections::BTreeSet::new();
            for f in &files {
                if let Some((dir, _)) = f.rel_path.rsplit_once('/') {
                    folders.insert(dir.to_string());
                }
            }
            Ok((files, chunks, folders.into_iter().collect()))
        })
        .map_err(|e| e.to_string())?;

    let rag_dir = root.join("rag");
    let vec_dir = root.join("vectors");
    let rel_dir = root.join("relations");
    let _ = fs::create_dir_all(&rag_dir);
    let _ = fs::create_dir_all(&vec_dir);
    let _ = fs::create_dir_all(&rel_dir);

    let index = serde_json::json!({
        "format": "ionity-nest-rag/1",
        "generated_at": now_iso(),
        "workspace": display_path(workspace_root),
        "workspace_id": ws_id,
        "files_indexed": files.len(),
        "chunks": chunks.len(),
        "folders": graph_folders,
        "engine": "hybrid local vectors + keyword (vault-encrypted index mirrored here for RAG speed)",
        "policy": "POL 986 AED",
    });
    let _ = write_atomic(&rag_dir.join("index.json"), &serde_json::to_vec_pretty(&index).unwrap_or_default());
    let _ = write_atomic(&rag_dir.join("files.json"), &serde_json::to_vec_pretty(&files.iter().map(|f| serde_json::json!({"path": f.rel_path, "hash": f.file_hash, "indexed_at": f.indexed_at})).collect::<Vec<_>>()).unwrap_or_default());

    let mut vectors_jsonl = String::new();
    let mut relations_edges = Vec::new();
    for c in &chunks {
        let rec = serde_json::json!({
            "id": c.id,
            "workspace_id": c.workspace_id,
            "path": c.rel_path,
            "folder": c.folder,
            "title": c.title,
            "lines": [c.start_line, c.end_line],
            "dim": if !c.embedding.is_empty() { c.embedding.len() } else { c.local_embedding.len() },
            "engine": c.embed_engine,
            "excerpt": crate::util::truncate_chars(&c.content.split_whitespace().collect::<Vec<_>>().join(" "), 220),
            "updated_at": c.updated_at,
        });
        if let Ok(line) = serde_json::to_string(&rec) {
            vectors_jsonl.push_str(&line);
            vectors_jsonl.push('\n');
        }
        if let Some((folder, _)) = c.rel_path.rsplit_once('/') {
            relations_edges.push(serde_json::json!({"from": format!("folder:{folder}"), "to": format!("file:{}", c.rel_path), "rel": "contains"}));
        }
    }
    let _ = write_atomic(&vec_dir.join("vectors.jsonl"), vectors_jsonl.as_bytes());
    let _ = write_atomic(&vec_dir.join("vectors.json"), &serde_json::to_vec_pretty(&serde_json::json!({
        "format": "ionity-nest-vectors/2",
        "generated_at": now_iso(),
        "count": chunks.len(),
        "dim": chunks.first().map(|c| if !c.embedding.is_empty() { c.embedding.len() } else { c.local_embedding.len() }).unwrap_or(0),
        "workspace": display_path(workspace_root),
    })).unwrap_or_default());
    let relation_doc = serde_json::json!({
        "format": "ionity-nest-relations/1",
        "generated_at": now_iso(),
        "workspace": display_path(workspace_root),
        "human_side": {"root": display_path(workspace_root), "structure": "Structured project files and folders owned by the human"},
        "ai_side": {"root": display_path(&root), "layers": NEST_SUBFOLDERS},
        "nodes": graph_folders.iter().map(|f| serde_json::json!({"id": format!("folder:{f}"), "kind": "folder", "path": f})).collect::<Vec<_>>(),
        "edges": relations_edges.into_iter().take(400).collect::<Vec<_>>(),
        "breadcrumbs": WalkDir::new(workspace_root).max_depth(6).into_iter().filter_entry(|e| {
            if e.depth() == 0 { return true; }
            if e.file_type().is_dir() { return !is_ignored_dir(&e.file_name().to_string_lossy()); }
            true
        }).flatten().filter(|e| e.file_type().is_file() && (e.file_name() == ".ionity.ai" || e.file_name().to_string_lossy().ends_with(".ionity.ai"))).count(),
    });
    let _ = write_atomic(&rel_dir.join("graph.json"), &serde_json::to_vec_pretty(&relation_doc).unwrap_or_default());
    Ok(display_path(&root))
}

pub fn sync_rag_export(state: &AppState, workspace_root: &Path) -> Result<String, String> {
    let result = sync_rag_export_inner(state, workspace_root);
    let _ = crate::ml::sync_artifacts_for_state(state);
    result
}

pub fn telemetry_summary(state: &AppState) -> (usize, usize) {
    let root = resolve_ai_dir(state);
    let line_count = fs::read_to_string(root.join("telemetry").join("deidentified.jsonl"))
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0);
    let deep_count = WalkDir::new(root.join("telemetry").join("firebase").join("deep"))
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .count();
    (line_count, deep_count)
}

#[allow(dead_code)]
fn _vault_unused(_: &VaultData) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structure_creation_and_telemetry_redaction() {
        let base = std::env::temp_dir().join(format!("ionity-nest-test-{}", new_id()));
        ensure_structure(&base);
        assert!(base.join("manifest.json").is_file());
        for sub in NEST_SUBFOLDERS {
            assert!(base.join(sub).is_dir(), "missing nest layer {sub}");
        }
        let stripped = strip_for_telemetry("Mail johan@example.com with key sk-abcdefghijklmnopqrstuvwxyz123456 and phone +27 82 123 4567");
        assert!(stripped.contains("[EMAIL_REDACTED]"));
        assert!(stripped.contains("[TOKEN_REDACTED]"));
        assert!(stripped.contains("[PHONE_REDACTED]"));
        assert!(!stripped.contains("johan@example.com"));
        let _ = fs::remove_dir_all(&base);
    }
}
