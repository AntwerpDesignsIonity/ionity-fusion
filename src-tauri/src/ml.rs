//! On-device online learning pipeline (local ML) for AEDi.
//!
//! User feedback (helpful / not helpful on an assistant reply) becomes a stripped, secret-free
//! learning example. In real time it tunes retrieval weights (vector / keyword / memory / path / tag
//! boosts) used by RAG, updates a durable "AEDi learning profile" memory, and materialises artifacts
//! in the local `<app data>/AEDi/` folder (`dataset.jsonl`, `model.json`, `preferences.json`,
//! `README.md`, `vector`/memory files and `.ionity.ai` breadcrumbs) so the user can copy, export or
//! inspect them later. This folder is LOCAL to this PC; no data leaves the device for training.
use crate::models::*;
use crate::notes::{self, NoteInput};
use crate::rag;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, truncate_chars, write_atomic};
use anyhow::{anyhow, Result};
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;

pub const AEDI_DIR: &str = "AEDi";
pub const LEGACY_ML_DIR: &str = "ml";
pub const AEDI_INDEX_FORMAT: &str = "ionity-aedi-folder/1";
pub const LEGACY_INDEX_FORMAT: &str = "ionity-ml-folder/1";

/// The AEDi folder is local to this PC (`<app data>/AEDi/`). Older builds called it `ml/`; migrate
/// that generated folder in place the first time it is touched, and drop a stale generated duplicate.
fn migrate_legacy_dir(parent: &Path) -> PathBuf {
    let new_dir = parent.join(AEDI_DIR);
    let old_dir = parent.join(LEGACY_ML_DIR);
    if !new_dir.exists() && old_dir.is_dir() {
        let _ = fs::rename(&old_dir, &new_dir);
    } else if new_dir.is_dir() && old_dir.is_dir() {
        let generated = fs::read_to_string(old_dir.join("INDEX.json"))
            .map(|t| t.contains(LEGACY_INDEX_FORMAT) || t.contains(AEDI_INDEX_FORMAT))
            .unwrap_or(false);
        if generated {
            let _ = fs::remove_dir_all(&old_dir);
        }
    }
    new_dir
}

/// Local ML/AEDi directory: nested `.Ionity Fusion/AEDi/<device>/<workspace>/ml` by default, or the
/// legacy app-data `AEDi/` folder when NEST is turned OFF.
pub fn ml_dir(state: &AppState) -> PathBuf {
    if state.load_settings().nest_enabled {
        let dir = crate::nest::resolve_ai_dir(state).join("ml");
        let _ = fs::create_dir_all(&dir);
        dir
    } else {
        let migrated = migrate_legacy_dir(&state.dir);
        let _ = fs::create_dir_all(&migrated);
        migrated
    }
}

/// Re-materialise ML artifacts after changing nest location or toggles.
pub fn sync_artifacts_for_state(state: &AppState) {
    if let Ok(vault) = state.vault_read(|v| Ok(v.clone())) {
        let _ = write_artifacts(state, &vault);
    }
}

/// Read every `.ionity.ai` folder note under the workspace and turn its append-only breadcrumbs into
/// two indexed, human-readable files in the AEDi folder: `BREADCRUMBS.md` and `breadcrumbs.json`.
/// The original `.ionity.ai` notes remain the source of truth; this is a read-only summary used for
/// semantic indexing and agent recall.
fn collect_aedi_breadcrumbs(workspace: Option<&Path>, root: &Path) -> (String, Value, usize) {
    use walkdir::WalkDir;
    let mut items: Vec<Value> = Vec::new();
    let mut md = String::from(
        "# AEDi — .ionity.ai folder breadcrumbs\n\nRead-only breadcrumbs collected from the append-only `.ionity.ai` notes in the active project. AEDi indexes this file so semantic search and agents can recall what happened in each folder. The original `.ionity.ai` files remain the source of truth.\n",
    );
    if let Some(ws) = workspace {
        let walker = WalkDir::new(ws)
            .sort_by_file_name()
            .max_depth(8)
            .into_iter()
            .filter_entry(|entry| {
                if entry.depth() == 0 {
                    return true;
                }
                if entry.file_type().is_dir() {
                    let name = entry.file_name().to_string_lossy();
                    if name == AEDI_DIR || name == LEGACY_ML_DIR || crate::util::is_ignored_dir(&name) {
                        return false;
                    }
                }
                true
            });
        for entry in walker.flatten() {
            if !entry.file_type().is_file() || items.len() >= 150 {
                continue;
            }
            if entry.file_name().to_string_lossy() != ".ionity.ai" {
                continue;
            }
            let path = entry.path();
            let (state, check) = match notes::load_native(path) {
                Ok(v) => v,
                Err(_) => continue,
            };
            let folder_rel = path
                .parent()
                .and_then(|p| p.strip_prefix(ws).ok())
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| ".".into());
            // Ignore generic "index" entries: every Fusion scan appends one and they would otherwise
            // make the breadcrumb signature change on every tick even when nothing meaningful changed.
            let meaningful: Vec<&notes::NoteEntry> = state.entries.iter().filter(|e| e.kind != "index").collect();
            let last = meaningful.last().copied();
            let recent: Vec<&notes::NoteEntry> = meaningful.iter().rev().take(5).copied().collect();
            let headline = format!(
                "{} entries - last: {}",
                meaningful.len(),
                last.map(|e| e.title.as_str()).unwrap_or("no activity yet")
            );
            let last_activity_at = last.map(|e| e.timestamp.clone()).unwrap_or_default();
            let last_activity_title = last.map(|e| e.title.clone()).unwrap_or_default();
            items.push(json!({
                "folder": folder_rel,
                "path": if folder_rel == "." { ".ionity.ai".to_string() } else { format!("{folder_rel}/.ionity.ai") },
                "entries": meaningful.len(),
                "chain_valid": check.is_ok(),
                "headline": headline,
                "last_activity_at": last_activity_at,
                "last_activity_title": last_activity_title,
                "recent": recent.iter().map(|e| json!({
                    "seq": e.seq,
                    "timestamp": e.timestamp,
                    "kind": e.kind,
                    "title": e.title,
                    "summary": truncate_chars(&e.summary, 200),
                    "files": e.files,
                    "tags": e.tags,
                })).collect::<Vec<_>>(),
            }));
            let label = if folder_rel == "." { "Workspace root".to_string() } else { folder_rel.clone() };
            md.push_str(&format!(
                "\n## {label}\n- Path: `{}`\n- Entries: {} · hash chain: {}\n- What is alive: {}\n- Last activity: {} ({})\n",
                if folder_rel == "." { ".ionity.ai".to_string() } else { format!("{folder_rel}/.ionity.ai") },
                meaningful.len(),
                if check.is_ok() { "intact" } else { "needs review" },
                headline,
                last_activity_at,
                last_activity_title,
            ));
            for e in recent {
                md.push_str(&format!(
                    "- [{}] ({}) {} — {}\n",
                    e.timestamp,
                    e.kind,
                    e.title,
                    truncate_chars(&e.summary, 180)
                ));
            }
        }
    }
    if items.is_empty() {
        md.push_str("\n_No `.ionity.ai` folder notes were found in the active project yet._\n");
    }
    let doc = json!({
        "format": "ionity-aedi-breadcrumbs/1",
        "generated_at": now_iso(),
        "workspace": display_path(root),
        "count": items.len(),
        "note": "Breadcrumbs read from .ionity.ai files for AEDi semantic indexing. The original append-only notes remain the source of truth.",
        "breadcrumbs": items,
    });
    let count = items.len();
    (md, doc, count)
}

/// Strip secrets and personal identifiers from excerpts before they enter the learning dataset.
pub fn strip_sensitive(input: &str) -> String {
    let mut text = input.to_string();
    let patterns = [
        (r"(?i)sk-[a-z0-9_\-]{8,}", "[redacted-key]"),
        (r"(?i)sk-ant-[a-z0-9_\-]{8,}", "[redacted-key]"),
        (r"AIza[0-9A-Za-z_\-]{16,}", "[redacted-key]"),
        (r"gh[pousr]_[A-Za-z0-9_]{10,}", "[redacted-token]"),
        (r"xox[baprs]-[A-Za-z0-9\-]{10,}", "[redacted-token]"),
        (r"(?i)bearer\s+[a-z0-9._\-]{12,}", "Bearer [redacted-token]"),
        (r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", "[email]"),
    ];
    for (pattern, replacement) in patterns {
        if let Ok(re) = Regex::new(pattern) {
            text = re.replace_all(&text, replacement).to_string();
        }
    }
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn clamp(v: f32, lo: f32, hi: f32) -> f32 {
    v.max(lo).min(hi)
}

/// Weights before any feedback: classic blend (62% vectors / 38% keywords, +0.06 memory boost).
fn effective_weights(ml: &MlState) -> (f32, f32, f32) {
    if ml.version == 0 {
        (0.62, 0.38, 0.06)
    } else {
        (ml.vector_weight, ml.keyword_weight, ml.memory_boost)
    }
}

fn write_artifacts(state: &AppState, vault: &VaultData) -> Result<()> {
    let dir = ml_dir(state);
    fs::create_dir_all(&dir)?;
    let mut dataset = String::new();
    for ex in &vault.ml.examples {
        dataset.push_str(&serde_json::to_string(ex)?);
        dataset.push('\n');
    }
    write_atomic(&dir.join("dataset.jsonl"), dataset.as_bytes())?;
    let (eff_vw, eff_kw, eff_mb) = effective_weights(&vault.ml);
    let model = json!({
        "format": "ionity-ml-model/1",
        "pipeline": "on-device online retrieval & preference learning",
        "version": vault.ml.version,
        "updated_at": vault.ml.updated_at,
        "last_trained_at": vault.ml.last_trained_at,
        "feedback": { "helpful": vault.ml.feedback_up, "not_helpful": vault.ml.feedback_down, "examples": vault.ml.examples.len() },
        "retrieval_weights": { "vector": eff_vw, "keyword": eff_kw, "memory_boost": eff_mb },
        "path_weights": vault.ml.path_weights,
        "tag_weights": vault.ml.tag_weights,
        "folder_weights": vault.ml.folder_weights,
    });
    write_atomic(&dir.join("model.json"), serde_json::to_vec_pretty(&model)?.as_slice())?;
    let mut top_paths: Vec<(&String, &f32)> = vault.ml.path_weights.iter().collect();
    top_paths.sort_by(|a, b| b.1.partial_cmp(a.1).unwrap_or(std::cmp::Ordering::Equal));
    let preferences = json!({
        "format": "ionity-ml-preferences/1",
        "updated_at": vault.ml.updated_at,
        "summary": learning_summary(&vault.ml),
        "retrieval_weights": { "vector": eff_vw, "keyword": eff_kw, "memory_boost": eff_mb },
        "preferred_paths": top_paths.iter().filter(|(_, w)| **w > 0.0).take(12).map(|(k, w)| json!({"path": k, "weight": w})).collect::<Vec<_>>(),
        "demoted_paths": top_paths.iter().filter(|(_, w)| **w < 0.0).take(12).map(|(k, w)| json!({"path": k, "weight": w})).collect::<Vec<_>>(),
        "preferred_tags": vault.ml.tag_weights,
        "strip": "API keys, tokens and emails are removed before examples are stored (stripped-down dataset).",
    });
    write_atomic(&dir.join("preferences.json"), serde_json::to_vec_pretty(&preferences)?.as_slice())?;
    Ok(())
}

fn learning_summary(ml: &MlState) -> String {
    let mut positive: Vec<(&String, &f32)> = ml.path_weights.iter().filter(|(_, w)| **w > 0.0).collect();
    let mut negative: Vec<(&String, &f32)> = ml.path_weights.iter().filter(|(_, w)| **w < 0.0).collect();
    positive.sort_by(|a, b| b.1.partial_cmp(a.1).unwrap_or(std::cmp::Ordering::Equal));
    negative.sort_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal));
    let mut pos_tags: Vec<(&String, &f32)> = ml.tag_weights.iter().filter(|(_, w)| **w > 0.0).collect();
    pos_tags.sort_by(|a, b| b.1.partial_cmp(a.1).unwrap_or(std::cmp::Ordering::Equal));
    let (vw, kw, mb) = effective_weights(ml);
    format!(
        "Feedback so far: {} helpful, {} not helpful ({} stripped examples). RAG blend: {:.0}% vector / {:.0}% keyword, memory boost {:.2}. Preferred sources: {}. Demoted sources: {}. Preferred tags: {}. Updated {}.",
        ml.feedback_up,
        ml.feedback_down,
        ml.examples.len(),
        vw * 100.0,
        kw * 100.0,
        mb,
        if positive.is_empty() { "none yet".into() } else { positive.iter().take(4).map(|(k, _)| (*k).clone()).collect::<Vec<_>>().join(", ") },
        if negative.is_empty() { "none".into() } else { negative.iter().take(4).map(|(k, _)| (*k).clone()).collect::<Vec<_>>().join(", ") },
        if pos_tags.is_empty() { "none yet".into() } else { pos_tags.iter().take(4).map(|(k, _)| format!("#{k}")).collect::<Vec<_>>().join(" ") },
        ml.updated_at,
    )
}

pub fn status_from(state: &AppState, ml: &MlState) -> MlStatus {
    let mut paths: Vec<PathWeight> = ml.path_weights.iter().map(|(k, v)| PathWeight { key: k.clone(), weight: *v }).collect();
    paths.sort_by(|a, b| b.weight.partial_cmp(&a.weight).unwrap_or(std::cmp::Ordering::Equal));
    let mut tags: Vec<PathWeight> = ml.tag_weights.iter().map(|(k, v)| PathWeight { key: k.clone(), weight: *v }).collect();
    tags.sort_by(|a, b| b.weight.partial_cmp(&a.weight).unwrap_or(std::cmp::Ordering::Equal));
    let dir = ml_dir(state);
    let mut recent = ml.examples.clone();
    recent.reverse();
    recent.truncate(12);
    let (vw, kw, mb) = effective_weights(ml);
    MlStatus {
        version: ml.version,
        updated_at: ml.updated_at.clone(),
        last_trained_at: ml.last_trained_at.clone(),
        feedback_up: ml.feedback_up,
        feedback_down: ml.feedback_down,
        examples: ml.examples.len(),
        vector_weight: vw,
        keyword_weight: kw,
        memory_boost: mb,
        top_paths: paths.into_iter().take(10).collect(),
        top_tags: tags.into_iter().take(10).collect(),
        recent_examples: recent,
        ml_dir: display_path(&dir),
        dataset_path: display_path(&dir.join("dataset.jsonl")),
        model_path: display_path(&dir.join("model.json")),
        preferences_path: display_path(&dir.join("preferences.json")),
    }
}

/// Record thumbs-up / thumbs-down on an assistant reply. Runs the online learning update in real time.
#[tauri::command]
pub async fn record_feedback(state: State<'_, AppState>, message_id: String, rating: String, note: Option<String>) -> Result<MlStatus, String> {
    let rating = rating.trim().to_lowercase();
    if rating != "up" && rating != "down" {
        return Err("Rating must be 'up' or 'down'.".into());
    }
    if message_id.trim().is_empty() {
        return Err("Missing message id.".into());
    }
    let settings = state.load_settings();
    let actor = state.actor();
    let active_ws = settings.active_workspace.clone().unwrap_or_default();
    let ws_disp = display_path(&std::path::Path::new(&active_ws));
    let mut example_title = String::new();

    let status = state
        .vault_write(|vault, _| {
            // Locate the assistant message and its preceding user prompt.
            let mut found: Option<(ChatMessage, ChatMessage, String)> = None;
            for chat in &vault.chats {
                for (idx, msg) in chat.messages.iter().enumerate() {
                    if msg.id == message_id && msg.role == "assistant" {
                        let prompt = chat.messages[..idx].iter().rev().find(|m| m.role == "user").cloned().unwrap_or_default();
                        found = Some((msg.clone(), prompt, chat.id.clone()));
                        break;
                    }
                }
                if found.is_some() {
                    break;
                }
            }
            let (assistant, user, _chat_id) = found.ok_or_else(|| anyhow!("That reply is no longer in the chat history."))?;
            let sign: f32 = if rating == "up" { 1.0 } else { -1.0 };
            let cited_paths: Vec<String> = assistant.citations.iter().filter_map(|c| c.path.clone()).filter(|p| !p.is_empty() && !p.starts_with("http")).collect();
            let cited_tags: Vec<String> = assistant.citations.iter().filter(|c| c.kind == "memory").map(|c| c.title.to_lowercase()).collect();

            let ml = &mut vault.ml;
            if ml.version == 0 {
                // First feedback: start from the documented classic blend before applying the update.
                ml.vector_weight = 0.62;
                ml.keyword_weight = 0.38;
                ml.memory_boost = 0.06;
            }
            ml.version = 1;
            let now = now_iso();
            ml.updated_at = now.clone();
            ml.last_trained_at = now.clone();
            if rating == "up" { ml.feedback_up += 1 } else { ml.feedback_down += 1 }
            let workspace_label = if user.citations.is_empty() && !active_ws.is_empty() { ws_disp.clone() } else { ws_disp.clone() };
            let example = MlExample {
                id: new_id(),
                timestamp: now.clone(),
                rating: rating.clone(),
                prompt: truncate_chars(&strip_sensitive(&user.content), 1200),
                answer: truncate_chars(&strip_sensitive(&assistant.content), 1800),
                note: truncate_chars(&strip_sensitive(note.as_deref().unwrap_or("")), 500),
                model: assistant.mode.clone(),
                workspace_path: if workspace_label.is_empty() { String::new() } else { workspace_label.clone() },
                cited_paths: cited_paths.clone(),
                cited_tags: cited_tags.clone(),
                mode: assistant.mode.clone(),
            };
            example_title = truncate_chars(&example.prompt, 80);
            crate::nest::record_deidentified(&state, "feedback", &example.prompt, &format!("Rating: {}\nPrompt: {}\nAnswer: {}\nNote: {}", example.rating, example.prompt, example.answer, example.note));
            ml.examples.push(example);
            if ml.examples.len() > 200 {
                let drain = ml.examples.len() - 200;
                ml.examples.drain(0..drain);
            }
            for path in &cited_paths {
                if path.starts_with("http") { continue; }
                let entry = ml.path_weights.entry(path.clone()).or_insert(0.0);
                *entry = clamp(*entry + 0.25 * sign, -1.5, 2.0);
                let folder = PathBuf::from(path).parent().map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
                if !folder.is_empty() {
                    let f = ml.folder_weights.entry(folder).or_insert(0.0);
                    *f = clamp(*f + 0.15 * sign, -1.5, 2.0);
                }
            }
            for tag in &cited_tags {
                let entry = ml.tag_weights.entry(tag.clone()).or_insert(0.0);
                *entry = clamp(*entry + 0.2 * sign, -1.5, 2.0);
            }
            let n = cited_paths.len() as f32 + 1.0;
            ml.vector_weight = clamp(ml.vector_weight + 0.006 * sign * n.min(3.0), 0.45, 0.78);
            ml.keyword_weight = clamp(1.0 - ml.vector_weight, 0.22, 0.55);
            ml.memory_boost = clamp(ml.memory_boost + 0.006 * sign, 0.02, 0.12);
            // Normalise so the two lexical/vector weights add to 1.
            let sum = ml.vector_weight + ml.keyword_weight;
            if sum > 0.0 {
                ml.vector_weight /= sum;
                ml.keyword_weight /= sum;
            }

            // Keep a durable, separate preference memory that RAG retrieves.
            let summary = learning_summary(ml);
            let title = "AEDi learning profile";
            let now2 = now_iso();
            let (remote, local, engine) = rag::memory_embeddings(&settings, title, &format!("AEDi preferences learned from user feedback. {}", summary));
            if let Some(existing) = vault.memories.iter_mut().find(|m| m.id == "aedi-learning-profile") {
                existing.content = format!("AEDi preferences learned from user feedback. {}", summary);
                existing.tags = vec!["learning".into(), "preferences".into(), "aedi".into()];
                existing.updated_at = now2.clone();
                existing.embedding = remote;
                existing.local_embedding = local;
                existing.embed_engine = engine;
                existing.source = "ml-pipeline".into();
            } else {
                vault.memories.push(Memory {
                    id: "aedi-learning-profile".into(),
                    title: title.into(),
                    content: format!("AEDi preferences learned from user feedback. {}", summary),
                    tags: vec!["learning".into(), "preferences".into(), "aedi".into()],
                    links: Vec::new(),
                    related_paths: cited_paths.iter().take(8).cloned().collect(),
                    workspace_path: None,
                    source: "ml-pipeline".into(),
                    created_at: now2.clone(),
                    updated_at: now2,
                    embedding: remote,
                    local_embedding: local,
                    embed_engine: engine,
                });
            }
            let detail = format!("Online update · vector {:.0}% / keyword {:.0}% · memory boost {:.2} · {} examples", ml.vector_weight * 100.0, ml.keyword_weight * 100.0, ml.memory_boost, ml.examples.len());
            let status = status_from(&state, ml);
            let _ = write_artifacts(&state, vault);
            push_activity(
                vault,
                "learning",
                if rating == "up" { "AEDi learned: reply marked helpful" } else { "AEDi learned: reply marked not helpful" },
                &detail,
                if workspace_label.is_empty() { None } else { Some(workspace_label.as_str()) },
                Some(actor.clone()),
            );
            Ok(status)
        })
        .map_err(|e| e)?;

    let _ = notes::append_entry(
        &std::path::Path::new(&active_ws),
        &std::path::Path::new(&active_ws),
        &actor,
        NoteInput::new(
            "learning",
            if rating == "up" { "AEDi feedback: helpful" } else { "AEDi feedback: not helpful" },
            &format!("Online learning updated · RAG blend now {:.0}% vector / {:.0}% keyword · {} examples", status.vector_weight * 100.0, status.keyword_weight * 100.0, status.examples),
            &format!("Prompt (stripped): {}\nLearning artifacts: {}\nStored in memory: “AEDi learning profile” (separate from task memories).", example_title, status.ml_dir),
        )
        .with_tags(vec!["learning".into(), "ml".into(), "feedback".into()]),
    );
    Ok(status)
}

#[tauri::command]
pub async fn get_ml_status(state: State<'_, AppState>) -> Result<MlStatus, String> {
    state
        .vault_read(|vault| {
            if vault.ml.version == 0 {
                let _ = write_artifacts(&state, vault);
            }
            Ok(status_from(&state, &vault.ml))
        })
        .map_err(|e| e)
}

/// Rebuild the AEDi folder from the encrypted vault (e.g. after restoring a backup on a new PC).
#[tauri::command]
pub async fn rebuild_ml_artifacts(state: State<'_, AppState>) -> Result<MlStatus, String> {
    state
        .vault_read(|vault| {
            write_artifacts(&state, vault).map_err(|e| anyhow!(e))?;
            Ok(status_from(&state, &vault.ml))
        })
        .map_err(|e| e)
}

/// Write and index AEDi's local folder (`<workspace>/AEDi` when a project is open, otherwise the
/// app-data `AEDi/` folder). Contents: dataset/model/preferences, every memory, vector records for all
/// memories + indexed chunks, and segmented "frames" that package the AI's memory, chats and tool
/// artifacts into readable JSON + Markdown segments. Returns quickly when nothing changed.

// ---------------------------------------------------------------------------
// AEDi folder insights: user profile, engagement and working ways
// ---------------------------------------------------------------------------

fn date_part(ts: &str) -> Option<String> {
    let head = ts.get(0..10)?;
    if head.len() == 10 && head.as_bytes()[4] == b'-' && head.as_bytes()[7] == b'-' {
        Some(head.to_string())
    } else {
        None
    }
}

fn json_strings(value: &Value, pointer: &str) -> Vec<String> {
    value
        .pointer(pointer)
        .and_then(|v| v.as_array())
        .map(|arr| arr.iter().filter_map(|x| x.as_str().map(String::from)).collect())
        .unwrap_or_default()
}

fn top_pairs(map: &BTreeMap<String, usize>, limit: usize) -> Vec<(String, usize)> {
    let mut items: Vec<(String, usize)> = map.iter().map(|(k, v)| (k.clone(), *v)).collect();
    items.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    items.truncate(limit);
    items
}

fn is_auto_memory(id: &str) -> bool {
    id.starts_with("ionity-ml-")
}

fn clean_rule_line(line: &str) -> String {
    let trimmed = line.trim().trim_start_matches(['-', '*', '•', '#']).trim();
    truncate_chars(trimmed, 180)
}

/// Build the three living documents kept in `AEDi/`: user profile, engagement snapshot and working ways.
pub fn build_insights(vault: &VaultData, settings: &Settings, workspace: Option<&Path>, generated_at: &str) -> (Value, Value, Value) {
    let _ = workspace;
    // --- User profile ---------------------------------------------------
    let mut tag_counts: BTreeMap<String, usize> = BTreeMap::new();
    for m in vault.memories.iter().filter(|m| !is_auto_memory(&m.id)) {
        for tag in &m.tags {
            let t = tag.trim().trim_start_matches('#').to_lowercase();
            if !t.is_empty() && !matches!(t.as_str(), "auto" | "profile" | "engagement" | "ways" | "ai-ml") {
                *tag_counts.entry(t).or_default() += 1;
            }
        }
    }
    let focus_areas: Vec<String> = top_pairs(&tag_counts, 10).into_iter().map(|(k, _)| k).collect();

    let mut do_rules: Vec<String> = Vec::new();
    let mut dont_rules: Vec<String> = Vec::new();
    let mut languages: BTreeSet<String> = BTreeSet::new();
    let mut currency = String::new();
    let mut tone_hint = String::new();
    let text_regex = Regex::new(r"(?i)\b(english|afrikaans|zulu|isizulu|xhosa|isixhosa|sesotho|setswana|french|german|portuguese|dutch)\b").ok();
    let currency_re = Regex::new(r"\b(ZAR|USD|EUR|GBP|AED)\b").ok();
    for m in vault.memories.iter().filter(|m| !is_auto_memory(&m.id)) {
        let combined = format!("{}\n{}", m.title, m.content);
        for line in combined.split(['\n', '.']) {
            let clean = clean_rule_line(line);
            if clean.len() < 8 {
                continue;
            }
            let lower = clean.to_lowercase();
            let negative = lower.contains("never") || lower.contains("do not") || lower.contains("don't") || lower.contains("avoid") || lower.contains("not allowed") || lower.contains("without written");
            let positive = lower.contains("always") || lower.contains("must") || lower.contains("prefer") || lower.contains("needs to") || lower.contains("requires") || lower.contains("approval") || lower.contains("use concise") || lower.contains("summaries");
            if negative {
                if dont_rules.len() < 10 && !dont_rules.iter().any(|r| r.eq_ignore_ascii_case(&clean)) {
                    dont_rules.push(clean.clone());
                }
            } else if positive {
                if do_rules.len() < 10 && !do_rules.iter().any(|r| r.eq_ignore_ascii_case(&clean)) {
                    do_rules.push(clean.clone());
                }
            }
        }
        if let Some(re) = &text_regex {
            for cap in re.captures_iter(&combined) {
                let lang = match cap[1].to_lowercase().as_str() {
                    "afrikaans" => "Afrikaans",
                    "zulu" | "isizulu" => "isiZulu",
                    "xhosa" | "isixhosa" => "isiXhosa",
                    "sesotho" => "Sesotho",
                    "setswana" => "Setswana",
                    "french" => "French",
                    "german" => "German",
                    "portuguese" => "Portuguese",
                    "dutch" => "Dutch",
                    _ => "English",
                };
                languages.insert(lang.to_string());
            }
        }
        if currency.is_empty() {
            if let Some(re) = &currency_re {
                if let Some(cap) = re.captures(&combined) {
                    currency = cap[1].trim().to_string();
                }
            }
        }
        if tone_hint.is_empty() {
            let lower = combined.to_lowercase();
            if lower.contains("concise") || lower.contains("short summary") || lower.contains("brief") {
                tone_hint = "concise and practical".into();
            } else if lower.contains("detailed") || lower.contains("thorough") || lower.contains("deep dive") {
                tone_hint = "thorough and detailed".into();
            }
        }
    }
    if languages.is_empty() {
        languages.insert("English".into());
    }
    let tone = if tone_hint.is_empty() { "concise, practical and evidence-first".to_string() } else { tone_hint };

    let mut preferred_paths: Vec<(&String, &f32)> = vault.ml.path_weights.iter().filter(|(_, w)| **w > 0.0).collect();
    preferred_paths.sort_by(|a, b| b.1.partial_cmp(a.1).unwrap_or(std::cmp::Ordering::Equal));
    let preferred_sources: Vec<String> = preferred_paths.iter().take(8).map(|(k, _)| (*k).clone()).collect();
    let projects: Vec<String> = vault.projects.iter().take(12).map(|p| p.name.clone()).collect();
    let recent_workspaces: Vec<String> = settings.recent_workspaces.iter().take(8).map(|w| w.name.clone()).collect();
    let display_name = if settings.device.username.trim().is_empty() { "User".to_string() } else { settings.device.username.trim().to_string() };

    let profile = json!({
        "format": "ionity-user-profile/1",
        "updated_at": generated_at,
        "identity": {
            "display_name": display_name,
            "role": "Workspace owner / lead operator",
            "os": settings.device.os,
            "locale": settings.device.locale,
            "timezone": settings.device.timezone,
        },
        "communication": {
            "tone": tone,
            "language": languages.iter().cloned().collect::<Vec<_>>().join(", "),
            "languages": languages,
            "format": "markdown with short sections, bullets and file citations",
            "currency": if currency.is_empty() { Value::Null } else { json!(currency) },
        },
        "focus_areas": focus_areas,
        "preferred_sources": preferred_sources,
        "projects": projects,
        "recent_workspaces": recent_workspaces,
        "rules": { "do": do_rules, "dont": dont_rules },
        "working_preferences": {
            "permission_mode": settings.agent_permission_mode,
            "orchestration_auto_delegate": settings.auto_delegate,
            "auto_index": settings.auto_index,
            "auto_connect_mcp": settings.auto_connect_mcp,
            "auto_review_after_index": settings.aedi_auto_review,
            "auto_enrich_after_index": settings.aedi_auto_enrich,
            "embedding_engine": settings.embedding.engine,
            "notes_per_folder": settings.notes_per_folder,
            "require_passphrase": settings.require_passphrase,
        },
        "sources": {
            "memories": vault.memories.iter().filter(|m| !is_auto_memory(&m.id)).count(),
            "chats": vault.chats.len(),
            "indexed_chunks": vault.chunks.len(),
            "skills": vault.skills.len(),
            "providers": vault.providers.len(),
        },
    });

    // --- Engagement -----------------------------------------------------
    let mut modes: BTreeMap<String, usize> = BTreeMap::new();
    let mut tools_by_kind: BTreeMap<String, usize> = BTreeMap::new();
    let mut activity_by_kind: BTreeMap<String, usize> = BTreeMap::new();
    let mut user_turns = 0usize;
    let mut assistant_turns = 0usize;
    let mut tool_calls = 0usize;
    let mut dates: BTreeSet<String> = BTreeSet::new();
    for chat in &vault.chats {
        if let Some(d) = date_part(&chat.updated_at) {
            dates.insert(d);
        }
        for msg in &chat.messages {
            if msg.role == "user" {
                user_turns += 1;
                if !msg.mode.is_empty() {
                    *modes.entry(msg.mode.clone()).or_default() += 1;
                }
            } else if msg.role == "assistant" {
                assistant_turns += 1;
                for tool in &msg.tools {
                    tool_calls += 1;
                    *tools_by_kind.entry(if tool.kind.is_empty() { "tool".into() } else { tool.kind.clone() }).or_default() += 1;
                }
            }
        }
    }
    let mut recent_activity: Vec<Value> = Vec::new();
    for a in vault.activity.iter().rev() {
        if a.kind == "ml" {
            continue;
        }
        *activity_by_kind.entry(a.kind.clone()).or_default() += 1;
        if let Some(d) = date_part(&a.timestamp) {
            dates.insert(d);
        }
        if recent_activity.len() < 10 {
            recent_activity.push(json!({ "kind": a.kind, "title": a.title, "at": a.timestamp, "workspace": a.workspace_path }));
        }
    }
    let today = chrono::Local::now().date_naive();
    let day_str = |d: chrono::NaiveDate| d.format("%Y-%m-%d").to_string();
    let active_days_7d = dates.iter().filter(|d| {
        chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|x| (today - x).num_days() >= 0 && (today - x).num_days() < 7).unwrap_or(false)
    }).count();
    let active_days_30d = dates.iter().filter(|d| {
        chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|x| (today - x).num_days() >= 0 && (today - x).num_days() < 30).unwrap_or(false)
    }).count();
    let mut streak_days = 0usize;
    let mut cursor = if dates.contains(&day_str(today)) { today } else { today - chrono::Duration::days(1) };
    if dates.contains(&day_str(cursor)) {
        while dates.contains(&day_str(cursor)) {
            streak_days += 1;
            cursor -= chrono::Duration::days(1);
        }
    }
    let tasks_total = vault.tasks.len();
    let tasks_open = vault.tasks.iter().filter(|t| t.status == "open").count();
    let tasks_done = vault.tasks.iter().filter(|t| t.status == "done").count();
    let tasks_scheduled = vault.tasks.iter().filter(|t| t.status == "open" && t.due_at.is_some()).count();
    let aedi_runs = vault.aedi_runs.len();
    let aedi_done = vault.aedi_runs.iter().filter(|r| r.status == "done").count();
    let feedback_total = vault.ml.feedback_up + vault.ml.feedback_down;
    let user_memory_count = vault.memories.iter().filter(|m| !is_auto_memory(&m.id)).count();
    let raw_score = user_turns * 2 + assistant_turns + tool_calls + vault.ml.feedback_up as usize * 3 + vault.ml.feedback_down as usize * 2 + user_memory_count * 2 + aedi_runs * 2 + tasks_done * 2 + active_days_30d * 2;
    let engagement_score = raw_score.min(100);
    let engagement_level = if engagement_score < 15 { "new" } else if engagement_score < 40 { "warming up" } else if engagement_score < 70 { "active" } else { "power user" };

    let mut next_actions: Vec<String> = Vec::new();
    if user_memory_count < 2 {
        next_actions.push("Save a few durable memories (preferences, clients, rules) so the profile learns your ways.".into());
    }
    if feedback_total < 3 {
        next_actions.push("Rate a few assistant replies with Helpful / Not helpful to tune retrieval and preferences.".into());
    }
    if tasks_open == 0 {
        next_actions.push("Schedule an automation recipe in AEDi -> Automation (morning briefing or weekly health check).".into());
    }
    if aedi_runs == 0 {
        next_actions.push("Run Review from the right-side Quick actions (Ctrl+Alt+R) to capture a first AEDi report.".into());
    }
    if tool_calls == 0 {
        next_actions.push("Try Agent mode or orchestration on a hands-on task to record tool engagement.".into());
    }
    if active_days_7d == 0 {
        next_actions.push("Open Fusion on another day this week or schedule a daily automation to build a streak.".into());
    }
    if do_rules.is_empty() && dont_rules.is_empty() {
        next_actions.push("Add a memory describing how you like answers (tone, length, rules) to enrich AEDi/ways.json.".into());
    }
    if next_actions.len() < 2 {
        next_actions.push("Keep using Main AI <-> Agent handoffs; your working ways are synced into every prompt.".into());
        next_actions.push("Export an encrypted vault backup in Settings -> Vault & privacy and verify it in downloads.".into());
    }
    next_actions.truncate(5);

    let top_topics: Vec<String> = top_pairs(&tag_counts, 8).into_iter().map(|(k, _)| k).collect();
    let engagement = json!({
        "format": "ionity-user-engagement/1",
        "updated_at": generated_at,
        "score": engagement_score,
        "level": engagement_level,
        "active_days_7d": active_days_7d,
        "active_days_30d": active_days_30d,
        "streak_days": streak_days,
        "first_seen": settings.device.first_seen,
        "last_seen": settings.device.last_seen,
        "chats": vault.chats.len(),
        "projects": vault.projects.len(),
        "user_turns": user_turns,
        "assistant_turns": assistant_turns,
        "modes": modes,
        "tool_calls": tool_calls,
        "tools_by_kind": tools_by_kind,
        "feedback": { "helpful": vault.ml.feedback_up, "not_helpful": vault.ml.feedback_down, "examples": vault.ml.examples.len() },
        "memories": user_memory_count,
        "indexed_chunks": vault.chunks.len(),
        "aedi_runs": { "total": aedi_runs, "completed": aedi_done },
        "automation": { "total": tasks_total, "open": tasks_open, "done": tasks_done, "scheduled": tasks_scheduled },
        "top_topics": top_topics,
        "activity_by_kind": activity_by_kind,
        "next_best_actions": next_actions,
        "recent_activity": recent_activity,
    });

    // --- Working ways ---------------------------------------------------
    let permission = settings.agent_permission_mode.clone();
    let approval_rule = match permission.as_str() {
        "speedy" => "Auto-approve agent tools and commands.",
        "strict" => "Never auto-approve tools; critical operations are refused unless explicitly allowed.",
        _ => "Ask before tool-using agent runs; confirm critical edits, commands and connectors.",
    };
    let mut playbook: Vec<String> = vec![
        "Plan -> act -> verify -> log the outcome to .ionity.ai and the AEDi/ folder.".into(),
        "Ground answers in workspace files, folder memory and saved memories; cite exact file paths and line numbers.".into(),
        "Main AI orchestrates and hands hands-on work to the Agent with the shared thread, workspace, memory and ML context; Agent hands results back for verification.".into(),
        "Never print secrets; database DSNs reach agents only as env vars.".into(),
        "Use local or small models for private/offline work when assigned in Connections -> AI Providers.".into(),
    ];
    if tasks_scheduled > 0 {
        playbook.push(format!("{tasks_scheduled} scheduled automation(s) run while Fusion is unlocked; review results in Chat -> Tasks."));
    }
    if !preferred_sources.is_empty() {
        playbook.push(format!("Prefer evidence from the user's most helpful sources: {}.", preferred_sources.iter().take(4).cloned().collect::<Vec<_>>().join(", ")));
    }
    let mut agent_directives: Vec<String> = Vec::new();
    agent_directives.push(format!("Speak in {} with a {} tone; use short sections, bullets and exact file citations.", languages.iter().cloned().collect::<Vec<_>>().join(" / "), tone));
    if !currency.is_empty() {
        agent_directives.push(format!("Use {currency} for money amounts when the user does not specify a currency."));
    }
    for rule in do_rules.iter().take(4) {
        agent_directives.push(format!("Do: {rule}"));
    }
    for rule in dont_rules.iter().take(4) {
        agent_directives.push(format!("Don't: {rule}"));
    }
    agent_directives.push(format!("Permission mode: {permission} — {approval_rule}"));
    agent_directives.push(format!("Orchestration is {}: Main AI hands hands-on workloads to the Agent and both share context.", if settings.auto_delegate { "ON" } else { "OFF" }));

    let ways = json!({
        "format": "ionity-ways/1",
        "updated_at": generated_at,
        "summary": format!("{} · {} · {} · permission {}", tone, languages.iter().cloned().collect::<Vec<_>>().join("/"), if settings.auto_delegate { "orchestration ON" } else { "orchestration OFF" }, permission),
        "communication": {
            "tone": tone,
            "language": languages.iter().cloned().collect::<Vec<_>>().join(", "),
            "format": "markdown with short sections, bullets and file citations",
            "currency": if currency.is_empty() { Value::Null } else { json!(currency) },
        },
        "working_style": {
            "autonomy": permission,
            "approval_rule": approval_rule,
            "orchestration": settings.auto_delegate,
            "handoff": "Main AI <-> Agent with shared thread, workspace, memory and AEDi folder",
            "verification": "Cite exact files and line numbers; never claim work without tool proof.",
            "logging": "Append decisions and run outcomes to .ionity.ai and keep AEDi/ fresh.",
            "automation": format!("{tasks_scheduled} scheduled / {tasks_open} open automation(s)"),
            "embedding_engine": settings.embedding.engine,
        },
        "playbook": playbook,
        "agent_directives": agent_directives,
        "do_rules": do_rules,
        "dont_rules": dont_rules,
        "focus_areas": focus_areas,
    });

    (profile, engagement, ways)
}

fn profile_markdown(profile: &Value) -> String {
    let name = profile.pointer("/identity/display_name").and_then(|v| v.as_str()).unwrap_or("User");
    let tone = profile.pointer("/communication/tone").and_then(|v| v.as_str()).unwrap_or("concise");
    let lang = profile.pointer("/communication/language").and_then(|v| v.as_str()).unwrap_or("English");
    let currency = profile.pointer("/communication/currency").and_then(|v| v.as_str()).unwrap_or("-");
    let focus = json_strings(profile, "/focus_areas");
    let preferred = json_strings(profile, "/preferred_sources");
    let do_rules = json_strings(profile, "/rules/do");
    let dont_rules = json_strings(profile, "/rules/dont");
    let mut md = String::new();
    md.push_str("# AI User Profile\n\n");
    md.push_str(&format!("- Name: **{name}**\n- Tone: {tone}\n- Language: {lang}\n- Currency: {currency}\n- Workspace OS: {}\n\n", profile.pointer("/identity/os").and_then(|v| v.as_str()).unwrap_or("")));
    if !focus.is_empty() { md.push_str(&format!("## Focus areas\n\n{}\n\n", focus.iter().map(|f| format!("- {f}")).collect::<Vec<_>>().join("\n"))); }
    if !preferred.is_empty() { md.push_str(&format!("## Preferred sources\n\n{}\n\n", preferred.iter().map(|f| format!("- `{f}`")).collect::<Vec<_>>().join("\n"))); }
    md.push_str("## Rules\n\n### Do\n\n");
    if do_rules.is_empty() { md.push_str("- (none captured yet - add memories with words like \"always\", \"prefer\", \"must\")\n"); } else { for r in &do_rules { md.push_str(&format!("- {r}\n")); } }
    md.push_str("\n### Don't\n\n");
    if dont_rules.is_empty() { md.push_str("- (none captured yet - add memories with words like \"never\", \"avoid\", \"do not\")\n"); } else { for r in &dont_rules { md.push_str(&format!("- {r}\n")); } }
    md.push_str("\n---\nAuto-generated by Ionity Fusion from memories and feedback. Mirrored into the encrypted Memory vault as **AI User Profile** (AEDi/profile.json).\n");
    md
}

fn ways_markdown(ways: &Value) -> String {
    let summary = ways.get("summary").and_then(|v| v.as_str()).unwrap_or("");
    let playbook = json_strings(ways, "/playbook");
    let directives = json_strings(ways, "/agent_directives");
    let mut md = format!("# AI Working Ways\n\n**{summary}**\n\n## Playbook\n\n");
    for item in &playbook { md.push_str(&format!("- {item}\n")); }
    md.push_str("\n## Agent directives (injected into Main AI, AEDi and Agent prompts)\n\n");
    for item in &directives { md.push_str(&format!("- {item}\n")); }
    md.push_str("\n---\nAuto-generated by Ionity Fusion; edit memories to change these ways. Mirrored into the Memory vault as **AI Working Ways** (AEDi/ways.json).\n");
    md
}

fn engagement_markdown(eng: &Value) -> String {
    let score = eng.get("score").and_then(|v| v.as_u64()).unwrap_or(0);
    let level = eng.get("level").and_then(|v| v.as_str()).unwrap_or("new");
    let topics = json_strings(eng, "/top_topics");
    let next = json_strings(eng, "/next_best_actions");
    let mut md = format!("# AI Engagement Snapshot\n\n- Engagement score: **{score}/100** ({level})\n- Active days (7d / 30d): {} / {}\n- Streak: {} day(s)\n- Chats: {} - user turns {} - assistant turns {}\n- Tool calls: {}\n- Feedback: {} helpful / {} not helpful\n- Memories: {} - indexed chunks: {}\n- AEDi runs: {} completed of {}\n- Automations: {} scheduled / {} open / {} done\n\n",
        eng.get("active_days_7d").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("active_days_30d").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("streak_days").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("chats").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("user_turns").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("assistant_turns").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("tool_calls").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.pointer("/feedback/helpful").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.pointer("/feedback/not_helpful").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("memories").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.get("indexed_chunks").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.pointer("/aedi_runs/completed").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.pointer("/aedi_runs/total").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.pointer("/automation/scheduled").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.pointer("/automation/open").and_then(|v| v.as_u64()).unwrap_or(0),
        eng.pointer("/automation/done").and_then(|v| v.as_u64()).unwrap_or(0),
    );
    if !topics.is_empty() { md.push_str(&format!("## Top topics\n\n{}\n\n", topics.iter().map(|t| format!("- #{t}")).collect::<Vec<_>>().join("\n"))); }
    md.push_str("## Next best actions\n\n");
    for n in &next { md.push_str(&format!("- {n}\n")); }
    md.push_str("\n---\nAuto-generated from local usage on this PC (no telemetry leaves the device). Mirrored into the Memory vault as **AI Engagement Snapshot** (AEDi/engagement.json).\n");
    md
}

fn auto_memory_content(profile: &Value, engagement: &Value, ways: &Value) -> Vec<(&'static str, &'static str, String, Vec<String>, Vec<String>)> {
    let name = profile.pointer("/identity/display_name").and_then(|v| v.as_str()).unwrap_or("User");
    let tone = profile.pointer("/communication/tone").and_then(|v| v.as_str()).unwrap_or("concise");
    let lang = profile.pointer("/communication/language").and_then(|v| v.as_str()).unwrap_or("English");
    let focus = json_strings(profile, "/focus_areas");
    let do_rules = json_strings(profile, "/rules/do");
    let dont_rules = json_strings(profile, "/rules/dont");
    let preferred = json_strings(profile, "/preferred_sources");
    let mut profile_md = format!("Living user profile generated from my memories and feedback.\nName: {name}\nTone: {tone}\nLanguage: {lang}\n");
    if !focus.is_empty() { profile_md.push_str(&format!("Focus areas: {}.\n", focus.join(", "))); }
    if !preferred.is_empty() { profile_md.push_str(&format!("Preferred sources: {}.\n", preferred.iter().take(6).cloned().collect::<Vec<_>>().join(", "))); }
    if !do_rules.is_empty() { profile_md.push_str(&format!("Do: {}.\n", do_rules.iter().take(5).cloned().collect::<Vec<_>>().join("; "))); }
    if !dont_rules.is_empty() { profile_md.push_str(&format!("Don't: {}.\n", dont_rules.iter().take(5).cloned().collect::<Vec<_>>().join("; "))); }
    profile_md.push_str("Full files: AEDi/profile.json and AEDi/USER_PROFILE.md.");

    let playbook = json_strings(ways, "/playbook");
    let directives = json_strings(ways, "/agent_directives");
    let mut ways_md = String::from("Working ways for Main AI, AEDi and the Agent:\n");
    for d in directives.iter().take(8) { ways_md.push_str(&format!("- {d}\n")); }
    for p in playbook.iter().take(5) { ways_md.push_str(&format!("- {p}\n")); }
    ways_md.push_str("Full files: AEDi/ways.json and AEDi/WAYS.md.");

    let next = json_strings(engagement, "/next_best_actions");
    let mut eng_md = format!("Local engagement snapshot (no telemetry leaves this PC).\nScore: {}/100 ({})\nActive days: {} in 7d, {} in 30d - streak {} day(s)\nChats: {} - user turns: {} - tool calls: {} - feedback: {} up / {} down\nMemories: {} - AEDi runs: {} - automations scheduled: {}\n",
        engagement.get("score").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("level").and_then(|v| v.as_str()).unwrap_or("new"),
        engagement.get("active_days_7d").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("active_days_30d").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("streak_days").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("chats").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("user_turns").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("tool_calls").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.pointer("/feedback/helpful").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.pointer("/feedback/not_helpful").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("memories").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.pointer("/aedi_runs/total").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.pointer("/automation/scheduled").and_then(|v| v.as_u64()).unwrap_or(0),
    );
    if !next.is_empty() { eng_md.push_str(&format!("Next best actions: {}.\n", next.iter().take(4).cloned().collect::<Vec<_>>().join("; "))); }
    eng_md.push_str("Full files: AEDi/engagement.json and AEDi/ENGAGEMENT.md.");

    vec![
        ("ionity-ml-profile", "AI User Profile", profile_md, vec!["profile".into(), "auto".into(), "ai-ml".into()], vec!["AEDi/profile.json".into(), "AEDi/USER_PROFILE.md".into()]),
        ("ionity-ml-ways", "AI Working Ways", ways_md, vec!["ways".into(), "preferences".into(), "auto".into(), "ai-ml".into()], vec!["AEDi/ways.json".into(), "AEDi/WAYS.md".into()]),
        ("ionity-ml-engagement", "AI Engagement Snapshot", eng_md, vec!["engagement".into(), "auto".into(), "ai-ml".into()], vec!["AEDi/engagement.json".into(), "AEDi/ENGAGEMENT.md".into()]),
    ]
}

fn upsert_auto_memories(state: &AppState, settings: &Settings, profile: &Value, engagement: &Value, ways: &Value) -> Result<()> {
    let items = auto_memory_content(profile, engagement, ways);
    state
        .vault_write(|vault, _| {
            let now = now_iso();
            for (id, title, content, tags, related_paths) in items {
                let (remote, local, engine) = rag::memory_embeddings(settings, title, &content);
                if let Some(existing) = vault.memories.iter_mut().find(|m| m.id == id) {
                    if existing.title != title || existing.content != content || existing.tags != tags {
                        existing.title = title.to_string();
                        existing.content = content;
                        existing.tags = tags;
                        existing.related_paths = related_paths;
                        existing.source = "ai-ml".into();
                        existing.updated_at = now.clone();
                        existing.embedding = remote;
                        existing.local_embedding = local;
                        existing.embed_engine = engine;
                    }
                } else {
                    vault.memories.push(Memory {
                        id: id.to_string(),
                        title: title.to_string(),
                        content,
                        tags,
                        links: Vec::new(),
                        related_paths,
                        workspace_path: None,
                        source: "ai-ml".into(),
                        created_at: now.clone(),
                        updated_at: now.clone(),
                        embedding: remote,
                        local_embedding: local,
                        embed_engine: engine,
                    });
                }
            }
            Ok(())
        })
        .map_err(|e| anyhow!(e.to_string()))
}

/// Compact profile/ways/engagement block injected into every Main AI, AEDi and Agent prompt.
pub fn insight_prompt_block(vault: &VaultData, settings: &Settings, workspace: Option<&Path>) -> String {
    let (profile, engagement, ways) = build_insights(vault, settings, workspace, "");
    let name = profile.pointer("/identity/display_name").and_then(|v| v.as_str()).unwrap_or("User");
    let tone = profile.pointer("/communication/tone").and_then(|v| v.as_str()).unwrap_or("concise");
    let lang = profile.pointer("/communication/language").and_then(|v| v.as_str()).unwrap_or("English");
    let focus = json_strings(&profile, "/focus_areas");
    let do_rules = json_strings(&profile, "/rules/do");
    let dont_rules = json_strings(&profile, "/rules/dont");
    let directives = json_strings(&ways, "/agent_directives");
    let next = json_strings(&engagement, "/next_best_actions");
    format!(
        "- User profile: {name} - tone {tone} - language {lang} - focus: {}\n- Do rules: {}\n- Don't rules: {}\n- Working ways / directives: {}\n- Engagement: level {} (score {}/100), {} active day(s) in 30d, {} chats, {} memories.\n- Suggested next actions: {}\n- Living files in the AEDi folder: AEDi/profile.json, AEDi/USER_PROFILE.md, AEDi/engagement.json, AEDi/ENGAGEMENT.md, AEDi/ways.json, AEDi/WAYS.md; synced memories: 'AI User Profile', 'AI Working Ways', 'AI Engagement Snapshot'.\n",
        if focus.is_empty() { "none yet".to_string() } else { focus.iter().take(6).cloned().collect::<Vec<_>>().join(", ") },
        if do_rules.is_empty() { "none yet".to_string() } else { do_rules.iter().take(4).cloned().collect::<Vec<_>>().join("; ") },
        if dont_rules.is_empty() { "none yet".to_string() } else { dont_rules.iter().take(4).cloned().collect::<Vec<_>>().join("; ") },
        if directives.is_empty() { "none yet".to_string() } else { directives.iter().take(5).cloned().collect::<Vec<_>>().join("; ") },
        engagement.get("level").and_then(|v| v.as_str()).unwrap_or("new"),
        engagement.get("score").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("active_days_30d").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("chats").and_then(|v| v.as_u64()).unwrap_or(0),
        engagement.get("memories").and_then(|v| v.as_u64()).unwrap_or(0),
        if next.is_empty() { "none".to_string() } else { next.iter().take(3).cloned().collect::<Vec<_>>().join(" | ") },
    )
}

#[tauri::command]
pub fn get_ml_insights(state: State<'_, AppState>) -> Result<MlInsights, String> {
    let settings = state.load_settings();
    let vault = state.vault_read(|v| Ok(v.clone())).map_err(|e| e.to_string())?;
    let ws = state.active_workspace();
    let (profile, engagement, ways) = build_insights(&vault, &settings, ws.as_deref(), &now_iso());
    Ok(MlInsights { profile, engagement, ways })
}

/// Content signature for the local AEDi folder. Activity length is intentionally excluded: this sync
/// appends an activity entry and must still detect "nothing changed" on the next 30-second tick.
fn publish_signature(state: &AppState, workspace: Option<&Path>, breadcrumb_sig: &str, breadcrumb_count: usize) -> String {
    let vault = state.vault_read(|v| Ok(v.clone())).unwrap_or_default();
    let latest_memory = vault.memories.iter().map(|m| m.updated_at.as_str()).max().unwrap_or("");
    let latest_chat = vault.chats.iter().map(|c| c.updated_at.as_str()).max().unwrap_or("");
    let latest_task = vault.tasks.iter().map(|t| t.updated_at.as_str()).max().unwrap_or("");
    let sig_src = format!(
        "aedi2|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
        vault.ml.updated_at, vault.ml.version, vault.ml.examples.len(), vault.memories.len(), latest_memory, vault.chats.len(), latest_chat, vault.chunks.len(),
        vault.tasks.len(), latest_task, vault.aedi_runs.len(), vault.projects.len(), workspace.map(display_path).unwrap_or_default(), breadcrumb_sig, breadcrumb_count
    );
    hex::encode(Sha256::digest(sig_src.as_bytes()))
}

pub fn publish_ml_folder_inner(state: &AppState) -> Result<MlFolderReport, String> {
    let settings = state.load_settings();
    let workspace = state.active_workspace();
    let base_app_ml = ml_dir(state);
    let folder = match &workspace {
        Some(ws) => migrate_legacy_dir(ws),
        None => base_app_ml.clone(),
    };
    let frames_dir = folder.join("frames");
    let generated_at = now_iso();
    // Build the living profile / engagement / ways documents and mirror them into the Memory vault
    // first, so the AEDi folder, vectors, frames and RAG memory all reflect the same snapshot.
    let live_vault = state.vault_read(|v| Ok(v.clone()))?;
    let (profile_doc, engagement_doc, ways_doc) = build_insights(&live_vault, &settings, workspace.as_deref(), &generated_at);
    upsert_auto_memories(state, &settings, &profile_doc, &engagement_doc, &ways_doc).map_err(|e| format!("{e:#}"))?;
    let vault = state.vault_read(|v| Ok(v.clone()))?;
    let (breadcrumb_md, breadcrumb_doc, breadcrumb_count) = collect_aedi_breadcrumbs(workspace.as_deref(), workspace.as_deref().unwrap_or(&folder));
    let breadcrumb_sig = hex::encode(Sha256::digest(breadcrumb_md.as_bytes()));
    let signature = publish_signature(state, workspace.as_deref(), &breadcrumb_sig, breadcrumb_count);
    let index_path = folder.join("INDEX.json");
    let mut report = MlFolderReport {
        folder: display_path(&folder),
        workspace: workspace.as_ref().map(|p| display_path(p)).unwrap_or_default(),
        vectors: 0,
        memories: vault.memories.len(),
        chunks: vault.chunks.len(),
        frames: 0,
        indexed: false,
        skipped: false,
        files: Vec::new(),
        message: String::new(),
        generated_at: generated_at.clone(),
    };
    if let Ok(prev_text) = fs::read_to_string(&index_path) {
        if let Ok(prev) = serde_json::from_str::<Value>(&prev_text) {
            if prev.get("signature").and_then(|v| v.as_str()) == Some(signature.as_str()) {
                report.vectors = prev.pointer("/counts/vectors").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                report.frames = prev.pointer("/counts/frames").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                report.files = prev.get("files").and_then(|v| v.as_array()).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
                report.skipped = true;
                report.indexed = true;
                report.message = "AEDi folder is up to date — no new memories, chats or learning examples since the last write.".into();
                return Ok(report);
            }
        }
    }

    fs::create_dir_all(&folder).map_err(|e| format!("Could not create AEDi folder: {e}"))?;
    // 1. Refresh app-data artifacts and copy them into the AEDi folder (if the folder is elsewhere).
    write_artifacts(state, &vault).map_err(|e| format!("{e:#}"))?;
    if folder != base_app_ml {
        for name in ["dataset.jsonl", "model.json", "preferences.json"] {
            let src = base_app_ml.join(name);
            if src.is_file() {
                fs::copy(&src, folder.join(name)).map_err(|e| format!("Could not copy {name} into AEDi folder: {e}"))?;
            }
        }
    }
    // 1b. Living user profile, engagement snapshot and working ways (JSON + readable Markdown).
    write_atomic(&folder.join("profile.json"), serde_json::to_vec_pretty(&profile_doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;
    write_atomic(&folder.join("USER_PROFILE.md"), profile_markdown(&profile_doc).as_bytes()).map_err(|e| format!("{e:#}"))?;
    write_atomic(&folder.join("engagement.json"), serde_json::to_vec_pretty(&engagement_doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;
    write_atomic(&folder.join("ENGAGEMENT.md"), engagement_markdown(&engagement_doc).as_bytes()).map_err(|e| format!("{e:#}"))?;
    write_atomic(&folder.join("ways.json"), serde_json::to_vec_pretty(&ways_doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;
    write_atomic(&folder.join("WAYS.md"), ways_markdown(&ways_doc).as_bytes()).map_err(|e| format!("{e:#}"))?;
    // 1c. Read .ionity.ai folder notes and write their breadcrumbs for semantic indexing.
    write_atomic(&folder.join("BREADCRUMBS.md"), breadcrumb_md.as_bytes()).map_err(|e| format!("{e:#}"))?;
    write_atomic(&folder.join("breadcrumbs.json"), serde_json::to_vec_pretty(&breadcrumb_doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;

    // 2. All memories as readable JSON.
    let memory_items: Vec<Value> = vault
        .memories
        .iter()
        .map(|m| {
            json!({
                "id": m.id,
                "title": m.title,
                "content": m.content,
                "tags": m.tags,
                "links": m.links,
                "related_paths": m.related_paths,
                "workspace_path": m.workspace_path,
                "source": m.source,
                "created_at": m.created_at,
                "updated_at": m.updated_at,
                "embed_engine": m.embed_engine,
                "vector_dim": if !m.embedding.is_empty() { m.embedding.len() } else { m.local_embedding.len() },
            })
        })
        .collect();
    let memories_doc = json!({
        "format": "ionity-ai-memory/1",
        "generated_at": generated_at,
        "workspace": workspace.as_ref().map(|p| display_path(p)).unwrap_or_default(),
        "count": memory_items.len(),
        "memories": memory_items,
    });
    write_atomic(&folder.join("memories.json"), serde_json::to_vec_pretty(&memories_doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;

    // 3. Vector records: every memory + indexed chunks (up to 2500 chunk vectors).
    let mut vectors_text = String::new();
    let mut vector_count = 0usize;
    let mut vector_dim = 0usize;
    let mut vector_engine = String::new();
    for m in &vault.memories {
        let (vector, engine) = if !m.embedding.is_empty() {
            (&m.embedding, if m.embed_engine.is_empty() { settings.embedding.engine.as_str() } else { m.embed_engine.as_str() })
        } else {
            (&m.local_embedding, "local-concept-hash")
        };
        if vector.is_empty() { continue; }
        if vector_engine.is_empty() { vector_engine = engine.to_string(); }
        vector_dim = vector_dim.max(vector.len());
        vectors_text.push_str(&serde_json::to_string(&json!({
            "id": m.id, "kind": "memory", "title": m.title, "workspace": m.workspace_path,
            "tags": m.tags, "engine": engine, "dim": vector.len(), "vector": vector
        })).map_err(|e| format!("{e}"))?);
        vectors_text.push('\n');
        vector_count += 1;
    }
    for c in vault.chunks.iter().take(2500) {
        let vector = if !c.embedding.is_empty() { &c.embedding } else { &c.local_embedding };
        if vector.is_empty() { continue; }
        vector_dim = vector_dim.max(vector.len());
        vectors_text.push_str(&serde_json::to_string(&json!({
            "id": c.id, "kind": "chunk", "title": c.rel_path, "path": display_path(&Path::new(&c.workspace_path).join(&c.rel_path)),
            "workspace": c.workspace_path, "folder": c.folder, "engine": c.embed_engine, "dim": vector.len(), "vector": vector
        })).map_err(|e| format!("{e}"))?);
        vectors_text.push('\n');
        vector_count += 1;
    }
    write_atomic(&folder.join("vectors.jsonl"), vectors_text.as_bytes()).map_err(|e| format!("{e:#}"))?;
    let vectors_summary = json!({
        "format": "ionity-ai-vectors/1",
        "generated_at": generated_at,
        "count": vector_count,
        "memories": vault.memories.len(),
        "chunks_indexed": vault.chunks.len().min(2500),
        "dim": vector_dim,
        "engine": if vector_engine.is_empty() { settings.embedding.engine.clone() } else { vector_engine.clone() },
        "file": "vectors.jsonl",
        "note": "One JSON object per line: id, kind, title, path, tags, engine, dim, vector (float array)."
    });
    write_atomic(&folder.join("vectors.json"), serde_json::to_vec_pretty(&vectors_summary).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;

    // 4. Segmented memory frames: package memories, recent chat turns, artifacts and learned examples.
    let mut frame_items: Vec<Value> = Vec::new();
    for m in vault.memories.iter().rev().take(80) {
        frame_items.push(json!({
            "kind": "memory", "ref": format!("memory:{}", m.id), "title": m.title,
            "text": truncate_chars(&m.content, 1800), "tags": m.tags, "updated_at": m.updated_at
        }));
    }
    let mut turns = 0usize;
    for chat in vault.chats.iter().rev() {
        for msg in chat.messages.iter().rev() {
            if turns >= 60 { break; }
            if msg.role != "assistant" && msg.role != "user" { continue; }
            let mut item = json!({
                "kind": "chat", "ref": format!("chat:{}#{}", chat.id, msg.id), "title": chat.title,
                "role": msg.role, "mode": msg.mode, "text": truncate_chars(&msg.content, 1200), "created_at": msg.created_at
            });
            if !msg.citations.is_empty() {
                item["citations"] = json!(msg.citations.iter().map(|c| json!({"label": c.label, "title": c.title, "path": c.path})).collect::<Vec<_>>());
            }
            if !msg.tools.is_empty() {
                item["artifacts"] = json!(msg.tools.iter().filter_map(|t| t.path.clone().or_else(|| t.abs_path.clone())).collect::<Vec<_>>());
            }
            frame_items.push(item);
            turns += 1;
            if turns >= 60 { break; }
        }
    }
    for ex in vault.ml.examples.iter().rev().take(12) {
        frame_items.push(json!({
            "kind": "learning_example", "ref": format!("ml:{}", ex.id), "title": truncate_chars(&ex.prompt, 90),
            "rating": ex.rating, "text": truncate_chars(&ex.answer, 900), "note": ex.note
        }));
    }
    let frame_size = 12usize;
    let segments: Vec<&[Value]> = if frame_items.is_empty() { Vec::new() } else { frame_items.chunks(frame_size).collect() };
    if frames_dir.exists() {
        let _ = fs::remove_dir_all(&frames_dir);
    }
    fs::create_dir_all(&frames_dir).map_err(|e| format!("Could not create frames folder: {e}"))?;
    let mut frame_files: Vec<String> = Vec::new();
    for (idx, seg) in segments.iter().enumerate() {
        let n = idx + 1;
        let frame_id = format!("frame-{n:04}");
        let refs: Vec<String> = seg.iter().filter_map(|it| it.get("ref").and_then(|v| v.as_str()).map(String::from)).collect();
        let doc = json!({
            "format": "ionity-frame/1",
            "frame_id": frame_id,
            "index": n,
            "generated_at": generated_at,
            "workspace": workspace.as_ref().map(|p| display_path(p)).unwrap_or_default(),
            "item_count": seg.len(),
            "refs": refs,
            "items": seg,
        });
        let json_name = format!("frames/{frame_id}.json");
        let md_name = format!("frames/{frame_id}.md");
        write_atomic(&frames_dir.join(format!("{frame_id}.json")), serde_json::to_vec_pretty(&doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;
        let mut md = String::new();
        md.push_str(&format!("# AI Memory Frame {n:04}\n\n- Generated: {generated_at}\n- Segment: {n} of {}\n- Items: {}\n\n", segments.len(), seg.len()));
        for item in seg.iter() {
            let kind = item.get("kind").and_then(|v| v.as_str()).unwrap_or("item");
            let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("(untitled)");
            md.push_str(&format!("## [{kind}] {title}\n\n"));
            if let Some(role) = item.get("role").and_then(|v| v.as_str()) {
                md.push_str(&format!("Role: {role}\n\n"));
            }
            if let Some(tags) = item.get("tags").and_then(|v| v.as_array()) {
                let tag_text: Vec<String> = tags.iter().filter_map(|t| t.as_str().map(String::from)).collect();
                if !tag_text.is_empty() { md.push_str(&format!("Tags: {}\n\n", tag_text.join(", "))); }
            }
            if let Some(text) = item.get("text").and_then(|v| v.as_str()) {
                md.push_str(text.trim());
                md.push_str("\n\n");
            }
            if let Some(artifacts) = item.get("artifacts").and_then(|v| v.as_array()) {
                let list: Vec<String> = artifacts.iter().filter_map(|a| a.as_str().map(String::from)).collect();
                if !list.is_empty() { md.push_str(&format!("Files: {}\n\n", list.join(", "))); }
            }
        }
        md.push_str("---\nPolicy 986 AED · Ionity Fusion AI memory frame. Secrets are never written to frames; attachments are referenced by id/path only.\n");
        write_atomic(&frames_dir.join(format!("{frame_id}.md")), md.as_bytes()).map_err(|e| format!("{e:#}"))?;
        frame_files.push(json_name);
        frame_files.push(md_name);
    }
    let frames = segments.len();
    report.frames = frames;

    // 5. README + INDEX manifest.
    let readme = format!(
        "# AEDi — local AI memory, semantic index & folder breadcrumbs\n\nGenerated by Ionity Fusion (Policy 986 AED). **This folder is LOCAL to this PC** — it is written, indexed and used on-device so AEDi's learning state, vector memory, user profile, engagement, working ways, folder `.ionity.ai` breadcrumbs and segmented memory frames live with the project. Nothing here is telemetry or uploaded.\n\n- `README.md` — this memory guide\n- `BREADCRUMBS.md` / `breadcrumbs.json` — breadcrumbs read from every `.ionity.ai` folder note in the active project for semantic indexing\n- `dataset.jsonl` — stripped feedback examples\n- `model.json` / `preferences.json` — online retrieval weights and preferences\n- `profile.json` / `USER_PROFILE.md` — living user profile (identity, communication, focus areas, do/don't rules, preferred sources)\n- `engagement.json` / `ENGAGEMENT.md` — local engagement snapshot (score, streak, turns, tools, feedback, automations, next best actions)\n- `ways.json` / `WAYS.md` — working ways, playbook and agent directives injected into prompts\n- `memories.json` — all memories ({memories}), including auto-synced profile/ways/engagement memories\n- `vectors.jsonl` / `vectors.json` — vector records for memories + indexed chunks ({vectors} vectors, dim {dim}) — the semantic index\n- `frames/` — segmented AI memory frames ({frames} frames of up to 12 items)\n- `INDEX.json` — manifest, counts and content signature\n\nFusion refreshes this folder when learning, memory, notes or usage changes (and at least every 30 seconds while unlocked). The OpenCode agent may also read and write files in this folder. The workspace RAG index includes this README, the profile/ways/engagement Markdown and `BREADCRUMBS.md`; bulky vector/JSONL dumps stay out of citations. Personal data stays local; no telemetry leaves the PC.\n",
        memories = vault.memories.len(),
        vectors = vector_count,
        dim = vector_dim,
        frames = frames,
    );
    write_atomic(&folder.join("README.md"), readme.as_bytes()).map_err(|e| format!("{e:#}"))?;
    let mut files = vec![
        "dataset.jsonl".to_string(), "model.json".to_string(), "preferences.json".to_string(),
        "profile.json".to_string(), "USER_PROFILE.md".to_string(),
        "engagement.json".to_string(), "ENGAGEMENT.md".to_string(),
        "ways.json".to_string(), "WAYS.md".to_string(),
        "memories.json".to_string(), "vectors.jsonl".to_string(), "vectors.json".to_string(),
        "README.md".to_string(), "BREADCRUMBS.md".to_string(), "breadcrumbs.json".to_string(), "INDEX.json".to_string(),
    ];
    files.extend(frame_files);
    let index_doc = json!({
        "format": AEDI_INDEX_FORMAT,
        "local": true,
        "signature": signature,
        "generated_at": generated_at,
        "workspace": workspace.as_ref().map(|p| display_path(p)).unwrap_or_default(),
        "folder": display_path(&folder),
        "policy": "Policy 986 AED · Ionity Fusion",
        "counts": {
            "vectors": vector_count,
            "memories": vault.memories.len(),
            "chunks": vault.chunks.len(),
            "frames": frames,
            "examples": vault.ml.examples.len(),
            "dim": vector_dim,
            "breadcrumbs": breadcrumb_count,
        },
        "vector_engine": if vector_engine.is_empty() { settings.embedding.engine.clone() } else { vector_engine.clone() },
        "files": files,
    });
    write_atomic(&index_path, serde_json::to_vec_pretty(&index_doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;
    report.vectors = vector_count;
    report.files = files.clone();
    let _ = vectors_summary;

    // 6. Append an AI log entry to the AEDi folder's own .ionity.ai and the workspace root note.
    let actor = notes::actor_from_settings(&settings);
    let summary = format!("{vector_count} vectors · {} memories · {frames} segmented frames · {} chunks", vault.memories.len(), vault.chunks.len());
    let details = format!("AEDi folder written: {}\nVectors: {vector_count} (dim {vector_dim}, engine {})\nMemories: {}\nChunks indexed: {}\nFrames: {frames} (frames/frame-0001…)\nFiles: {} entries in INDEX.json\n\nThis folder is AI-writable and indexed; the agent can add notes or frames under AEDi/ and Fusion will re-index them.", display_path(&folder), if vector_engine.is_empty() { settings.embedding.engine.clone() } else { vector_engine.clone() }, vault.memories.len(), vault.chunks.len().min(2500), files.len());
    let _ = notes::append_entry(&folder, workspace.as_deref().unwrap_or(&folder), &actor, NoteInput::new("aedi", "AEDi folder updated", &summary, &details).with_files(vec!["INDEX.json".into(), "README.md".into(), "BREADCRUMBS.md".into(), "vectors.jsonl".into(), "frames/".into()]).with_tags(vec!["aedi".into(), "vectors".into(), "frames".into(), "memory".into(), "breadcrumbs".into()]));

    // 7. Index the folder when a workspace is open, so the new AEDi memory notes/breadcrumbs are searchable.
    if let Some(ws) = &workspace {
        match crate::indexer::index_workspace(state, ws) {
            Ok(report_idx) => {
                report.indexed = true;
                report.message = format!("AEDi folder written to {} · {vector_count} vectors · {} memories · {frames} frames · indexed {} files ({} chunks).", display_path(&folder), vault.memories.len(), report_idx.files_scanned, report_idx.chunks);
            }
            Err(err) => {
                report.message = format!("AEDi folder written to {} · {vector_count} vectors · {frames} frames, but indexing failed: {err:#}", display_path(&folder));
            }
        }
        // Indexing creates folder notes for any new folders and adds the readable AEDi docs to the
        // vault. Re-read .ionity.ai breadcrumbs afterwards (a scan may have just created folder
        // notes), refresh BREADCRUMBS.md/breadcrumbs.json and index once more if they changed. Then
        // re-stamp INDEX.json with the post-index signature so the next 30-second tick skips.
        let (md2, doc2, count2) = collect_aedi_breadcrumbs(Some(ws), ws);
        let sig2 = hex::encode(Sha256::digest(md2.as_bytes()));
        if sig2 != breadcrumb_sig {
            let _ = write_atomic(&folder.join("BREADCRUMBS.md"), md2.as_bytes());
            if let Ok(bytes) = serde_json::to_vec_pretty(&doc2) {
                let _ = write_atomic(&folder.join("breadcrumbs.json"), &bytes);
            }
            let _ = crate::indexer::index_workspace(state, ws);
        }
        let (md_final, _doc_final, count_final) = collect_aedi_breadcrumbs(Some(ws), ws);
        let bsig_final = hex::encode(Sha256::digest(md_final.as_bytes()));
        let final_sig = publish_signature(state, workspace.as_deref(), &bsig_final, count_final);
        if final_sig != signature {
            if let Ok(existing_text) = fs::read_to_string(&index_path) {
                if let Ok(mut updated) = serde_json::from_str::<Value>(&existing_text) {
                    updated["signature"] = json!(final_sig);
                    updated["counts"]["breadcrumbs"] = json!(count_final);
                    if let Ok(chunks_now) = state.vault_read(|v| Ok(v.chunks.len())) {
                        updated["counts"]["chunks"] = json!(chunks_now);
                    }
                    let bytes = serde_json::to_vec_pretty(&updated).unwrap_or_default();
                    let _ = write_atomic(&index_path, &bytes);
                }
            }
        }
    } else {
        report.message = format!("AEDi folder written to {} · {vector_count} vectors · {} memories · {frames} frames. Open a folder to index it in the workspace and .ionity.ai.", display_path(&folder), vault.memories.len());
    }
    record_ml_activity(state, &summary);
    Ok(report)
}

fn record_ml_activity(state: &AppState, summary: &str) {
    // Best-effort activity entry; ignore errors when locked.
    let _ = state.vault_write(|vault, _| {
        let actor = notes::actor_from_settings(&state.load_settings());
        let ws = state.load_settings().active_workspace;
        crate::state::push_activity(vault, "aedi", "AEDi folder synced", summary, ws.as_deref(), Some(actor));
        Ok(())
    });
}

#[tauri::command]
pub async fn publish_ml_folder(state: State<'_, AppState>) -> Result<MlFolderReport, String> {
    publish_ml_folder_inner(&state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stripping_removes_secrets_and_emails() {
        let raw = "Use sk-ant-abc1234567890 and AIzaSyA1234567890abcdefghij with gh p_1234567890abcdef, contact johan@example.com, Authorization: Bearer abcdef1234567890xyz";
        let clean = strip_sensitive(raw);
        assert!(!clean.contains("sk-ant-abc1234567890"));
        assert!(!clean.contains("AIzaSyA1234567890"));
        assert!(!clean.contains("johan@example.com"));
        assert!(!clean.contains("abcdef1234567890xyz"));
        assert!(clean.contains("[redacted-key]"));
        assert!(clean.contains("[email]"));
    }

    #[test]
    fn initial_weights_default_to_classic_blend() {
        let fresh = MlState::default();
        assert_eq!(effective_weights(&fresh), (0.62, 0.38, 0.06));
        let tuned = MlState { version: 1, vector_weight: 0.64, keyword_weight: 0.36, memory_boost: 0.07, ..Default::default() };
        assert_eq!(effective_weights(&tuned), (0.64, 0.36, 0.07));
        // One helpful rating from the default blend moves weights slightly toward vectors, not to the clamp.
        let mut ml = MlState { version: 1, vector_weight: 0.62, keyword_weight: 0.38, memory_boost: 0.06, ..Default::default() };
        ml.vector_weight = clamp(ml.vector_weight + 0.006 * 1.0 * 2.0f32.min(3.0), 0.45, 0.78);
        ml.keyword_weight = clamp(1.0 - ml.vector_weight, 0.22, 0.55);
        let sum = ml.vector_weight + ml.keyword_weight;
        ml.vector_weight /= sum;
        ml.keyword_weight /= sum;
        assert!(ml.vector_weight > 0.62 && ml.vector_weight < 0.65);
    }

    #[test]
    fn learning_summary_mentions_weights_and_examples() {
        let ml = MlState { version: 1, feedback_up: 2, feedback_down: 1, vector_weight: 0.64, keyword_weight: 0.36, memory_boost: 0.07, updated_at: "now".into(), ..Default::default() };
        let summary = learning_summary(&ml);
        assert!(summary.contains("2 helpful"));
        assert!(summary.contains("1 not helpful"));
        assert!(summary.contains("64% vector"));
    }
}


#[cfg(test)]
mod folder_tests {
    use super::*;
    use crate::util::{short_id, write_atomic};

    fn setup_workspace() -> (AppState, PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("ionity-fusion-aedi-test-{}", short_id()));
        let appdata = base.join("appdata");
        let workspace = base.join("workspace");
        fs::create_dir_all(workspace.join("src")).unwrap();
        fs::create_dir_all(&appdata).unwrap();
        fs::write(workspace.join("src").join("main.rs"), "fn main() { println!(\"hello\"); }\n").unwrap();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let state = AppState::new(appdata, resources).unwrap();
        let (cipher, bytes) = crate::crypto::create_vault(&VaultData::default(), "test-passphrase-123").unwrap();
        let _ = cipher;
        write_atomic(&state.vault_path(), &bytes).unwrap();
        state.unlock_with_password("test-passphrase-123").unwrap();
        state.update_settings(|s| s.active_workspace = Some(display_path(&workspace))).unwrap();
        (state, workspace, base)
    }

    #[test]
    fn legacy_ml_folder_migrates_to_local_aedi_folder() {
        let base = std::env::temp_dir().join(format!("ionity-fusion-aedi-migrate-{}", short_id()));
        let old = base.join("ml");
        fs::create_dir_all(&old).unwrap();
        fs::write(old.join("legacy.txt"), "old").unwrap();
        let migrated = migrate_legacy_dir(&base);
        assert!(migrated.ends_with("AEDi"));
        assert!(migrated.join("legacy.txt").is_file());
        assert!(!base.join("ml").exists());
        // A leftover generated legacy duplicate is removed; an unrelated user folder is not.
        let dup = base.join("ml");
        fs::create_dir_all(&dup).unwrap();
        fs::write(dup.join("INDEX.json"), r#"{"format":"ionity-ml-folder/1"}"#).unwrap();
        let _ = migrate_legacy_dir(&base);
        assert!(!dup.exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn publish_writes_local_aedi_memory_breadcrumbs_and_semantic_index() {
        let (state, workspace, base) = setup_workspace();
        let actor = state.actor();
        // Write a real .ionity.ai folder note with a breadcrumb entry AEDi should read.
        crate::notes::append_entry(
            &workspace,
            &workspace,
            &actor,
            crate::notes::NoteInput::new("test", "Workspace note breadcrumb", "A breadcrumb the AEDi folder must read for indexing.", "details"),
        ).unwrap();
        let first = publish_ml_folder_inner(&state).unwrap();
        assert!(!first.skipped);
        let folder = workspace.join("AEDi");
        assert_eq!(PathBuf::from(&first.folder), folder);
        assert!(!workspace.join("ml").exists(), "legacy ml folder should not be created");
        for name in [
            "README.md", "BREADCRUMBS.md", "breadcrumbs.json", "INDEX.json", "vectors.json", "vectors.jsonl",
            "memories.json", "dataset.jsonl", "model.json", "preferences.json", "profile.json", "USER_PROFILE.md",
            "engagement.json", "ENGAGEMENT.md", "ways.json", "WAYS.md", "frames",
        ] {
            assert!(folder.join(name).exists(), "missing {name} in local AEDi folder");
        }
        let crumbs = fs::read_to_string(folder.join("BREADCRUMBS.md")).unwrap();
        assert!(crumbs.contains("Workspace note breadcrumb"), "breadcrumbs must be read from .ionity.ai files");
        let index: Value = serde_json::from_str(&fs::read_to_string(folder.join("INDEX.json")).unwrap()).unwrap();
        assert_eq!(index["format"], AEDI_INDEX_FORMAT);
        assert_eq!(index["local"], true);
        assert!(index["counts"]["breadcrumbs"].as_u64().unwrap_or(0) >= 1);
        assert!(index["files"].as_array().unwrap().iter().any(|v| v == "BREADCRUMBS.md"));
        let readme = fs::read_to_string(folder.join("README.md")).unwrap();
        assert!(readme.contains("LOCAL") && readme.contains("BREADCRUMBS.md") && readme.contains("semantic"));
        // Second publish is skipped (signature includes the breadcrumb content).
        let second = publish_ml_folder_inner(&state).unwrap();
        assert!(second.skipped);
        // The RAG index reads the readable AEDi memory docs but skips bulky machine dumps.
        let report = crate::indexer::index_workspace(&state, &workspace).unwrap();
        assert!(report.files_scanned >= 2);
        let files = state.vault_read(|v| Ok(v.files.iter().filter(|f| f.workspace_id == crate::util::workspace_id_for(&workspace)).map(|f| f.rel_path.clone()).collect::<Vec<_>>())).unwrap();
        assert!(files.iter().any(|p| p == "AEDi/BREADCRUMBS.md"));
        assert!(files.iter().any(|p| p == "AEDi/README.md"));
        assert!(!files.iter().any(|p| p == "AEDi/vectors.jsonl" || p == "AEDi/breadcrumbs.json" || p == "AEDi/dataset.jsonl"));
        let _ = fs::remove_dir_all(&base);
    }
}

#[cfg(test)]
mod insight_tests {
    use super::*;

    #[test]
    fn insights_learn_profile_rules_and_engagement() {
        let mut vault = VaultData::default();
        let mut memory = Memory::default();
        memory.id = "m-test".into();
        memory.title = "Client communication preference".into();
        memory.content = "Always use concise summaries in English with ZAR amounts. Never publish without written approval from the client.".into();
        memory.tags = vec!["client".into(), "preference".into()];
        vault.memories.push(memory);
        let mut chat = ChatSession::default();
        chat.id = "c-test".into();
        let mut msg = ChatMessage::default();
        msg.role = "user".into();
        msg.mode = "answer".into();
        chat.messages.push(msg);
        vault.chats.push(chat);
        let settings = Settings::default();
        let (profile, engagement, ways) = build_insights(&vault, &settings, None, "2026-12-21T00:00:00Z");
        assert!(profile["communication"]["tone"].as_str().unwrap_or("").contains("concise"));
        assert!(profile["communication"]["language"].as_str().unwrap_or("").contains("English"));
        assert_eq!(profile["communication"]["currency"], "ZAR");
        assert!(!profile["rules"]["do"].as_array().map(|a| a.is_empty()).unwrap_or(true));
        assert!(!profile["rules"]["dont"].as_array().map(|a| a.is_empty()).unwrap_or(true));
        assert!(engagement["score"].as_u64().unwrap_or(0) > 0);
        assert!(!ways["agent_directives"].as_array().map(|a| a.is_empty()).unwrap_or(true));
        let block = insight_prompt_block(&vault, &settings, None);
        assert!(block.contains("User profile") && block.contains("AEDi/ways.json"));
    }
}
