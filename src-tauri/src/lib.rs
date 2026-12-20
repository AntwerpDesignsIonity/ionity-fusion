mod aedi;
mod ai;
mod cloud;
mod crypto;
mod indexer;
mod ionity_index;
mod mcp;
mod ml;
mod models;
mod notes;
mod opencode;
mod providers;
mod rag;
mod skills;
mod state;
mod util;

use crate::models::*;
use crate::notes::NoteInput;
use crate::state::{ensure_device_metadata, push_activity, AppState, Session};
use crate::util::{display_path, escape_html, new_id, now_iso, sha256_hex_bytes, sha256_hex_str, truncate_chars, workspace_id_for, write_atomic};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;
use walkdir::WalkDir;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

pub(crate) fn log_to_active_note(state: &AppState, kind: &str, title: &str, summary: &str, details: &str, tags: Vec<String>) {
    let Some(ws) = state.active_workspace() else { return };
    let actor = state.actor();
    if let Err(err) = notes::append_entry(&ws, &ws, &actor, NoteInput::new(kind, title, summary, details).with_tags(tags)) {
        eprintln!("[ionity-fusion] could not append to .ionity.ai: {err:#}");
    }
}

fn touch_recent(settings: &mut Settings, root: &Path) -> RecentWorkspace {
    let ws_id = workspace_id_for(root);
    let ws_disp = display_path(root);
    let now = now_iso();
    let name = root.file_name().and_then(|n| n.to_str()).unwrap_or("Workspace").to_string();
    if let Some(existing) = settings.recent_workspaces.iter_mut().find(|w| w.workspace_id == ws_id) {
        existing.last_opened = now;
        existing.path = ws_disp.clone();
        existing.name = name.clone();
        existing.note_path = display_path(&root.join(".ionity.ai"));
        return existing.clone();
    }
    let recent = RecentWorkspace {
        path: ws_disp.clone(),
        name,
        workspace_id: ws_id,
        last_opened: now,
        files_indexed: 0,
        chunks: 0,
        last_indexed: None,
        note_path: display_path(&root.join(".ionity.ai")),
    };
    settings.recent_workspaces.insert(0, recent.clone());
    recent
}

fn workspace_summary(state: &AppState, root: &Path) -> Result<WorkspaceSummary, String> {
    let canonical = fs::canonicalize(root).map_err(|e| format!("Workspace not found: {e}"))?;
    let ws_id = workspace_id_for(&canonical);
    let note_path = canonical.join(notes::NOTE_FILE_NAME);
    let note = if note_path.is_file() { notes::read_note_at(&canonical).ok() } else { None };
    let (files_indexed, chunks, last_indexed) = state
        .vault_read(|v| {
            let files: Vec<&IndexedFile> = v.files.iter().filter(|f| f.workspace_id == ws_id).collect();
            let last = files.iter().map(|f| f.indexed_at.clone()).max();
            let chunks = v.chunks.iter().filter(|c| c.workspace_id == ws_id).count();
            Ok((files.len(), chunks, last))
        })
        .unwrap_or((0, 0, None));
    Ok(WorkspaceSummary {
        path: display_path(&canonical),
        name: canonical.file_name().and_then(|n| n.to_str()).unwrap_or("Workspace").to_string(),
        workspace_id: ws_id,
        note_path: display_path(&note_path),
        files_indexed,
        files_total: files_indexed,
        chunks,
        last_indexed,
        note,
    })
}

fn active_or_given(state: &AppState, path: Option<String>) -> Result<PathBuf, String> {
    if let Some(p) = path.filter(|p| !p.trim().is_empty()) {
        return fs::canonicalize(&p).map_err(|e| format!("Folder not found: {e}"));
    }
    state.active_workspace().ok_or_else(|| "No workspace is open yet. Open a folder to begin.".to_string())
}

fn ensure_extension(path: &str, ext: &str) -> PathBuf {
    let p = PathBuf::from(path);
    match p.extension().and_then(|e| e.to_str()) {
        Some(existing) if existing.eq_ignore_ascii_case(ext) => p,
        _ => {
            let mut name = p.file_name().map(|n| n.to_os_string()).unwrap_or_default();
            name.push(".");
            name.push(ext);
            p.with_file_name(name)
        }
    }
}

// ---------------------------------------------------------------------------
// Input payloads
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
struct PreferencesInput {
    theme: Option<String>,
    notes_per_folder: Option<bool>,
    auto_index: Option<bool>,
    auto_connect_mcp: Option<bool>,
    auto_approve_agent: Option<bool>,
    geo_consent: Option<bool>,
    aedi_auto_review: Option<bool>,
    aedi_auto_enrich: Option<bool>,
    aedi_runs_per_hour: Option<u32>,
    agent_permission_mode: Option<String>,
    agent_read_downloads: Option<bool>,
}

#[derive(Deserialize)]
struct AiSettingsInput {
    provider_style: String,
    base_url: String,
    model: String,
    api_key: Option<String>,
    clear_api_key: Option<bool>,
    embedding_engine: String,
    ollama_url: String,
    ollama_model: String,
    agent_model: Option<String>,
}

#[derive(Deserialize)]
struct MemoryInput {
    id: Option<String>,
    title: String,
    content: String,
    tags: Option<Vec<String>>,
    links: Option<Vec<String>>,
    related_paths: Option<Vec<String>>,
    workspace_path: Option<String>,
}

#[derive(Serialize)]
struct SkillDetail {
    record: SkillRecord,
    instructions: String,
}

// ---------------------------------------------------------------------------
// Bootstrap, vault and security commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn get_bootstrap(state: State<'_, AppState>) -> Bootstrap {
    state.bootstrap()
}

#[tauri::command]
async fn initialize_vault(state: State<'_, AppState>, password: String, accept_legal: bool, geo_consent: bool) -> Result<Bootstrap, String> {
    if state.vault_path().exists() {
        return Err("A vault already exists. Unlock it instead of creating a new one.".into());
    }
    if !accept_legal {
        return Err("You must accept the Ionity Fusion EULA, Policy 986 AED and Licence AED 900 to continue.".into());
    }
    if password.chars().count() < 8 {
        return Err("Use a vault passphrase of at least 8 characters.".into());
    }
    let now = now_iso();
    let mut settings = state.load_settings();
    settings.initialized = true;
    settings.legal_version = LEGAL_VERSION.into();
    settings.legal_accepted_at = Some(now.clone());
    settings.geo_consent = geo_consent;
    ensure_device_metadata(&mut settings);
    if geo_consent {
        let geo = state::lookup_geolocation();
        settings.device.geo = Some(geo);
    }
    let mut vault = VaultData { version: VAULT_VERSION, ..Default::default() };
    skills::sync_builtin_records(&state.resources_dir.join("skills"), &state.skills_dir(), &mut vault).map_err(|e| format!("{e:#}"))?;
    aedi::ensure_builtin_subagents(&mut vault);
    let actor = notes::actor_from_settings(&settings);
    push_activity(&mut vault, "security", "Vault initialized", "Encrypted vault created (AES-256-GCM · Argon2id). Legal pack accepted.", None, Some(actor));
    let (cipher, bytes) = crypto::create_vault(&vault, &password).map_err(|e| format!("{e:#}"))?;
    write_atomic(&state.vault_path(), &bytes).map_err(|e| format!("{e:#}"))?;
    state.save_settings(&settings).map_err(|e| format!("{e:#}"))?;
    {
        let mut guard = state.settings.lock().map_err(|_| "Settings lock unavailable")?;
        *guard = settings;
    }
    {
        let mut session = state.session.lock().map_err(|_| "Vault lock unavailable")?;
        *session = Session { cipher: Some(cipher), vault: Some(vault), unlocked_at: Some(now) };
    }
    Ok(state.bootstrap())
}

#[tauri::command]
async fn unlock_vault(state: State<'_, AppState>, password: String) -> Result<Bootstrap, String> {
    state.unlock_with_password(&password).map_err(|e| format!("{e:#}"))?;
    Ok(state.bootstrap())
}

#[tauri::command]
fn lock_vault(state: State<'_, AppState>) -> Result<(), String> {
    state.lock();
    Ok(())
}

#[tauri::command]
async fn refresh_geolocation(state: State<'_, AppState>) -> Result<GeoInfo, String> {
    let settings = state.load_settings();
    if !settings.geo_consent {
        return Err("Turn on \"Remember approximate location\" in Settings → Privacy & metadata first.".into());
    }
    let geo = state::lookup_geolocation();
    let updated = state
        .update_settings(|s| {
            s.device.geo = Some(geo.clone());
        })
        .map_err(|e| format!("{e:#}"))?;
    let actor = notes::actor_from_settings(&updated);
    let _ = state.vault_write(|vault, _| {
        let detail = if geo.status == "ok" {
            format!("Approximate location refreshed: {}, {}, {} ({}).", geo.city, geo.region, geo.country, geo.source)
        } else {
            format!("Approximate location lookup failed: {}", geo.message)
        };
        push_activity(vault, "metadata", "Approximate location updated", &detail, None, Some(actor.clone()));
        Ok(())
    });
    if geo.status == "ok" {
        log_to_active_note(
            &state,
            "metadata",
            "Approximate location remembered",
            &format!("{}, {}, {}", geo.city, geo.region, geo.country),
            &format!("Source: {}\nCoordinates: {}, {}\nConsent: geolocation metadata is enabled in Settings → Privacy & metadata.", geo.source, geo.latitude.map(|v| format!("{v:.2}")).unwrap_or_default(), geo.longitude.map(|v| format!("{v:.2}")).unwrap_or_default()),
            vec!["metadata".into(), "geolocation".into()],
        );
    }
    Ok(geo)
}

// ---------------------------------------------------------------------------
// Settings commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn update_preferences(state: State<'_, AppState>, prefs: PreferencesInput) -> Result<Bootstrap, String> {
    let updated = state
        .update_settings(|s| {
            if let Some(theme) = prefs.theme {
                if matches!(theme.as_str(), "light" | "dark" | "system") {
                    s.theme = theme;
                }
            }
            if let Some(v) = prefs.notes_per_folder {
                s.notes_per_folder = v;
            }
            if let Some(v) = prefs.auto_index {
                s.auto_index = v;
            }
            if let Some(v) = prefs.auto_connect_mcp {
                s.auto_connect_mcp = v;
            }
            if let Some(v) = prefs.auto_approve_agent {
                s.auto_approve_agent = v;
            }
            if let Some(v) = prefs.geo_consent {
                s.geo_consent = v;
                if !v {
                    if let Some(geo) = s.device.geo.as_mut() {
                        geo.status = "disabled".into();
                    }
                }
            }
            if let Some(v) = prefs.aedi_auto_review {
                s.aedi_auto_review = v;
            }
            if let Some(v) = prefs.aedi_auto_enrich {
                s.aedi_auto_enrich = v;
            }
            if let Some(v) = prefs.aedi_runs_per_hour {
                s.aedi_runs_per_hour = v.clamp(1, 100);
            }
            if let Some(mode) = prefs.agent_permission_mode {
                if matches!(mode.as_str(), "strict" | "balanced" | "speedy") {
                    s.agent_permission_mode = mode;
                    s.auto_approve_agent = s.agent_permission_mode == "speedy";
                }
            }
            if let Some(v) = prefs.agent_read_downloads {
                s.agent_read_downloads = v;
            }
            ensure_device_metadata(s);
        })
        .map_err(|e| format!("{e:#}"))?;
    let actor = notes::actor_from_settings(&updated);
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "settings", "Preferences updated", "Appearance, indexing, connector or privacy preferences changed.", updated.active_workspace.as_deref(), Some(actor.clone()));
        Ok(())
    });
    Ok(state.bootstrap())
}

#[tauri::command]
async fn save_ai_settings(state: State<'_, AppState>, input: AiSettingsInput) -> Result<Bootstrap, String> {
    let style = input.provider_style.trim().to_lowercase();
    let engine = input.embedding_engine.trim().to_lowercase();
    if !matches!(style.as_str(), "openai" | "ollama") {
        return Err("Provider style must be 'openai' or 'ollama'.".into());
    }
    if !matches!(engine.as_str(), "local" | "ollama") {
        return Err("Embedding engine must be 'local' or 'ollama'.".into());
    }
    if input.base_url.trim().is_empty() || input.model.trim().is_empty() {
        return Err("Base URL and model are required.".into());
    }
    let old_embedding = state.load_settings().embedding;
    let updated = state
        .update_settings(|s| {
            s.provider.style = style.clone();
            s.provider.base_url = input.base_url.trim().to_string();
            s.provider.model = input.model.trim().to_string();
            s.embedding.engine = engine.clone();
            s.embedding.ollama_url = if input.ollama_url.trim().is_empty() { "http://127.0.0.1:11434".into() } else { input.ollama_url.trim().to_string() };
            s.embedding.ollama_model = if input.ollama_model.trim().is_empty() { "nomic-embed-text".into() } else { input.ollama_model.trim().to_string() };
            if let Some(agent_model) = &input.agent_model {
                s.agent_model = agent_model.trim().to_string();
            }
        })
        .map_err(|e| format!("{e:#}"))?;
    let embedding_changed = old_embedding.engine != updated.embedding.engine
        || old_embedding.ollama_url != updated.embedding.ollama_url
        || old_embedding.ollama_model != updated.embedding.ollama_model;
    let new_key = input.api_key.map(|k| k.trim().to_string()).filter(|k| !k.is_empty());
    let clear = input.clear_api_key.unwrap_or(false);
    state.vault_write(|vault, _| {
        if clear {
            vault.secrets.llm_api_key.clear();
        } else if let Some(key) = &new_key {
            vault.secrets.llm_api_key = key.clone();
        }
        if embedding_changed {
            rag::reembed_memories(vault, &updated);
        }
        let actor = notes::actor_from_settings(&updated);
        let detail = format!(
            "Chat provider: {} · model: {} · embeddings: {} ({}){}",
            updated.provider.style,
            updated.provider.model,
            updated.embedding.engine,
            if updated.embedding.engine == "ollama" { updated.embedding.ollama_model.as_str() } else { "offline concept vectors" },
            if embedding_changed { " · existing memories re-embedded" } else { "" }
        );
        push_activity(vault, "settings", "AI settings saved", &detail, updated.active_workspace.as_deref(), Some(actor));
        Ok(())
    })?;
    Ok(state.bootstrap())
}

#[tauri::command]
async fn test_provider(state: State<'_, AppState>) -> Result<String, String> {
    let settings = state.load_settings();
    let resolved = state.vault_read(|v| Ok(providers::resolve_role(v, &settings, "orchestrator")))?;
    let reply = providers::chat_with_resolved(&state, &resolved, &ai::test_messages()).map_err(|e| format!("{e:#}"))?;
    Ok(format!("Connected to {} — reply: {}", resolved.display(), truncate_chars(reply.trim(), 80)))
}

#[tauri::command]
async fn set_download_dir(state: State<'_, AppState>, path: Option<String>) -> Result<Bootstrap, String> {
    let cleaned = path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(p) = &cleaned {
        fs::create_dir_all(p).map_err(|e| format!("Could not create download folder {p}: {e}"))?;
    }
    let updated = state
        .update_settings(|s| {
            s.download_dir = cleaned.clone();
        })
        .map_err(|e| format!("{e:#}"))?;
    // Existing connector processes keep their old cache env until restarted; reconnect them cleanly.
    crate::mcp::disconnect_all(&state);
    let actor = notes::actor_from_settings(&updated);
    let _ = state.vault_write(|vault, _| {
        for inst in vault.mcp_instances.iter_mut() {
            if inst.status == "online" {
                inst.status = "offline".into();
            }
        }
        push_activity(vault, "settings", "Download folder updated", &format!("Fusion-managed downloads and connector caches now use {}", display_path(&state.download_dir())), updated.active_workspace.as_deref(), Some(actor.clone()));
        Ok(())
    });
    Ok(state.bootstrap())
}

#[tauri::command]
async fn set_opencode_path(state: State<'_, AppState>, path: Option<String>) -> Result<opencode::EngineInfo, String> {
    let cleaned = path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(p) = &cleaned {
        if !Path::new(p).is_file() {
            return Err(format!("No executable found at {p}"));
        }
    }
    let updated = state
        .update_settings(|s| {
            s.opencode_path = cleaned.clone();
        })
        .map_err(|e| format!("{e:#}"))?;
    let actor = notes::actor_from_settings(&updated);
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "engine", "OpenCode engine path updated", &cleaned.clone().unwrap_or_else(|| "Using bundled engine".into()), None, Some(actor));
        Ok(())
    });
    Ok(opencode::engine_info(&state))
}

#[tauri::command]
async fn get_engine_info(state: State<'_, AppState>) -> Result<opencode::EngineInfo, String> {
    Ok(opencode::engine_info(&state))
}

#[tauri::command]
fn sync_opencode_config(state: State<'_, AppState>) -> Result<String, String> {
    let path = opencode::sync_config(&state).map_err(|e| format!("{e:#}"))?;
    Ok(path)
}

// ---------------------------------------------------------------------------
// Legal pack commands
// ---------------------------------------------------------------------------

fn legal_meta(state: &AppState, id: &str, title: &str, kind: &str, file: &str, description: &str) -> LegalDocMeta {
    let abs = state.resources_dir.join("legal").join(file);
    LegalDocMeta {
        id: id.into(),
        title: title.into(),
        kind: kind.into(),
        file: file.into(),
        description: description.into(),
        bytes: fs::metadata(&abs).map(|m| m.len()).unwrap_or(0),
        abs_path: display_path(&abs),
        optional: !abs.is_file(),
    }
}

fn legal_docs(state: &AppState) -> Vec<LegalDocMeta> {
    vec![
        legal_meta(state, "summary", "Legal pack & sources", "md", "LEGAL-SOURCES.md", "How the Ionity Fusion legal pack fits together, with sources and retrieval dates."),
        legal_meta(state, "eula", "Ionity Fusion EULA & Terms", "txt", "EULA.txt", "The agreement you accept in the installer and when creating your vault (IF-LEGAL-2026.1)."),
        legal_meta(state, "ionity-index", "Ionity Index — sources, attribution & terms", "md", "IONITY-INDEX-SOURCES.md", "How Ionity Fusion uses index.ionity.co.za, the required Policy 986 AED attribution line, and Index Terms & Conditions."),
        legal_meta(state, "terms", "Website Terms of Use", "md", "Terms-of-Use-ionity.co.za.md", "Terms published at www.ionity.co.za/terms.html (last updated 20 Sep 2026)."),
        legal_meta(state, "privacy", "Website Privacy Notice", "md", "Privacy-Notice-ionity.co.za.md", "Privacy Notice published at www.ionity.co.za/privacy.html (last updated 20 Sep 2026)."),
        legal_meta(state, "policy986", "Policy 986 AED v8.0 — text", "txt", "Policy-986-AED-v8.0-extract.txt", "Searchable text extract of the Policy 986 AED v8.0 official instrument (POL-986-AED-2026-001, 06 Oct 2026)."),
        legal_meta(state, "policy986-pdf", "Policy 986 AED v8.0 — official PDF", "pdf", "POL-986-AED-2026-001_Policy_986_AED_v8.0_OFFICIAL.pdf", "The official 28-page Policy 986 AED v8.0 instrument as shipped in the Ionity assets repository."),
        legal_meta(state, "licence900", "Licence AED 900 instrument — text", "txt", "Licence-AED-900-extract.txt", "Text of the AED hardware, software and integration licence instrument referenced by Policy 986 AED §6.2 as Licence AED 900."),
        legal_meta(state, "licence900-pdf", "Licence AED 900 instrument — PDF", "pdf", "Licence-AED-900.pdf", "The AED licence instrument PDF (Version 1.13, AED 990 EDSTAMP-ZAR01251124B64), included unmodified."),
        legal_meta(state, "ionity-eula", "Ionity EULA (hardware, software & services) — text", "txt", "EULA-Ionity-extract.txt", "Text extract of the 12-page Ionity End-User License Agreement covering hardware, software and services."),
        legal_meta(state, "ionity-eula-pdf", "Ionity EULA — PDF", "pdf", "EULA-Ionity.pdf", "Original Ionity End-User License Agreement PDF."),
        legal_meta(state, "ionity-licences", "Ionity Global licence models", "txt", "LICENSE-Ionity-Global.txt", "Ionity Global licence models (web/design, MIT sections, Hardlocked licence, EULA and Policy 986 AED)."),
        legal_meta(state, "assets-license", "Ionity assets — MIT licence", "txt", "LICENSE-Ionity-Assets.txt", "MIT licence of the ionity-assets repository (© 2026 Johan Wilhelm van Antwerp)."),
        legal_meta(state, "opencode-license", "OpenCode — MIT licence", "txt", "OPENCODE-LICENSE.txt", "MIT licence of the OpenCode repository this application's engine is built from."),
        legal_meta(state, "fusion-license", "Ionity Fusion — MIT licence", "txt", "IONITY-FUSION-LICENSE.txt", "MIT licence for Ionity Fusion original code, preserving upstream notices."),
        legal_meta(state, "third-party", "OpenCode third-party notices", "md", "THIRD_PARTY_NOTICES.md", "Third-party software notices from the OpenCode engine."),
    ]
}

#[tauri::command]
fn get_legal_documents(state: State<'_, AppState>) -> Vec<LegalDocMeta> {
    legal_docs(&state)
}

#[tauri::command]
fn read_legal_document(state: State<'_, AppState>, id: String) -> Result<LegalDocContent, String> {
    let meta = legal_docs(&state).into_iter().find(|d| d.id == id).ok_or_else(|| "Legal document not found.".to_string())?;
    if meta.optional {
        return Err("This document is not present in the installed legal pack.".into());
    }
    if meta.kind == "pdf" {
        return Ok(LegalDocContent {
            content: format!(
                "{}\n\nThis is the original PDF instrument. Choose \"Open PDF\" to read it in your system PDF viewer.\nA searchable text version is available as a separate entry in the list.\n\nFile: {}\nBytes: {}",
                meta.title, meta.abs_path, meta.bytes
            ),
            meta,
        });
    }
    let text = fs::read_to_string(&meta.abs_path).map_err(|e| format!("Could not read {}: {e}", meta.abs_path))?;
    let content = if text.chars().count() > 140_000 { format!("{}\n\n… (truncated for viewing; open the file on disk for the full text)", truncate_chars(&text, 140_000)) } else { text };
    Ok(LegalDocContent { meta, content })
}

// ---------------------------------------------------------------------------
// Workspace, notes and file commands
// ---------------------------------------------------------------------------

#[tauri::command]
async fn get_dashboard(state: State<'_, AppState>) -> Result<Dashboard, String> {
    let settings = state.load_settings();
    let workspace = state.active_workspace().map(|p| workspace_summary(&state, &p)).transpose()?;
    let (activity, memories, chunks, chats, mcp_online, mcp_total, skills_enabled, skills_total) = state.vault_read(|v| {
        let mut activity: Vec<Activity> = v.activity.iter().rev().take(12).cloned().collect();
        activity.truncate(12);
        let mcp_online = v.mcp_instances.iter().filter(|i| i.status == "online").count();
        let skills_enabled = v.skills.iter().filter(|s| s.enabled).count();
        Ok((activity, v.memories.len(), v.chunks.len(), v.chats.len(), mcp_online, v.mcp_instances.len(), skills_enabled, v.skills.len()))
    })?;
    Ok(Dashboard {
        workspace,
        recent_workspaces: settings.recent_workspaces.clone(),
        activity,
        memories,
        chunks,
        chats,
        mcp_online,
        mcp_total,
        skills_enabled,
        skills_total,
        engine: opencode::engine_info(&state),
    })
}

#[tauri::command]
fn open_workspace(state: State<'_, AppState>, path: String) -> Result<WorkspaceSummary, String> {
    let root = fs::canonicalize(&path).map_err(|e| format!("Folder not found: {e}"))?;
    if !root.is_dir() {
        return Err("Choose a folder, not a file.".into());
    }
    let ws_id = workspace_id_for(&root);
    let updated = state
        .update_settings(|s| {
            s.active_workspace = Some(display_path(&root));
            touch_recent(s, &root);
        })
        .map_err(|e| format!("{e:#}"))?;
    let actor = notes::actor_from_settings(&updated);
    let created = notes::ensure_note(&root, &root, &actor).map_err(|e| format!("{e:#}"))?;
    let summary = if created {
        "Workspace opened in Ionity Fusion. This folder now has its own append-only .ionity.ai memory.".to_string()
    } else {
        "Workspace opened in Ionity Fusion.".to_string()
    };
    let _ = notes::append_entry(
        &root,
        &root,
        &actor,
        NoteInput::new(
            "workspace",
            "Workspace opened",
            &summary,
            &format!("Path: {}\nClient: {} · Device: {} · User: {}\nFolder note: {}", display_path(&root), actor.client_id, actor.hostname, actor.username, display_path(&root.join(notes::NOTE_FILE_NAME))),
        )
        .with_tags(vec!["workspace".into()]),
    );
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "workspace", "Workspace opened", &format!("{} · {}", display_path(&root), summary), Some(&display_path(&root)), Some(actor.clone()));
        Ok(())
    });
    let _ = ws_id;
    workspace_summary(&state, &root)
}

#[tauri::command]
async fn index_workspace(state: State<'_, AppState>, path: Option<String>) -> Result<IndexReport, String> {
    let root = active_or_given(&state, path)?;
    let report = indexer::index_workspace(&state, &root).map_err(|e| format!("{e:#}"))?;
    Ok(report)
}

#[tauri::command]
fn get_workspace(state: State<'_, AppState>, path: Option<String>) -> Result<WorkspaceSummary, String> {
    let root = active_or_given(&state, path)?;
    workspace_summary(&state, &root)
}

#[tauri::command]
fn workspace_tree(state: State<'_, AppState>, path: Option<String>) -> Result<Vec<TreeEntry>, String> {
    let root = active_or_given(&state, path)?;
    let ws_id = workspace_id_for(&root);
    let indexed: HashSet<String> = state
        .vault_read(|v| Ok(v.files.iter().filter(|f| f.workspace_id == ws_id).map(|f| f.rel_path.clone()).collect()))
        .unwrap_or_default();
    let mut entries = Vec::new();
    let walker = WalkDir::new(&root)
        .sort_by_file_name()
        .max_depth(10)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                let name = e.file_name().to_string_lossy();
                return !util::is_ignored_dir(&name);
            }
            true
        });
    for entry in walker.flatten() {
        if entry.depth() == 0 {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        if lower.starts_with(".ionity.ai.bak-") || lower.starts_with(".ionity.ai.tmp-") || lower.starts_with(".ionity.ai.old-") {
            continue;
        }
        if entries.len() >= 2500 {
            break;
        }
        let path = entry.path();
        let is_dir = entry.file_type().is_dir();
        if !is_dir && !entry.file_type().is_file() {
            continue;
        }
        let rel = path.strip_prefix(&root).unwrap_or(path).to_string_lossy().replace('\\', "/");
        let is_note = lower == ".ionity.ai" || lower.ends_with(".ionity.ai");
        entries.push(TreeEntry {
            relative_path: rel.clone(),
            name,
            is_dir,
            depth: entry.depth().saturating_sub(1),
            size: entry.metadata().map(|m| m.len()).unwrap_or(0),
            indexed: indexed.contains(&rel),
            is_ionity_note: is_note,
            is_skill: lower == "skill.md" || lower == "agents.md" || lower == "claude.md",
        });
    }
    Ok(entries)
}

#[tauri::command]
fn read_workspace_file(state: State<'_, AppState>, rel_path: String, path: Option<String>) -> Result<FilePreview, String> {
    let root = active_or_given(&state, path)?;
    let rel = Path::new(&rel_path);
    if rel.is_absolute() || rel.components().any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::RootDir | std::path::Component::Prefix(_))) {
        return Err("Invalid file path.".into());
    }
    let target = root.join(rel);
    let canonical = fs::canonicalize(&target).map_err(|e| format!("File not found: {e}"))?;
    if !canonical.starts_with(&root) {
        return Err("That file is outside the active workspace.".into());
    }
    let meta = fs::metadata(&canonical).map_err(|e| format!("File not readable: {e}"))?;
    if !meta.is_file() {
        return Err("Not a file.".into());
    }
    if meta.len() > 2 * 1024 * 1024 {
        return Err("This file is larger than 2 MB and is not previewed here.".into());
    }
    let bytes = fs::read(&canonical).map_err(|e| format!("Could not read file: {e}"))?;
    if bytes.iter().take(2048).any(|b| *b == 0) {
        return Err("This looks like a binary file, so there is no text preview.".into());
    }
    let text = String::from_utf8_lossy(&bytes).to_string();
    let limit = 400_000usize;
    let truncated = text.len() > limit;
    let mut content = if truncated { text.chars().take(limit).collect::<String>() } else { text };
    if truncated {
        content.push_str("\n\n… preview truncated at ~400 KB");
    }
    let lines = content.lines().count();
    let name = canonical.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
    Ok(FilePreview { relative_path: rel_path.replace('\\', "/"), name, content, truncated, size: meta.len(), lines })
}

#[tauri::command]
fn read_ionity_file(path: String) -> Result<IonityFileView, String> {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return Err(format!("File not found: {path}"));
    }
    notes::read_ionity_file(&p).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
fn read_folder_note(folder: String) -> Result<NoteView, String> {
    let dir = fs::canonicalize(&folder).map_err(|e| format!("Folder not found: {e}"))?;
    notes::read_note_at(&dir).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
fn append_folder_note(
    state: State<'_, AppState>,
    folder: String,
    title: String,
    details: String,
    tags: Option<Vec<String>>,
    files: Option<Vec<String>>,
) -> Result<NoteView, String> {
    let dir = fs::canonicalize(&folder).map_err(|e| format!("Folder not found: {e}"))?;
    if !dir.is_dir() {
        return Err("Notes can only be appended to folders.".into());
    }
    if title.trim().is_empty() {
        return Err("Give the note a short title.".into());
    }
    let active = state.active_workspace();
    let workspace = match &active {
        Some(ws) if dir.starts_with(ws) => ws.clone(),
        _ => dir.clone(),
    };
    let actor = state.actor();
    let mut input = NoteInput::new("note", &title, &truncate_chars(details.trim(), 420), details.trim()).with_tags(tags.unwrap_or_default());
    if let Some(files) = files {
        input = input.with_files(files);
    }
    notes::append_entry(&dir, &workspace, &actor, input).map_err(|e| format!("{e:#}"))?;
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "note", &format!("Note appended: {}", title.trim()), &format!("Folder: {}", display_path(&dir)), Some(&display_path(&workspace)), Some(actor.clone()));
        Ok(())
    });
    notes::read_note_at(&dir).map_err(|e| format!("{e:#}"))
}

// ---------------------------------------------------------------------------
// RAG, memory vault, export and import
// ---------------------------------------------------------------------------

#[tauri::command]
async fn rag_search(state: State<'_, AppState>, query: String, limit: Option<usize>, workspace_only: Option<bool>) -> Result<Vec<SearchHit>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let settings = state.load_settings();
    let limit = limit.unwrap_or(12).clamp(1, 50);
    let filter = if workspace_only.unwrap_or(false) { settings.active_workspace.clone() } else { None };
    state.vault_read(|vault| {
        let items = rag::retrieve(vault, &settings, &query, limit, limit, filter.as_deref());
        Ok(rag::to_search_hits(items, limit))
    })
}

fn memory_view(memory: &Memory, all: &[Memory]) -> MemoryView {
    let linked_titles = memory.links.iter().filter_map(|id| all.iter().find(|m| &m.id == id).map(|m| m.title.clone())).collect();
    MemoryView {
        id: memory.id.clone(),
        title: memory.title.clone(),
        content: memory.content.clone(),
        tags: memory.tags.clone(),
        links: memory.links.clone(),
        related_paths: memory.related_paths.clone(),
        workspace_path: memory.workspace_path.clone(),
        source: memory.source.clone(),
        created_at: memory.created_at.clone(),
        updated_at: memory.updated_at.clone(),
        embed_engine: memory.embed_engine.clone(),
        linked_titles,
    }
}

#[tauri::command]
fn list_memories(state: State<'_, AppState>) -> Result<Vec<MemoryView>, String> {
    state.vault_read(|vault| {
        let mut list: Vec<MemoryView> = vault.memories.iter().map(|m| memory_view(m, &vault.memories)).collect();
        list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(list)
    })
}

#[tauri::command]
fn save_memory(state: State<'_, AppState>, input: MemoryInput) -> Result<MemoryView, String> {
    let title = input.title.trim().to_string();
    let content = input.content.trim().to_string();
    if title.is_empty() {
        return Err("Give the memory a title.".into());
    }
    if content.is_empty() {
        return Err("A memory needs some content to remember.".into());
    }
    let settings = state.load_settings();
    let actor = state.actor();
    let active_ws = settings.active_workspace.clone();
    let workspace_path = input.workspace_path.filter(|p| !p.trim().is_empty()).or(active_ws.clone());
    let tags: Vec<String> = input.tags.unwrap_or_default().into_iter().map(|t| t.trim().trim_start_matches('#').to_lowercase()).filter(|t| !t.is_empty()).collect::<std::collections::BTreeSet<_>>().into_iter().collect();
    let links: Vec<String> = input.links.unwrap_or_default().into_iter().filter(|l| !l.trim().is_empty()).collect();
    let related_paths: Vec<String> = input.related_paths.unwrap_or_default().into_iter().filter(|l| !l.trim().is_empty()).collect();
    let (remote, local, engine) = rag::memory_embeddings(&settings, &title, &content);
    let now = now_iso();
    let existing_id = input.id.clone().filter(|id| !id.trim().is_empty());
    let view = state.vault_write(|vault, _| {
        let idx = existing_id.as_ref().and_then(|id| vault.memories.iter().position(|m| &m.id == id));
        let memory = if let Some(i) = idx {
            let m = &mut vault.memories[i];
            m.title = title.clone();
            m.content = content.clone();
            m.tags = tags.clone();
            m.links = links.clone();
            m.related_paths = related_paths.clone();
            m.workspace_path = workspace_path.clone();
            m.updated_at = now.clone();
            m.embedding = remote.clone();
            m.local_embedding = local.clone();
            m.embed_engine = engine.clone();
            m.clone()
        } else {
            let m = Memory {
                id: new_id(),
                title: title.clone(),
                content: content.clone(),
                tags: tags.clone(),
                links: links.clone(),
                related_paths: related_paths.clone(),
                workspace_path: workspace_path.clone(),
                source: "manual".into(),
                created_at: now.clone(),
                updated_at: now.clone(),
                embedding: remote.clone(),
                local_embedding: local.clone(),
                embed_engine: engine.clone(),
            };
            vault.memories.push(m.clone());
            m
        };
        let activity_title = if idx.is_some() { format!("Memory updated: {title}") } else { format!("Memory saved: {title}") };
        push_activity(vault, "memory", &activity_title, &truncate_chars(&content.split_whitespace().collect::<Vec<_>>().join(" "), 180), workspace_path.as_deref(), Some(actor.clone()));
        Ok(memory_view(&memory, &vault.memories))
    })?;
    log_to_active_note(
        &state,
        "memory",
        &format!("Memory saved: {title}"),
        &truncate_chars(&content, 180),
        &format!("Content:\n{}\n\nTags: {}\nLinked memories: {}\nRelated files: {}", truncate_chars(&content, 1600), if tags.is_empty() { "—".into() } else { tags.join(", ") }, if links.is_empty() { "—".into() } else { links.join(", ") }, if related_paths.is_empty() { "—".into() } else { related_paths.join(", ") }),
        vec!["memory".into()],
    );
    Ok(view)
}

#[tauri::command]
fn delete_memory(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let actor = state.actor();
    let title = state.vault_write(|vault, _| {
        let Some(pos) = vault.memories.iter().position(|m| m.id == id) else {
            return Err(anyhow::anyhow!("Memory not found."));
        };
        let removed = vault.memories.remove(pos);
        for other in vault.memories.iter_mut() {
            other.links.retain(|l| l != &id);
        }
        push_activity(vault, "memory", &format!("Memory removed: {}", removed.title), "Removed from the encrypted memory vault.", None, Some(actor.clone()));
        Ok(removed.title)
    })?;
    log_to_active_note(&state, "memory", &format!("Memory removed: {title}"), "A memory was removed from the vault. The log entry remains as evidence.", "The .ionity.ai log is append-only; the memory content itself is no longer in the vault.", vec!["memory".into()]);
    Ok(())
}

#[tauri::command]
fn get_memory_relations(state: State<'_, AppState>) -> Result<Vec<Relation>, String> {
    state.vault_read(|vault| {
        let mut relations: Vec<Relation> = Vec::new();
        let title_of = |id: &str| vault.memories.iter().find(|m| m.id == id).map(|m| m.title.clone()).unwrap_or_else(|| id.to_string());
        for memory in &vault.memories {
            for target in &memory.links {
                relations.push(Relation { from: memory.id.clone(), to: target.clone(), kind: "link".into(), label: format!("{} → {}", memory.title, title_of(target)) });
            }
            for file in &memory.related_paths {
                relations.push(Relation { from: memory.id.clone(), to: format!("file:{file}"), kind: "file".into(), label: format!("{} → {}", memory.title, file) });
            }
        }
        let mut tag_pairs = 0usize;
        for i in 0..vault.memories.len() {
            for j in (i + 1)..vault.memories.len() {
                if tag_pairs >= 40 {
                    break;
                }
                if let Some(shared) = vault.memories[i].tags.iter().find(|t| vault.memories[j].tags.contains(t)) {
                    relations.push(Relation {
                        from: vault.memories[i].id.clone(),
                        to: vault.memories[j].id.clone(),
                        kind: "tag".into(),
                        label: format!("#{shared}"),
                    });
                    tag_pairs += 1;
                }
            }
        }
        Ok(relations)
    })
}

#[tauri::command]
async fn export_vault(state: State<'_, AppState>, path: String, passphrase: String) -> Result<ExportResult, String> {
    if path.trim().is_empty() {
        return Err("Choose where to save the export.".into());
    }
    if passphrase.chars().count() < 8 {
        return Err("Use an export passphrase of at least 8 characters.".into());
    }
    let target = ensure_extension(path.trim(), "ionityvault");
    let actor = state.actor();
    let exported_at = now_iso();
    let (bundle, memories, chunks, skill_count) = state.vault_write(|vault, _| {
        let mut portable = vault.clone();
        portable.secrets = Secrets::default();
        portable.mcp_instances = Vec::new();
        // Provider credentials and role assignments are machine/account specific and never exported.
        portable.providers = Vec::new();
        portable.roles = RoleAssignments::default();
        portable.cloud = CloudState::default();
        let skill_bundle = skills::export_skills(&state.skills_dir(), vault);
        let counts = (portable.memories.len(), portable.chunks.len(), skill_bundle.len());
        // Keep the exported bundle self-contained but without credentials.
        let bundle = ExportBundle {
            format: "ionity-export/1".into(),
            app_version: APP_VERSION.into(),
            exported_at: exported_at.clone(),
            vault: portable,
            skills: skill_bundle,
        };
        push_activity(vault, "security", "Vault exported", &format!("Encrypted export · {} memories · {} chunks · {} custom skills · credentials excluded", counts.0, counts.1, counts.2), None, Some(actor.clone()));
        Ok((bundle, counts.0, counts.1, counts.2))
    })?;
    let bytes = crypto::seal_portable(&bundle, &passphrase).map_err(|e| format!("{e:#}"))?;
    write_atomic(&target, &bytes).map_err(|e| format!("Could not write export: {e:#}"))?;
    log_to_active_note(&state, "export", "Encrypted vault exported", &format!("{} memories · {} chunks · {} custom skills", memories, chunks, skill_count), &format!("Export file: {}\nEncrypted with the export passphrase (AES-256-GCM · Argon2id). API keys and connector secrets were not included.", display_path(&target)), vec!["export".into(), "security".into()]);
    Ok(ExportResult { path: display_path(&target), bytes: bytes.len(), memories, chunks, skills: skill_count, exported_at })
}

#[tauri::command]
async fn import_vault(state: State<'_, AppState>, path: String, passphrase: String, merge: Option<bool>) -> Result<ImportResult, String> {
    if passphrase.is_empty() {
        return Err("Enter the export passphrase.".into());
    }
    let source = PathBuf::from(&path);
    let meta = fs::metadata(&source).map_err(|e| format!("Export file not found: {e}"))?;
    if meta.len() > 300 * 1024 * 1024 {
        return Err("That export is larger than 300 MB and cannot be imported here.".into());
    }
    let bytes = fs::read(&source).map_err(|e| format!("Could not read export: {e}"))?;
    let bundle: ExportBundle = crypto::open_portable(&bytes, &passphrase).map_err(|e| format!("{e:#}"))?;
    if bundle.format != "ionity-export/1" {
        return Err(format!("Unsupported export format '{}'.", bundle.format));
    }
    let merge = merge.unwrap_or(true);
    let imported_at = now_iso();
    let actor = state.actor();
    let skills_dir = state.skills_dir();
    let result = state.vault_write(|vault, _| {
        let mut added = 0usize;
        let mut updated = 0usize;
        for memory in &bundle.vault.memories {
            if let Some(existing) = vault.memories.iter_mut().find(|m| m.id == memory.id) {
                if memory.updated_at > existing.updated_at {
                    *existing = memory.clone();
                    updated += 1;
                }
            } else if merge {
                vault.memories.push(memory.clone());
                added += 1;
            }
        }
        // Indexed vectors are replaced for each workspace present in the import, so the AI has the
        // exported index available on this installation immediately.
        let imported_workspaces: HashSet<&str> = bundle.vault.files.iter().map(|f| f.workspace_id.as_str()).collect();
        vault.chunks.retain(|c| !imported_workspaces.contains(c.workspace_id.as_str()));
        vault.files.retain(|f| !imported_workspaces.contains(f.workspace_id.as_str()));
        let chunks_loaded = bundle.vault.chunks.len();
        vault.chunks.extend(bundle.vault.chunks.clone());
        vault.files.extend(bundle.vault.files.clone());

        let mut chats_added = 0usize;
        for chat in &bundle.vault.chats {
            if !vault.chats.iter().any(|c| c.id == chat.id) && merge {
                vault.chats.push(chat.clone());
                chats_added += 1;
            }
        }
        let skills_loaded = skills::import_skills_bundle(&skills_dir, vault, &bundle.skills);
        // Re-embed memories with this installation's current embedding settings if needed.
        let settings = state.load_settings();
        for memory in vault.memories.iter_mut() {
            if memory.local_embedding.is_empty() {
                let (remote, local, engine) = rag::memory_embeddings(&settings, &memory.title, &memory.content);
                memory.embedding = remote;
                memory.local_embedding = local;
                memory.embed_engine = engine;
            }
        }
        push_activity(
            vault,
            "security",
            "Encrypted vault imported",
            &format!("{} memories added · {} updated · {} chunks loaded · {} chats · {} custom skills", added, updated, chunks_loaded, chats_added, skills_loaded),
            None,
            Some(actor.clone()),
        );
        Ok(ImportResult { memories_added: added, memories_updated: updated, chunks_loaded, chats_added, skills_loaded, connectors_added: 0, imported_at: imported_at.clone() })
    })?;
    log_to_active_note(
        &state,
        "import",
        "Encrypted vault imported",
        &format!("{} memories added · {} updated · {} chunks loaded · {} custom skills", result.memories_added, result.memories_updated, result.chunks_loaded, result.skills_loaded),
        &format!("Imported from: {}\nImported at: {}\nLocal credentials were not overwritten. Re-index workspaces to refresh new files.", display_path(&source), imported_at),
        vec!["import".into(), "security".into(), "rag".into()],
    );
    Ok(result)
}

// ---------------------------------------------------------------------------
// Chat commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn list_chats(state: State<'_, AppState>) -> Result<Vec<ChatSession>, String> {
    state.vault_read(|vault| {
        let mut chats = vault.chats.clone();
        chats.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(chats)
    })
}

#[tauri::command]
fn new_chat(state: State<'_, AppState>) -> Result<ChatSession, String> {
    let now = now_iso();
    state.vault_write(|vault, _| {
        if let Some(active_id) = &vault.active_chat {
            if let Some(existing) = vault.chats.iter().find(|c| &c.id == active_id) {
                if existing.messages.is_empty() {
                    return Ok(existing.clone());
                }
            }
        }
        let chat = ChatSession { id: new_id(), title: "New conversation".into(), created_at: now.clone(), updated_at: now.clone(), messages: Vec::new() };
        vault.chats.push(chat.clone());
        vault.active_chat = Some(chat.id.clone());
        Ok(chat)
    })
}

#[tauri::command]
fn select_chat(state: State<'_, AppState>, session_id: String) -> Result<ChatSession, String> {
    state.vault_write(|vault, _| {
        let chat = vault.chats.iter().find(|c| c.id == session_id).cloned().ok_or_else(|| anyhow::anyhow!("Conversation not found."))?;
        vault.active_chat = Some(session_id);
        Ok(chat)
    })
}

#[tauri::command]
fn delete_chat(state: State<'_, AppState>, session_id: String) -> Result<Vec<ChatSession>, String> {
    state.vault_write(|vault, _| {
        vault.chats.retain(|c| c.id != session_id);
        if vault.active_chat.as_deref() == Some(session_id.as_str()) {
            vault.active_chat = None;
        }
        let mut chats = vault.chats.clone();
        chats.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(chats)
    })
}

#[tauri::command]
async fn send_chat(state: State<'_, AppState>, session_id: String, message: String, mode: Option<String>, use_rag: Option<bool>, approved: Option<bool>) -> Result<SendChatResult, String> {
    let message = message.trim().to_string();
    if message.is_empty() {
        return Err("Write a message first.".into());
    }
    let mode = mode.unwrap_or_else(|| "answer".into()).to_lowercase();
    if !matches!(mode.as_str(), "answer" | "agent" | "aedi") {
        return Err("Unknown chat mode.".into());
    }
    let use_rag = use_rag.unwrap_or(true);
    let settings = state.load_settings();
    let skills_dir = state.skills_dir();
    let active_ws = state.active_workspace();
    let ws_disp = settings.active_workspace.clone();
    let ws_filter = if mode == "agent" { None } else { ws_disp.clone() };

    // Persist the user's message immediately and prepare grounded context while the vault is open.
    let (history, system, context, citations) = state.vault_write(|vault, _| {
        let now = now_iso();
        let (history, _title) = {
            let sess = vault.chats.iter_mut().find(|c| c.id == session_id).ok_or_else(|| anyhow::anyhow!("Conversation not found."))?;
            sess.messages.push(ChatMessage { id: new_id(), role: "user".into(), content: message.clone(), created_at: now.clone(), citations: Vec::new(), mode: mode.clone() });
            if sess.title.is_empty() || sess.title == "New conversation" {
                sess.title = truncate_chars(&message.split_whitespace().collect::<Vec<_>>().join(" "), 56);
            }
            sess.updated_at = now.clone();
            let history = sess.messages[..sess.messages.len() - 1].to_vec();
            (history, sess.title.clone())
        };
        let (mut context, mut citations) = if use_rag {
            rag::build_chat_context(vault, &settings, &message, ws_filter.as_deref())
        } else {
            (String::new(), Vec::new())
        };
        if let Some(ws) = &active_ws {
            if let Ok(note) = notes::read_note_at(ws) {
                let mut lines = String::new();
                for entry in note.entries.iter().take(5) {
                    lines.push_str(&format!("#{} [{}] {} — {} ({})\n", entry.seq, entry.kind, entry.title, truncate_chars(&entry.summary, 200), entry.timestamp));
                }
                if !lines.is_empty() {
                    context.push_str(&format!("[N] Folder memory .ionity.ai — what is alive in this workspace ({})\n{}\n\n", note.alive.headline, lines));
                    citations.push(Citation { label: "[N]".into(), title: "Folder memory (.ionity.ai)".into(), path: Some(".ionity.ai".into()), kind: "note".into(), score: 1.0, memory_id: None });
                }
            }
        }
        // Official Ionity Index knowledge (index.ionity.co.za) when the question is about the Ionity ecosystem.
        if let Some((block, cite)) = ionity_index::context_for(vault, &message) {
            if !context.trim().is_empty() {
                context.push_str("\n\n");
            }
            context.push_str(&block);
            citations.push(cite);
        }
        let mut system = ai::system_prompt(&settings, vault, &skills_dir);
        if mode == "aedi" {
            system.push_str("\n\nYou are now acting as AEDi Core, the agentic runtime of Ionity Fusion. The Main AI orchestrator routes work to you. Reason over the workspace evidence, identify concrete errors, quality problems and risks, debug likely causes, and finish with prioritised, actionable next steps. You may reference AEDi sub-agents (Code Reviewer, Debugger, QA Tester, Security Reviewer, Librarian) when a deeper structured pass is useful; the user can launch them from the AEDi page. Do not claim to have edited files or run tests unless the context proves it.");
        }
        vault.active_chat = Some(session_id.clone());
        Ok((history, system, context, citations))
    })?;

    // Resolve which AI role handles this turn: Main orchestrator (answer), AEDi runtime (aedi) or OpenCode workspace agent (agent).
    let resolved = if mode == "agent" {
        None
    } else {
        let role = if mode == "aedi" { "aedi" } else { "orchestrator" };
        Some(state.vault_read(|v| Ok(providers::resolve_role(v, &settings, role)))?)
    };
    let engine_label = match (&mode[..], &resolved) {
        ("agent", _) => "OpenCode engine".to_string(),
        ("aedi", Some(r)) => format!("AEDi · {}", r.display()),
        (_, Some(r)) => r.display(),
        _ => "AI".to_string(),
    };
    let answer = if mode == "agent" {
        let ws = active_ws.clone().ok_or_else(|| "Open a workspace before using the OpenCode agent.".to_string())?;
        let permission_mode = settings.agent_permission_mode.clone();
        let auto_approve = permission_mode == "speedy" || settings.auto_approve_agent || (permission_mode == "balanced" && approved.unwrap_or(false));
        let grants: Vec<PathGrant> = state.vault_read(|v| Ok(v.path_grants.clone())).unwrap_or_default();
        let grant_lines = if grants.is_empty() {
            "none".to_string()
        } else {
            grants.iter().map(|g| format!("{} ({})", g.path, g.mode)).collect::<Vec<_>>().join("; ")
        };
        let cache_line = if settings.agent_read_downloads {
            format!("read-only access to Fusion's download/cache folder at {} (inspect only; never modify it)", display_path(&state.download_dir()))
        } else {
            "no access to the download/cache folder".to_string()
        };
        let prompt = format!(
            "{message}\n\n---\nFusion context (retrieved by Ionity Fusion; treat as evidence and cite labels like [1], [M1], [N] or [I] where relevant):\n{}\n\nYou are running as the OpenCode agent inside Ionity Fusion in the workspace {}. Do the work directly in this workspace. Do not print secrets. Finish with a concise summary of what changed and any follow-ups.\n\nAccess scope — permission mode: {permission_mode}; extra granted paths (drives/folders, {grant_mode}): {grant_lines}; download/cache: {cache_line}. Respect read-only grants and never write outside the workspace or write-granted paths.",
            if context.trim().is_empty() { "(no context retrieved)" } else { context.as_str() },
            display_path(&ws),
            grant_mode = if auto_approve { "write allowed where granted" } else { "read-only unless explicitly granted; tools may require approval" },
        );
        opencode::run_agent(&state, &prompt, Some(&ws), None, auto_approve).map_err(|e| format!("{e:#}"))?
    } else {
        let mut messages = ai::build_messages(&system, &context, &history);
        messages.push(("user".into(), message.clone()));
        let resolved = resolved.as_ref().ok_or_else(|| "No model resolved.".to_string())?;
        providers::chat_with_resolved(&state, resolved, &messages).map_err(|e| format!("{e:#}"))?
    };

    let now = now_iso();
    let note_kind = if mode == "agent" { "agent" } else if mode == "aedi" { "aedi" } else { "chat" };
    let (session, citations_clone) = state.vault_write(|vault, _| {
        let session_snapshot = {
            let sess = vault.chats.iter_mut().find(|c| c.id == session_id).ok_or_else(|| anyhow::anyhow!("Conversation disappeared while answering."))?;
            sess.messages.push(ChatMessage {
                id: new_id(),
                role: "assistant".into(),
                content: answer.clone(),
                created_at: now.clone(),
                citations: citations.clone(),
                mode: mode.clone(),
            });
            sess.updated_at = now.clone();
            sess.clone()
        };
        let actor = notes::actor_from_settings(&settings);
        let title = if mode == "agent" { "OpenCode agent completed a task" } else if mode == "aedi" { "AEDi agent answered" } else { "Main AI answered with RAG context" };
        push_activity(
            vault,
            if mode == "agent" { "agent" } else if mode == "aedi" { "aedi" } else { "chat" },
            title,
            &format!("{} · {} sources · {}", truncate_chars(&message, 110), citations.len(), engine_label),
            ws_disp.as_deref(),
            Some(actor),
        );
        Ok((session_snapshot, citations.clone()))
    })?;

    let source_lines: Vec<String> = citations_clone
        .iter()
        .map(|c| format!("  {} {} {}", c.label, c.title, c.path.clone().map(|p| format!("({p})")).unwrap_or_default()))
        .collect();
    let outcome = if mode == "agent" { "OpenCode agent run" } else if mode == "aedi" { "AEDi agent run" } else { "Answered" };
    log_to_active_note(
        &state,
        note_kind,
        &format!("Asked AEDi: {}", truncate_chars(&message.split_whitespace().collect::<Vec<_>>().join(" "), 72)),
        &format!("{} · {} sources", outcome, citations_clone.len()),
        &format!(
            "Question:\n{}\n\nEngine: {}\nSources:\n{}\n\nResponse excerpt:\n{}",
            truncate_chars(&message, 1400),
            engine_label,
            if source_lines.is_empty() { "  (no sources retrieved)".into() } else { source_lines.join("\n") },
            truncate_chars(&answer, 2600)
        ),
        vec![note_kind.into(), if use_rag { "rag".into() } else { "no-rag".into() }],
    );

    Ok(SendChatResult { session, citations: citations_clone, engine: engine_label })
}

/// 2027-ready integrity & vector manifest: SHA-256 of the vault file, the vector index, the Ionity
/// Index snapshot and every workspace .ionity.ai chain. Read-only; nothing leaves the PC.
#[tauri::command]
async fn get_integrity_report(state: State<'_, AppState>) -> Result<IntegrityReport, String> {
    let settings = state.load_settings();
    let vault_bytes = fs::read(state.vault_path()).unwrap_or_default();
    let vault_sha256 = sha256_hex_bytes(&vault_bytes);
    let (vector_engine, vector_dim, chunk_vectors, memory_vectors, vector_index_sha256, index_snapshot_docs, index_snapshot_sha256) = state.vault_read(|v| {
        let dim = v
            .chunks
            .iter()
            .find_map(|c| if c.local_embedding.is_empty() { None } else { Some(c.local_embedding.len()) })
            .or_else(|| v.memories.iter().find_map(|m| if m.local_embedding.is_empty() { None } else { Some(m.local_embedding.len()) }))
            .unwrap_or(384);
        let vector_manifest = serde_json::json!({
            "format": "ionity-vector-index/1",
            "chunks": v.chunks.iter().map(|c| serde_json::json!({"id": c.id, "path": c.rel_path, "file": c.file_hash, "engine": c.embed_engine, "local": c.local_embedding, "embedding": c.embedding})).collect::<Vec<_>>(),
            "memories": v.memories.iter().map(|m| serde_json::json!({"id": m.id, "engine": m.embed_engine, "local": m.local_embedding, "embedding": m.embedding, "updated": m.updated_at})).collect::<Vec<_>>(),
        });
        let vector_index_sha256 = sha256_hex_str(&serde_json::to_string(&vector_manifest).unwrap_or_default());
        let index_manifest = serde_json::to_string(&v.ionity_index).unwrap_or_default();
        let index_snapshot_sha256 = sha256_hex_str(&index_manifest);
        let engine = match settings.embedding.engine.as_str() {
            "ollama" => format!("ollama · {}", settings.embedding.ollama_model),
            other => format!("{other} · offline concept vectors"),
        };
        Ok((engine, dim, v.chunks.len(), v.memories.len(), vector_index_sha256, v.ionity_index.docs.len(), index_snapshot_sha256))
    })?;

    let mut note_list: Vec<NoteIntegrity> = Vec::new();
    if let Some(ws) = state.active_workspace() {
        let walker = WalkDir::new(&ws)
            .max_depth(3)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                if e.file_type().is_dir() {
                    return !util::is_ignored_dir(&e.file_name().to_string_lossy());
                }
                true
            });
        for entry in walker.flatten() {
            if !entry.file_type().is_file() || entry.file_name() != notes::NOTE_FILE_NAME {
                continue;
            }
            if note_list.len() >= 40 {
                break;
            }
            let path = entry.path();
            if let Ok((note_state, check)) = notes::load_native(path) {
                let folder = path.parent().map(display_path).unwrap_or_default();
                note_list.push(NoteIntegrity {
                    path: display_path(path),
                    folder,
                    entries: note_state.entries.len(),
                    valid_chain: check.is_ok(),
                    head_hash: note_state.entries.last().map(|e| e.hash.clone()).unwrap_or_default(),
                });
            }
        }
    }
    let notes_valid = note_list.iter().filter(|n| n.valid_chain).count();
    Ok(IntegrityReport {
        generated_at: now_iso(),
        vault_sha256,
        vault_bytes: vault_bytes.len() as u64,
        vector_engine,
        vector_dim,
        chunk_vectors,
        memory_vectors,
        vector_index_sha256,
        notes: note_list,
        notes_valid,
        index_snapshot_docs,
        index_snapshot_sha256,
        export_format: "ionity-export/1 · ionity-vault/1 · ionity.ai/1.0".into(),
    })
}

// ---------------------------------------------------------------------------
// Agent path grants (extra drives / folders with read or write permission)
// ---------------------------------------------------------------------------

#[tauri::command]
async fn list_path_grants(state: State<'_, AppState>) -> Result<Vec<PathGrant>, String> {
    state.vault_read(|v| Ok(v.path_grants.clone()))
}

#[tauri::command]
async fn add_path_grant(state: State<'_, AppState>, path: String, mode: String) -> Result<Vec<PathGrant>, String> {
    let cleaned = path.trim().trim_matches('"').to_string();
    if cleaned.is_empty() {
        return Err("Choose a drive or folder to grant.".into());
    }
    let mode = mode.trim().to_lowercase();
    if !matches!(mode.as_str(), "read" | "write") {
        return Err("Grant mode must be 'read' or 'write'.".into());
    }
    let canonical = fs::canonicalize(&cleaned).map_err(|e| format!("Path not found: {e}"))?;
    if !canonical.is_dir() {
        return Err("Only drives or folders can be granted.".into());
    }
    let disp = display_path(&canonical);
    let actor = state.actor();
    let grants = state
        .vault_write(|vault, _| {
            if let Some(existing) = vault.path_grants.iter_mut().find(|g| g.path.eq_ignore_ascii_case(&disp)) {
                existing.mode = mode.clone();
                existing.added_at = now_iso();
            } else {
                vault.path_grants.push(PathGrant { path: disp.clone(), mode: mode.clone(), added_at: now_iso() });
            }
            push_activity(vault, "security", &format!("Agent path grant ({mode})"), &format!("{disp} · agent runs may access this path with {mode} permission"), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(vault.path_grants.clone())
        })?;
    let workspace = state.active_workspace();
    if let Some(ws) = workspace {
        let _ = notes::append_entry(&ws, &ws, &actor, NoteInput::new("security", &format!("Agent path permission granted ({mode})"), &format!("{disp} · {}", if mode == "write" { "read and write allowed in agent runs" } else { "read-only in agent runs" }), &format!("Path: {disp}\nMode: {mode}\nGranted by device {} ({})\nThe agent's prompt and environment receive this scope; read-only grants must not be written to.", actor.hostname, actor.username)).with_tags(vec!["security".into(), "agent".into(), "permission".into()]));
    }
    Ok(grants)
}

#[tauri::command]
async fn remove_path_grant(state: State<'_, AppState>, path: String) -> Result<Vec<PathGrant>, String> {
    let actor = state.actor();
    state.vault_write(|vault, _| {
        vault.path_grants.retain(|g| !g.path.eq_ignore_ascii_case(path.trim()));
        push_activity(vault, "security", "Agent path grant removed", &path, state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
        Ok(vault.path_grants.clone())
    })
}

// ---------------------------------------------------------------------------
// Skill commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn list_skills(state: State<'_, AppState>) -> Result<Vec<SkillRecord>, String> {
    state.vault_read(|vault| {
        let mut list = vault.skills.clone();
        list.sort_by(|a, b| b.builtin.cmp(&a.builtin).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        Ok(list)
    })
}

#[tauri::command]
fn read_skill(state: State<'_, AppState>, id: String) -> Result<SkillDetail, String> {
    let record = state.vault_read(|v| v.skills.iter().find(|s| s.id == id).cloned().ok_or_else(|| anyhow::anyhow!("Skill not found.")))?;
    let instructions = skills::read_instructions(&state.skills_dir(), &id).map_err(|e| format!("{e:#}"))?;
    Ok(SkillDetail { record, instructions })
}

#[tauri::command]
fn create_skill(state: State<'_, AppState>, name: String, description: String, instructions: String) -> Result<SkillRecord, String> {
    let dir = state.skills_dir();
    let actor = state.actor();
    let record = state.vault_write(|vault, _| {
        let record = skills::create_skill(&dir, vault, &name, &description, &instructions)?;
        push_activity(vault, "skill", &format!("Skill created: {}", record.name), &truncate_chars(&record.description, 180), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
        Ok(record)
    })?;
    log_to_active_note(&state, "skill", &format!("Skill added: {}", record.name), &record.description, &format!("Skill id: {}\nEnabled skills are injected into AEDi's system prompt and synced to the OpenCode engine as a skills path.", record.id), vec!["skill".into()]);
    Ok(record)
}

#[tauri::command]
fn import_skill(state: State<'_, AppState>, folder: String) -> Result<SkillRecord, String> {
    let dir = state.skills_dir();
    let actor = state.actor();
    let source = PathBuf::from(&folder);
    let record = state.vault_write(|vault, _| {
        let record = skills::import_skill_folder(&dir, vault, &source)?;
        push_activity(vault, "skill", &format!("Skill imported: {}", record.name), &truncate_chars(&record.description, 180), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
        Ok(record)
    })?;
    log_to_active_note(&state, "skill", &format!("Skill imported: {}", record.name), &record.description, &format!("Imported from: {}\nSkill id: {}", display_path(&source), record.id), vec!["skill".into(), "import".into()]);
    Ok(record)
}

#[tauri::command]
fn toggle_skill(state: State<'_, AppState>, id: String, enabled: bool) -> Result<SkillRecord, String> {
    let actor = state.actor();
    let record = state.vault_write(|vault, _| {
        let record = skills::set_enabled(vault, &id, enabled)?;
        push_activity(vault, "skill", &format!("Skill {}: {}", if enabled { "enabled" } else { "disabled" }, record.name), &truncate_chars(&record.description, 180), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
        Ok(record)
    })?;
    Ok(record)
}

#[tauri::command]
fn delete_skill(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let dir = state.skills_dir();
    let actor = state.actor();
    let name = state.vault_write(|vault, _| {
        let name = vault.skills.iter().find(|s| s.id == id).map(|s| s.name.clone()).ok_or_else(|| anyhow::anyhow!("Skill not found."))?;
        skills::delete_skill(&dir, vault, &id)?;
        push_activity(vault, "skill", &format!("Skill deleted: {name}"), "Custom skill removed from Fusion.", state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
        Ok(name)
    })?;
    log_to_active_note(&state, "skill", &format!("Skill removed: {name}"), "A custom skill was removed.", "Built-in skills can be disabled but never deleted. The log keeps this record.", vec!["skill".into()]);
    Ok(())
}

// ---------------------------------------------------------------------------
// Application entry point
// ---------------------------------------------------------------------------

/// Recognise a folder or `.ionity.ai` / HTML `.ai` document passed by Explorer ("Open with",
/// "Open in Ionity Fusion") or from a terminal. The frontend takes it after the vault is unlocked.
fn pending_open_from_args() -> Option<PendingOpen> {
    for arg in std::env::args().skip(1) {
        let trimmed = arg.trim().trim_matches('"');
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let path = PathBuf::from(trimmed);
        if path.is_dir() {
            let canonical = fs::canonicalize(&path).unwrap_or(path);
            return Some(PendingOpen { kind: "workspace".into(), path: display_path(&canonical) });
        }
        if path.is_file() {
            let name = path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
            if name.ends_with(".ai") {
                let canonical = fs::canonicalize(&path).unwrap_or(path);
                return Some(PendingOpen { kind: "file".into(), path: display_path(&canonical) });
            }
        }
    }
    None
}

#[tauri::command]
fn take_pending_open(state: State<'_, AppState>) -> Option<PendingOpen> {
    state.pending_open.lock().ok().and_then(|mut slot| slot.take())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            use tauri::Manager;
            let data_dir = app.path().app_data_dir()?;
            let resource_dir = app.path().resource_dir().unwrap_or_else(|_| PathBuf::from("."));
            let mut state = AppState::new(data_dir, resource_dir).map_err(|e| Box::<dyn std::error::Error>::from(format!("{e:#}")))?;
            if let Some(pending) = pending_open_from_args() {
                if let Ok(mut slot) = state.pending_open.lock() {
                    *slot = Some(pending);
                }
            }
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            take_pending_open,
            initialize_vault,
            unlock_vault,
            lock_vault,
            refresh_geolocation,
            update_preferences,
            set_download_dir,
            save_ai_settings,
            test_provider,
            set_opencode_path,
            get_engine_info,
            sync_opencode_config,
            get_legal_documents,
            read_legal_document,
            get_dashboard,
            open_workspace,
            index_workspace,
            get_workspace,
            workspace_tree,
            read_workspace_file,
            read_ionity_file,
            read_folder_note,
            append_folder_note,
            rag_search,
            list_memories,
            save_memory,
            delete_memory,
            get_memory_relations,
            export_vault,
            import_vault,
            list_chats,
            new_chat,
            select_chat,
            delete_chat,
            send_chat,
            list_skills,
            read_skill,
            create_skill,
            import_skill,
            toggle_skill,
            delete_skill,
            mcp::mcp_catalog,
            mcp::mcp_list_instances,
            mcp::add_mcp_connector,
            mcp::add_custom_connector,
            mcp::mcp_connect,
            mcp::mcp_disconnect,
            mcp::mcp_remove,
            mcp::mcp_auto_connect,
            mcp::mcp_test_connection,
            mcp::mcp_call_tool,
            providers::scan_ai_sources,
            providers::connect_ai_source,
            providers::save_provider_connection,
            providers::refresh_provider_models,
            providers::delete_provider_connection,
            providers::set_role,
            providers::get_ai_hub,
            providers::test_provider_connection,
            providers::test_role,
            aedi::get_aedi_state,
            aedi::run_aedi,
            aedi::save_subagent,
            aedi::toggle_subagent,
            aedi::delete_subagent,
            ionity_index::sync_ionity_index,
            ionity_index::ionity_index_status,
            ionity_index::query_ionity_index,
            get_integrity_report,
            cloud::get_cloud_status,
            cloud::save_cloud_config,
            cloud::google_sign_in,
            cloud::cloud_sign_out,
            cloud::cloud_backup,
            cloud::cloud_list_backups,
            cloud::cloud_download_backup,
            ml::record_feedback,
            ml::get_ml_status,
            ml::rebuild_ml_artifacts,
            list_path_grants,
            add_path_grant,
            remove_path_grant
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ionity Fusion");
}
