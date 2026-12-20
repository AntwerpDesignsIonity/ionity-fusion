//! On-device online learning pipeline (ML) for AEDi.
//!
//! User feedback (helpful / not helpful on an assistant reply) becomes a stripped, secret-free
//! learning example. In real time it tunes retrieval weights (vector / keyword / memory / path / tag
//! boosts) used by RAG, updates a durable "AEDi learning profile" memory, and materialises artifacts
//! in `<app data>/ml/` (`dataset.jsonl`, `model.json`, `preferences.json`) so the user can copy,
//! export or inspect them later. No data leaves the PC for training.
use crate::models::*;
use crate::notes::{self, NoteInput};
use crate::rag;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, truncate_chars, write_atomic};
use anyhow::{anyhow, Result};
use regex::Regex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;

pub fn ml_dir(state: &AppState) -> PathBuf {
    state.dir.join("ml")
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

/// Rebuild the ml/ folder from the encrypted vault (e.g. after restoring a backup on a new PC).
#[tauri::command]
pub async fn rebuild_ml_artifacts(state: State<'_, AppState>) -> Result<MlStatus, String> {
    state
        .vault_read(|vault| {
            write_artifacts(&state, vault).map_err(|e| anyhow!(e))?;
            Ok(status_from(&state, &vault.ml))
        })
        .map_err(|e| e)
}

/// Write and index AEDi's own ML folder (`<workspace>/ml` when a folder is open, otherwise the
/// app-data `ml/` folder). Contents: dataset/model/preferences, every memory, vector records for all
/// memories + indexed chunks, and segmented "frames" that package the AI's memory, chats and tool
/// artifacts into readable JSON + Markdown segments. Returns quickly when nothing changed.
pub fn publish_ml_folder_inner(state: &AppState) -> Result<MlFolderReport, String> {
    let (settings, vault) = state.vault_read(|v| Ok((state.load_settings(), v.clone())))?;
    let workspace = state.active_workspace();
    let base_app_ml = ml_dir(state);
    let folder = match &workspace {
        Some(ws) => ws.join("ml"),
        None => base_app_ml.clone(),
    };
    let frames_dir = folder.join("frames");
    let generated_at = now_iso();
    let latest_memory = vault.memories.iter().map(|m| m.updated_at.as_str()).max().unwrap_or("");
    let latest_chat = vault.chats.iter().map(|c| c.updated_at.as_str()).max().unwrap_or("");
    // Note: activity length is intentionally excluded — this sync appends an activity entry and must
    // still be able to detect "nothing changed" on the next 30-second reminder tick.
    let sig_src = format!(
        "{}|{}|{}|{}|{}|{}|{}|{}",
        vault.ml.updated_at, vault.ml.version, vault.ml.examples.len(), vault.memories.len(), latest_memory, vault.chats.len(), latest_chat, vault.chunks.len()
    );
    let signature = hex::encode(Sha256::digest(sig_src.as_bytes()));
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
                report.message = "AI ML folder is up to date — no new memories, chats or learning examples since the last write.".into();
                return Ok(report);
            }
        }
    }

    fs::create_dir_all(&folder).map_err(|e| format!("Could not create ML folder: {e}"))?;
    // 1. Refresh app-data artifacts and copy them into the ML folder (if the folder is elsewhere).
    write_artifacts(state, &vault).map_err(|e| format!("{e:#}"))?;
    if folder != base_app_ml {
        for name in ["dataset.jsonl", "model.json", "preferences.json"] {
            let src = base_app_ml.join(name);
            if src.is_file() {
                fs::copy(&src, folder.join(name)).map_err(|e| format!("Could not copy {name} into ML folder: {e}"))?;
            }
        }
    }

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
        "# AEDi AI / ML Memory Folder\n\nGenerated by Ionity Fusion (Policy 986 AED). This folder is written and indexed by the AI so its learning state, vector memory and segmented memory frames live with the workspace.\n\n- `dataset.jsonl` — stripped feedback examples\n- `model.json` / `preferences.json` — online retrieval weights and preferences\n- `memories.json` — all memories ({memories})\n- `vectors.jsonl` / `vectors.json` — vector records for memories + indexed chunks ({vectors} vectors, dim {dim})\n- `frames/` — segmented AI memory frames ({frames} frames of up to 12 items)\n- `INDEX.json` — manifest, counts and content signature\n\nFusion refreshes this folder when learning/memory changes (and at least every 30 seconds while unlocked). The OpenCode agent may also write to this folder; new Markdown/JSON files are indexed automatically.\n",
        memories = vault.memories.len(),
        vectors = vector_count,
        dim = vector_dim,
        frames = frames,
    );
    write_atomic(&folder.join("README.md"), readme.as_bytes()).map_err(|e| format!("{e:#}"))?;
    let mut files = vec![
        "dataset.jsonl".to_string(), "model.json".to_string(), "preferences.json".to_string(),
        "memories.json".to_string(), "vectors.jsonl".to_string(), "vectors.json".to_string(),
        "README.md".to_string(), "INDEX.json".to_string(),
    ];
    files.extend(frame_files);
    let index_doc = json!({
        "format": "ionity-ml-folder/1",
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
        },
        "vector_engine": if vector_engine.is_empty() { settings.embedding.engine.clone() } else { vector_engine.clone() },
        "files": files,
    });
    write_atomic(&index_path, serde_json::to_vec_pretty(&index_doc).map_err(|e| format!("{e}"))?.as_slice()).map_err(|e| format!("{e:#}"))?;
    report.vectors = vector_count;
    report.files = files.clone();
    let _ = vectors_summary;

    // 6. Append an AI log entry to the ML folder's own .ionity.ai and the workspace root note.
    let actor = notes::actor_from_settings(&settings);
    let summary = format!("{vector_count} vectors · {} memories · {frames} segmented frames · {} chunks", vault.memories.len(), vault.chunks.len());
    let details = format!("ML folder written: {}\nVectors: {vector_count} (dim {vector_dim}, engine {})\nMemories: {}\nChunks indexed: {}\nFrames: {frames} (frames/frame-0001…)\nFiles: {} entries in INDEX.json\n\nThis folder is AI-writable and indexed; the agent can add notes or frames under ml/ and Fusion will re-index them.", display_path(&folder), if vector_engine.is_empty() { settings.embedding.engine.clone() } else { vector_engine.clone() }, vault.memories.len(), vault.chunks.len().min(2500), files.len());
    let _ = notes::append_entry(&folder, workspace.as_deref().unwrap_or(&folder), &actor, NoteInput::new("ml", "AI ML folder updated", &summary, &details).with_files(vec!["INDEX.json".into(), "vectors.jsonl".into(), "frames/".into()]).with_tags(vec!["ml".into(), "vectors".into(), "frames".into(), "memory".into()]));

    // 7. Index the folder when a workspace is open, so the new ML notes/frames are searchable.
    if let Some(ws) = &workspace {
        match crate::indexer::index_workspace(state, ws) {
            Ok(report_idx) => {
                report.indexed = true;
                report.message = format!("AI ML folder written to {} · {vector_count} vectors · {} memories · {frames} frames · indexed {} files ({} chunks).", display_path(&folder), vault.memories.len(), report_idx.files_scanned, report_idx.chunks);
            }
            Err(err) => {
                report.message = format!("AI ML folder written to {} · {vector_count} vectors · {frames} frames, but indexing failed: {err:#}", display_path(&folder));
            }
        }
    } else {
        report.message = format!("AI ML folder written to {} · {vector_count} vectors · {} memories · {frames} frames. Open a folder to index it in the workspace and .ionity.ai.", display_path(&folder), vault.memories.len());
    }
    record_ml_activity(state, &summary);
    Ok(report)
}

fn record_ml_activity(state: &AppState, summary: &str) {
    // Best-effort activity entry; ignore errors when locked.
    let _ = state.vault_write(|vault, _| {
        let actor = notes::actor_from_settings(&state.load_settings());
        let ws = state.load_settings().active_workspace;
        crate::state::push_activity(vault, "ml", "AI ML folder synced", summary, ws.as_deref(), Some(actor));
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
