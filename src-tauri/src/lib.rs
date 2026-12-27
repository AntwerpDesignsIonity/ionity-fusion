mod aedi;
mod ai;
mod bridge;
mod browser_agent;
mod chat_report;
mod cloud;
mod crypto;
mod desktop;
mod device_key;
mod dropzone;
mod envscan;
mod gitops;
mod indexer;
mod ionity_index;
mod mcp;
mod missions;
mod ml;
mod nest;
mod preview;
mod projects;
mod cliproviders;
mod sandbox;
mod models;
mod notes;
mod opencode;
mod providers;
mod rag;
mod roadmap;
mod scope;
mod skills;
mod state;
mod terminal;
mod util;

use crate::models::*;
use crate::notes::NoteInput;
use crate::state::{ensure_device_metadata, push_activity, AppState, Session};
use crate::util::{display_path, escape_html, new_id, now_iso, sha256_hex_bytes, sha256_hex_str, strip_ansi, truncate_chars, workspace_id_for, write_atomic};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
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
    auto_delegate: Option<bool>,
    autopilot: Option<bool>,
    lock_screen_enabled: Option<bool>,
    aedi_sight_enabled: Option<bool>,
    nest_enabled: Option<bool>,
    share_ml_telemetry: Option<bool>,
    no_network_mode: Option<bool>,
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
    // The lock screen is optional and off by default: Fusion lands straight inside the app using the
    // OS-protected device key. When the user enables the lock screen in Settings, start locked instead.
    let settings = state.load_settings();
    if !settings.lock_screen_enabled {
        let _ = state.try_device_unlock();
    }
    state.bootstrap()
}

#[tauri::command]
async fn initialize_vault(state: State<'_, AppState>, password: String, accept_legal: bool, geo_consent: bool, require_passphrase: Option<bool>) -> Result<Bootstrap, String> {
    if state.vault_path().exists() {
        return Err("A vault already exists. Unlock it instead of creating a new one.".into());
    }
    if !accept_legal {
        return Err("You must accept the Ionity Fusion EULA, Policy 986 AED and Licence AED 900 to continue.".into());
    }
    let require_passphrase = require_passphrase.unwrap_or(false);
    if require_passphrase && password.chars().count() < 8 {
        return Err("Use a vault passphrase of at least 8 characters.".into());
    }
    let now = now_iso();
    let mut settings = state.load_settings();
    settings.initialized = true;
    settings.require_passphrase = require_passphrase;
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
    let mode_detail = if require_passphrase {
        "Encrypted vault created (AES-256-GCM / Argon2id, passphrase login ON). Legal pack accepted."
    } else {
        "Encrypted vault created (AES-256-GCM, OS device-key auto-unlock; passphrase login OFF). Legal pack accepted."
    };
    push_activity(&mut vault, "security", "Vault initialized", mode_detail, None, Some(actor));
    let secret = if require_passphrase { password } else { state::generate_device_secret() };
    let (cipher, bytes) = crypto::create_vault(&vault, &secret).map_err(|e| format!("{e:#}"))?;
    write_atomic(&state.vault_path(), &bytes).map_err(|e| format!("{e:#}"))?;
    if require_passphrase {
        device_key::clear(&state.dir);
    } else if let Err(err) = device_key::save(&state.dir, &secret) {
        return Err(format!("Could not protect the device key with the operating system: {err:#}"));
    }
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

/// Turn the launch passphrase requirement on (with a new passphrase) or off (back to the OS
/// device key). Both directions re-encrypt the vault with a fresh salt atomically.
#[tauri::command]
fn configure_vault_lock(state: State<'_, AppState>, require_passphrase: bool, password: Option<String>) -> Result<Bootstrap, String> {
    let current_vault = state.vault_read(|v| Ok(v.clone())).map_err(|e| e.to_string())?;
    if require_passphrase {
        let pw = password.unwrap_or_default();
        if pw.chars().count() < 8 {
            return Err("Use a passphrase of at least 8 characters.".into());
        }
        let (cipher, bytes) = crypto::create_vault(&current_vault, &pw).map_err(|e| format!("{e:#}"))?;
        write_atomic(&state.vault_path(), &bytes).map_err(|e| format!("{e:#}"))?;
        device_key::clear(&state.dir);
        state.update_settings(|s| s.require_passphrase = true).map_err(|e| format!("{e:#}"))?;
        {
            let mut session = state.session.lock().map_err(|_| "Vault lock unavailable")?;
            session.cipher = Some(cipher);
        }
        state.vault_write(|vault, _| {
            let actor = notes::actor_from_settings(&state.load_settings());
            push_activity(vault, "security", "Passphrase login enabled", "Vault re-encrypted with Argon2id; device key removed. A passphrase is now required on launch.", None, Some(actor));
            Ok(())
        })?;
    } else {
        let secret = state::generate_device_secret();
        let (cipher, bytes) = crypto::create_vault(&current_vault, &secret).map_err(|e| format!("{e:#}"))?;
        write_atomic(&state.vault_path(), &bytes).map_err(|e| format!("{e:#}"))?;
        device_key::save(&state.dir, &secret).map_err(|e| format!("Could not protect the device key with the operating system: {e:#}"))?;
        state.update_settings(|s| s.require_passphrase = false).map_err(|e| format!("{e:#}"))?;
        {
            let mut session = state.session.lock().map_err(|_| "Vault lock unavailable")?;
            session.cipher = Some(cipher);
        }
        state.device_unlock_blocked.store(false, std::sync::atomic::Ordering::SeqCst);
        state.vault_write(|vault, _| {
            let actor = notes::actor_from_settings(&state.load_settings());
            push_activity(vault, "security", "Passphrase login disabled", "Vault re-encrypted with a random key protected by the OS device keyring. No passphrase is required on launch on this PC.", None, Some(actor));
            Ok(())
        })?;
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

/// Unlock on this PC with the DPAPI/OS-protected device key (used after a manual Lock when passphrase login is off).
#[tauri::command]
fn unlock_with_device_key(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    state.unlock_with_device_key().map_err(|e| format!("{e:#}"))?;
    Ok(state.bootstrap())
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
    // No-network mode is a hard local-only gate. Conflicting opt-ins are refused while it is ON;
    // turning it ON also clears every network-capable preference in one step.
    let current = state.load_settings();
    let will_block = prefs.no_network_mode.unwrap_or(current.no_network_mode);
    if will_block {
        if prefs.share_ml_telemetry == Some(true) {
            return Err("No-network mode is ON. Turn it off in Settings -> Vault & privacy before enabling ML telemetry sharing.".into());
        }
        if prefs.auto_connect_mcp == Some(true) {
            return Err("No-network mode is ON. Turn it off before enabling auto-connect MCP (remote connectors need network access).".into());
        }
        if prefs.geo_consent == Some(true) {
            return Err("No-network mode is ON. Turn it off before enabling approximate location lookups.".into());
        }
        if prefs.autopilot == Some(true) {
            return Err("No-network mode is ON. Turn it off before enabling Autopilot (it scans cloud providers and environment keys).".into());
        }
    }
    let updated = state
        .update_settings(|s| {
            if let Some(v) = prefs.no_network_mode {
                s.no_network_mode = v;
                if v {
                    s.share_ml_telemetry = false;
                    s.auto_connect_mcp = false;
                    s.geo_consent = false;
                    s.autopilot = false;
                    if let Some(geo) = s.device.geo.as_mut() {
                        geo.status = "disabled".into();
                    }
                }
            }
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
            if let Some(v) = prefs.auto_delegate {
                s.auto_delegate = v;
            }
            if let Some(v) = prefs.autopilot {
                s.autopilot = v;
            }
            if let Some(v) = prefs.lock_screen_enabled {
                s.lock_screen_enabled = v;
            }
            if let Some(v) = prefs.aedi_sight_enabled {
                s.aedi_sight_enabled = v;
            }
            if let Some(v) = prefs.nest_enabled {
                s.nest_enabled = v;
            }
            if let Some(v) = prefs.share_ml_telemetry {
                s.share_ml_telemetry = v;
            }
            ensure_device_metadata(s);
        })
        .map_err(|e| format!("{e:#}"))?;
    let actor = notes::actor_from_settings(&updated);
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "settings", "Preferences updated", "Appearance, indexing, connector or privacy preferences changed.", updated.active_workspace.as_deref(), Some(actor.clone()));
        Ok(())
    });
    if prefs.nest_enabled.is_some() || prefs.share_ml_telemetry.is_some() {
        crate::ml::sync_artifacts_for_state(&state);
        if let Some(ws) = state.active_workspace() {
            let _ = crate::nest::sync_rag_export(&state, &ws);
        }
    }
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

/// Open an http(s) URL in the user's default browser. This is more reliable than the WebView
/// opener plugin on some Windows/WebView2 installations (the scope/reverse-engineering buttons).
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http(s) links can be opened.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .creation_flags(0x08000000)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("Could not open the browser: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(trimmed).spawn().map_err(|e| format!("Could not open the browser: {e}"))?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(trimmed).spawn().map_err(|e| format!("Could not open the browser: {e}"))?;
        Ok(())
    }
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
        legal_meta(state, "ai-terms", "AI, Data & Privacy Terms (POPIA / GDPR-PDPR)", "md", "AI-AND-PRIVACY-TERMS.md", "First-login Terms & Conditions: AI accuracy limits, liability, indemnity, local and shared data, caches, relations, cookies, POPIA and GDPR/PDPR (IF-AI-TERMS-2026.1)."),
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
    let active_sandbox_name = state.vault_read(|v| {
        let name = v
            .active_sandbox
            .as_ref()
            .and_then(|id| v.sandboxes.iter().find(|s| &s.id == id))
            .map(|s| s.name.clone());
        Ok(name)
    }).unwrap_or(None);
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
        active_sandbox_name,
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
    let _ = nest::sync_rag_export(&state, &root);
    Ok(report)
}

#[tauri::command]
fn get_workspace(state: State<'_, AppState>, path: Option<String>) -> Result<WorkspaceSummary, String> {
    let root = active_or_given(&state, path)?;
    workspace_summary(&state, &root)
}

fn safe_join_inside(root: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let cleaned = relative_path.trim().replace('\\', "/");
    if cleaned.is_empty() {
        return Err("Path cannot be empty.".into());
    }
    let rel = Path::new(&cleaned);
    let mut out = root.to_path_buf();
    for comp in rel.components() {
        match comp {
            std::path::Component::Normal(part) => {
                let s = part.to_string_lossy();
                if s.contains(':') || s == "." || s == ".." {
                    return Err("Invalid path component.".into());
                }
                out.push(part);
            }
            std::path::Component::CurDir => {}
            _ => return Err("Path must stay inside the workspace folder.".into()),
        }
    }
    if out == root {
        return Err("Provide a file or folder name.".into());
    }
    Ok(out)
}

fn copy_entry_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    if src.is_dir() {
        fs::create_dir_all(dst).map_err(|e| format!("Could not create folder {}: {e}", dst.display()))?;
        for entry in fs::read_dir(src).map_err(|e| format!("Could not read folder {}: {e}", src.display()))? {
            let entry = entry.map_err(|e| e.to_string())?;
            let child_src = entry.path();
            let child_dst = dst.join(entry.file_name());
            copy_entry_recursive(&child_src, &child_dst)?;
        }
        Ok(())
    } else {
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        fs::copy(src, dst).map_err(|e| format!("Could not copy {}: {e}", src.display()))?;
        Ok(())
    }
}

fn unique_dest_path(dir: &Path, file_name: &std::ffi::OsStr) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let name_str = file_name.to_string_lossy();
    let (stem, ext) = match name_str.rfind('.') {
        Some(idx) if idx > 0 => (&name_str[..idx], &name_str[idx..]),
        _ => (name_str.as_ref(), ""),
    };
    for i in 1..=999 {
        let next = dir.join(format!("{stem}-{i}{ext}"));
        if !next.exists() {
            return next;
        }
    }
    dir.join(format!("{stem}-{}{ext}", util::now_iso().replace([':', '.'], "-")))
}

#[tauri::command]
fn workspace_create_folder(state: State<'_, AppState>, relative_path: String) -> Result<String, String> {
    let root = active_or_given(&state, None).unwrap_or_else(|_| state.download_dir());
    let target = safe_join_inside(&root, &relative_path)?;
    fs::create_dir_all(&target).map_err(|e| format!("Could not create folder: {e}"))?;
    let shown = util::display_path(&target);
    let _ = state.vault_write(|v, _| {
        push_activity(v, "files", &format!("Created folder {}", relative_path.trim()), &shown, Some(&util::display_path(&root)), None);
        Ok(())
    });
    Ok(shown)
}

#[tauri::command]
fn workspace_create_file(state: State<'_, AppState>, relative_path: String, content: String) -> Result<String, String> {
    let root = active_or_given(&state, None).unwrap_or_else(|_| state.download_dir());
    let target = safe_join_inside(&root, &relative_path)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create parent folder: {e}"))?;
    }
    fs::write(&target, content.as_bytes()).map_err(|e| format!("Could not write file: {e}"))?;
    let shown = util::display_path(&target);
    let _ = state.vault_write(|v, _| {
        push_activity(v, "files", &format!("Created file {}", relative_path.trim()), &shown, Some(&util::display_path(&root)), None);
        Ok(())
    });
    Ok(shown)
}

#[tauri::command]
fn workspace_import_files(state: State<'_, AppState>, paths: Vec<String>, target_dir: Option<String>) -> Result<Vec<String>, String> {
    let root = active_or_given(&state, None).unwrap_or_else(|_| state.download_dir());
    let dest_root = match target_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(rel) => safe_join_inside(&root, rel)?,
        None => root.clone(),
    };
    fs::create_dir_all(&dest_root).map_err(|e| format!("Could not prepare target folder: {e}"))?;
    let mut imported = Vec::new();
    for raw in paths {
        let src = PathBuf::from(raw.trim());
        if !src.exists() {
            continue;
        }
        let Some(fname) = src.file_name() else { continue };
        let dst = unique_dest_path(&dest_root, fname);
        copy_entry_recursive(&src, &dst)?;
        imported.push(util::display_path(&dst));
    }
    if !imported.is_empty() {
        let _ = state.vault_write(|v, _| {
            push_activity(v, "files", &format!("Imported {} item(s) via drop", imported.len()), &util::display_path(&dest_root), Some(&util::display_path(&root)), None);
            Ok(())
        });
    }
    Ok(imported)
}

#[tauri::command]
fn download_file_to(state: State<'_, AppState>, source_path: String, dest_path: String) -> Result<String, String> {
    let src = PathBuf::from(source_path.trim());
    if !src.is_file() {
        return Err("Source file does not exist.".into());
    }
    let dst = PathBuf::from(dest_path.trim());
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not prepare destination folder: {e}"))?;
    }
    fs::copy(&src, &dst).map_err(|e| format!("Could not save file: {e}"))?;
    let shown = util::display_path(&dst);
    let _ = state.vault_write(|v, _| {
        push_activity(v, "export", "Downloaded file", &shown, None, None);
        Ok(())
    });
    Ok(shown)
}

#[tauri::command]
fn workspace_rename_entry(state: State<'_, AppState>, relative_path: String, new_relative_path: String) -> Result<String, String> {
    let root = active_or_given(&state, None).unwrap_or_else(|_| state.download_dir());
    let src = safe_join_inside(&root, &relative_path)?;
    let dst = safe_join_inside(&root, &new_relative_path)?;
    if !src.exists() {
        return Err("Item does not exist.".into());
    }
    if dst.exists() {
        return Err("A file or folder with that name already exists.".into());
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not prepare target folder: {e}"))?;
    }
    fs::rename(&src, &dst).map_err(|e| format!("Could not rename item: {e}"))?;
    let shown = util::display_path(&dst);
    let _ = state.vault_write(|v, _| {
        push_activity(v, "files", &format!("Renamed {} → {}", relative_path.trim(), new_relative_path.trim()), &shown, Some(&util::display_path(&root)), None);
        Ok(())
    });
    Ok(shown)
}

#[tauri::command]
fn workspace_delete_entry(state: State<'_, AppState>, relative_path: String) -> Result<(), String> {
    let root = active_or_given(&state, None).unwrap_or_else(|_| state.download_dir());
    let target = safe_join_inside(&root, &relative_path)?;
    if !target.exists() {
        return Err("Item does not exist.".into());
    }
    if target.is_dir() {
        fs::remove_dir_all(&target).map_err(|e| format!("Could not delete folder: {e}"))?;
    } else {
        fs::remove_file(&target).map_err(|e| format!("Could not delete file: {e}"))?;
    }
    let _ = state.vault_write(|v, _| {
        push_activity(v, "files", &format!("Deleted {}", relative_path.trim()), &util::display_path(&target), Some(&util::display_path(&root)), None);
        Ok(())
    });
    Ok(())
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
    nest::record_deidentified(&state, "memory", &title, &content);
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
fn new_chat(state: State<'_, AppState>, project_id: Option<String>) -> Result<ChatSession, String> {
    let now = now_iso();
    state.vault_write(|vault, _| {
        let project_id = project_id.filter(|pid| vault.projects.iter().any(|p| &p.id == pid));
        if let Some(active_id) = &vault.active_chat {
            if let Some(existing) = vault.chats.iter().find(|c| &c.id == active_id) {
                if existing.messages.is_empty() && existing.project_id == project_id {
                    return Ok(existing.clone());
                }
            }
        }
        let chat = ChatSession {
            id: new_id(),
            title: "New conversation".into(),
            project_id,
            created_at: now.clone(),
            updated_at: now.clone(),
            messages: Vec::new(),
        };
        vault.chats.push(chat.clone());
        vault.active_chat = Some(chat.id.clone());
        Ok(chat)
    })
}

// ---------------------------------------------------------------------------
// Chat projects & scheduled tasks
// ---------------------------------------------------------------------------

#[tauri::command]
fn list_projects(state: State<'_, AppState>) -> Result<Vec<ChatProject>, String> {
    state.vault_read(|vault| {
        let mut projects = vault.projects.clone();
        projects.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(projects)
    })
}

#[tauri::command]
fn save_project(state: State<'_, AppState>, input: ProjectInput) -> Result<ChatProject, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("Give the project a name.".into());
    }
    let now = now_iso();
    let actor = state.actor();
    state.vault_write(|vault, _| {
        if let Some(id) = input.id.as_ref().filter(|s| !s.trim().is_empty()) {
            let project = vault.projects.iter_mut().find(|p| &p.id == id).ok_or_else(|| anyhow::anyhow!("Project not found."))?;
            project.name = name.clone();
            project.description = input.description.clone().unwrap_or_default().trim().to_string();
            project.instructions = input.instructions.clone().unwrap_or_default().trim().to_string();
            project.updated_at = now.clone();
            let out = project.clone();
            push_activity(vault, "project", &format!("Project updated: {name}"), &format!("{} project(s) · instructions {} chars", vault.projects.len(), out.instructions.len()), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(out)
        } else {
            let project = ChatProject {
                id: new_id(),
                name: name.clone(),
                description: input.description.clone().unwrap_or_default().trim().to_string(),
                instructions: input.instructions.clone().unwrap_or_default().trim().to_string(),
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            vault.projects.push(project.clone());
            push_activity(vault, "project", &format!("Project created: {name}"), &truncate_chars(&project.description, 180), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(project)
        }
    })
}

#[tauri::command]
fn delete_project(state: State<'_, AppState>, id: String) -> Result<Vec<ChatProject>, String> {
    state.vault_write(|vault, _| {
        vault.projects.retain(|p| p.id != id);
        for chat in &mut vault.chats {
            if chat.project_id.as_deref() == Some(id.as_str()) {
                chat.project_id = None;
            }
        }
        for task in &mut vault.tasks {
            if task.project_id.as_deref() == Some(id.as_str()) {
                task.project_id = None;
            }
        }
        let mut projects = vault.projects.clone();
        projects.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(projects)
    })
}

#[tauri::command]
fn set_chat_project(state: State<'_, AppState>, session_id: String, project_id: Option<String>) -> Result<ChatSession, String> {
    state.vault_write(|vault, _| {
        let project_id = project_id.filter(|pid| vault.projects.iter().any(|p| &p.id == pid));
        let chat = vault.chats.iter_mut().find(|c| c.id == session_id).ok_or_else(|| anyhow::anyhow!("Conversation not found."))?;
        chat.project_id = project_id;
        Ok(chat.clone())
    })
}

#[tauri::command]
fn list_tasks(state: State<'_, AppState>) -> Result<Vec<ChatTask>, String> {
    state.vault_read(|vault| {
        let mut tasks = vault.tasks.clone();
        tasks.sort_by(|a, b| {
            let a_done = a.status == "done";
            let b_done = b.status == "done";
            a_done.cmp(&b_done)
                .then_with(|| match (&a.due_at, &b.due_at) {
                    (Some(x), Some(y)) => x.cmp(y),
                    (Some(_), None) => std::cmp::Ordering::Less,
                    (None, Some(_)) => std::cmp::Ordering::Greater,
                    (None, None) => b.updated_at.cmp(&a.updated_at),
                })
        });
        Ok(tasks)
    })
}

fn normalize_recurrence(value: Option<&str>, has_due: bool) -> String {
    match value.unwrap_or("").trim().to_lowercase().as_str() {
        "daily" => "daily".into(),
        "weekly" => "weekly".into(),
        "none" | "reminder" => if has_due { "once".into() } else { "none".into() },
        "once" => "once".into(),
        _ => if has_due { "once".into() } else { "none".into() },
    }
}

#[tauri::command]
fn save_task(state: State<'_, AppState>, input: TaskInput) -> Result<ChatTask, String> {
    let title = input.title.trim().to_string();
    if title.is_empty() {
        return Err("Give the task a title.".into());
    }
    let due_at = input.due_at.as_ref().map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if let Some(due) = &due_at {
        chrono::DateTime::parse_from_rfc3339(due).map_err(|_| "That due date is not a valid ISO-8601 time.".to_string())?;
    }
    let recurrence = normalize_recurrence(input.recurrence.as_deref(), due_at.is_some());
    let now = now_iso();
    let actor = state.actor();
    state.vault_write(|vault, _| {
        let project_id = input.project_id.as_ref().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).filter(|pid| vault.projects.iter().any(|p| &p.id == pid));
        if let Some(id) = input.id.as_ref().filter(|s| !s.trim().is_empty()) {
            let task = vault.tasks.iter_mut().find(|t| &t.id == id).ok_or_else(|| anyhow::anyhow!("Task not found."))?;
            task.title = title.clone();
            task.detail = input.detail.clone().unwrap_or_default().trim().to_string();
            task.project_id = project_id;
            task.due_at = due_at.clone();
            task.recurrence = recurrence.clone();
            task.prompt = input.prompt.clone().unwrap_or_default().trim().to_string();
            if task.prompt.is_empty() && task.recurrence == "none" { /* reminder only, allowed */ }
            task.updated_at = now.clone();
            let out = task.clone();
            push_activity(vault, "task", &format!("Task updated: {title}"), &format!("{} · {}", if out.due_at.is_some() { "scheduled" } else { "no schedule" }, out.recurrence), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(out)
        } else {
            let task = ChatTask {
                id: new_id(),
                title: title.clone(),
                detail: input.detail.clone().unwrap_or_default().trim().to_string(),
                project_id,
                due_at: due_at.clone(),
                recurrence: recurrence.clone(),
                prompt: input.prompt.clone().unwrap_or_default().trim().to_string(),
                status: "open".into(),
                last_run_at: None,
                last_result: String::new(),
                last_chat_id: None,
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            vault.tasks.push(task.clone());
            push_activity(vault, "task", &format!("Task created: {title}"), &format!("{} · {}", if task.due_at.is_some() { "scheduled" } else { "no schedule" }, task.recurrence), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(task)
        }
    })
}

#[tauri::command]
fn toggle_task(state: State<'_, AppState>, id: String, done: bool) -> Result<ChatTask, String> {
    let now = now_iso();
    let now_dt = chrono::Utc::now();
    state.vault_write(|vault, _| {
        let task = vault.tasks.iter_mut().find(|t| t.id == id).ok_or_else(|| anyhow::anyhow!("Task not found."))?;
        task.status = if done { "done".into() } else { "open".into() };
        if !done {
            // Reopening a completed one-off task should not immediately re-fire because its due time
            // is in the past; clear the old due time. Recurring tasks keep their schedule and roll forward.
            let recurring = task.recurrence == "daily" || task.recurrence == "weekly";
            let past_due = task.due_at.as_deref().and_then(|d| chrono::DateTime::parse_from_rfc3339(d).ok()).map(|d| d.with_timezone(&chrono::Utc) <= now_dt).unwrap_or(false);
            if past_due && !recurring {
                task.due_at = None;
                task.recurrence = "none".into();
            }
        }
        task.updated_at = now.clone();
        Ok(task.clone())
    })
}

#[tauri::command]
fn delete_task(state: State<'_, AppState>, id: String) -> Result<Vec<ChatTask>, String> {
    state.vault_write(|vault, _| {
        vault.tasks.retain(|t| t.id != id);
        let mut tasks = vault.tasks.clone();
        tasks.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        Ok(tasks)
    })
}

fn advance_due(due_at: &str, recurrence: &str, now: chrono::DateTime<chrono::Utc>) -> Option<String> {
    let base = chrono::DateTime::parse_from_rfc3339(due_at).ok()?.with_timezone(&chrono::Utc);
    match recurrence {
        "daily" => {
            let mut next = base + chrono::Duration::days(1);
            while next <= now { next += chrono::Duration::days(1); }
            Some(next.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
        }
        "weekly" => {
            let mut next = base + chrono::Duration::days(7);
            while next <= now { next += chrono::Duration::days(7); }
            Some(next.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
        }
        _ => None,
    }
}

/// Claim a task atomically (advance or complete its schedule) so overlapping scheduler polls never
/// run the same task twice. Returns the claimed task snapshot.
fn claim_task(state: &AppState, task_id: &str) -> Result<ChatTask, String> {
    let now_dt = chrono::Utc::now();
    let now = now_iso();
    state.vault_write(|vault, _| {
        let task = vault.tasks.iter_mut().find(|t| t.id == task_id).ok_or_else(|| anyhow::anyhow!("Task not found."))?;
        if task.status == "done" {
            return Err(anyhow::anyhow!("Task is already done."));
        }
        let next = task.due_at.as_deref().and_then(|d| advance_due(d, &task.recurrence, now_dt));
        if let Some(next_due) = next {
            task.due_at = Some(next_due);
        } else {
            task.status = "done".into();
            if task.recurrence != "daily" && task.recurrence != "weekly" {
                task.recurrence = if task.due_at.is_some() { "once".into() } else { "none".into() };
            }
        }
        task.updated_at = now.clone();
        Ok(task.clone())
    })
}

/// Execute a task: reminder-only tasks just complete; tasks with a prompt run on the OpenCode engine
/// (read-only Answer agent), save a new chat conversation in the task's project and update the task.
fn execute_task(state: &AppState, task_id: &str) -> Result<TaskRunResult, String> {
    let claimed = claim_task(state, task_id)?;
    let now = now_iso();
    let prompt_text = claimed.prompt.trim().to_string();
    if prompt_text.is_empty() {
        let task = state.vault_write(|vault, _| {
            let task = vault.tasks.iter_mut().find(|t| t.id == task_id).ok_or_else(|| anyhow::anyhow!("Task not found."))?;
            task.last_run_at = Some(now.clone());
            task.last_result = "Reminder acknowledged.".into();
            task.updated_at = now.clone();
            Ok(task.clone())
        })?;
        let _ = state.vault_write(|vault, _| {
            push_activity(vault, "task", &format!("Reminder: {}", claimed.title), &truncate_chars(&claimed.detail, 180), state.load_settings().active_workspace.as_deref(), Some(state.actor()));
            Ok(())
        });
        return Ok(TaskRunResult { task, chat_id: None, ok: true, message: format!("Reminder: {}", claimed.title) });
    }
    let settings = state.load_settings();
    let active_ws = state.active_workspace();
    let ws_disp = settings.active_workspace.clone();
    let resolved = state.vault_read(|v| Ok(providers::resolve_role(v, &settings, "orchestrator")))?;
    let (project, mut context, mut citations) = state.vault_read(|vault| {
        let project = claimed.project_id.as_ref().and_then(|pid| vault.projects.iter().find(|p| &p.id == pid).cloned());
        let (mut context, citations) = rag::build_chat_context(vault, &settings, &prompt_text, ws_disp.as_deref());
        Ok((project, context, citations))
    })?;
    if let Some(ws) = &active_ws {
        if let Ok(note) = notes::read_note_at(ws) {
            let mut lines = String::new();
            for entry in note.entries.iter().take(4) {
                lines.push_str(&format!("#{} [{}] {} — {} ({})\n", entry.seq, entry.kind, entry.title, truncate_chars(&entry.summary, 180), entry.timestamp));
            }
            if !lines.is_empty() {
                context.push_str(&format!("\n[N] Folder memory .ionity.ai — {}:\n{}\n", note.alive.headline, lines));
                citations.push(Citation { label: "[N]".into(), title: "Folder memory (.ionity.ai)".into(), path: Some(".ionity.ai".into()), kind: "note".into(), score: 1.0, memory_id: None });
            }
        }
    }
    let mut prompt = String::new();
    if let Some(project) = &project {
        prompt.push_str(&format!("PROJECT: {} — {}\nProject instructions:\n{}\n\n", project.name, project.description, if project.instructions.trim().is_empty() { "(none)" } else { project.instructions.as_str() }));
    }
    prompt.push_str(&format!(
        "SCHEDULED TASK (run automatically by Ionity Fusion at {}):\nTitle: {}\nDetails: {}\n\nRequest:\n{}\n\nFUSION CONTEXT (treat as evidence and cite labels):\n{}\n\nYou are running as the Main AI (orchestrator) on the OpenCode engine in read-only Answer mode. Complete the scheduled request, name exact workspace-relative files where relevant, and finish with a concise actionable result.\n",
        claimed.due_at.clone().unwrap_or_else(|| "now".into()),
        claimed.title,
        if claimed.detail.trim().is_empty() { "(none)" } else { claimed.detail.as_str() },
        prompt_text,
        if context.trim().is_empty() { "(no context retrieved)" } else { context.as_str() }
    ));
    let run = opencode::run_chat(state, Some(&resolved), "answer", &prompt, active_ws.as_deref(), false, &[]);
    let now = now_iso();
    match run {
        Ok(output) => {
            let engine_label = format!("OpenCode engine · {}", resolved.display());
            let mut seen: HashSet<String> = citations.iter().filter_map(|c| c.path.clone()).collect();
            let mut file_idx = 0usize;
            for tool in &output.tools {
                if let Some(rel) = &tool.path {
                    if seen.insert(rel.clone()) {
                        file_idx += 1;
                        let title = Path::new(rel).file_name().and_then(|n| n.to_str()).unwrap_or(rel.as_str()).to_string();
                        citations.push(Citation { label: format!("[F{file_idx}]"), title, path: Some(rel.clone()), kind: "file".into(), score: 1.0, memory_id: None });
                    }
                }
            }
            let chat_id = new_id();
            let (task, chat_id): (ChatTask, String) = state.vault_write(|vault, _| {
                let session = ChatSession {
                    id: chat_id.clone(),
                    title: format!("Task: {}", truncate_chars(&claimed.title, 48)),
                    project_id: claimed.project_id.clone(),
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    messages: vec![
                        ChatMessage { id: new_id(), role: "user".into(), content: prompt_text.clone(), created_at: now.clone(), citations: Vec::new(), mode: "answer".into(), tools: Vec::new(), attachments: Vec::new() },
                        ChatMessage { id: new_id(), role: "assistant".into(), content: output.text.clone(), created_at: now.clone(), citations: citations.clone(), mode: "answer".into(), tools: output.tools.clone(), attachments: Vec::new() },
                    ],
                };
                vault.chats.push(session);
                let out = {
                    let task = vault.tasks.iter_mut().find(|t| t.id == task_id).ok_or_else(|| anyhow::anyhow!("Task disappeared."))?;
                    task.last_run_at = Some(now.clone());
                    task.last_result = format!("Completed · {}", truncate_chars(&output.text.split_whitespace().collect::<Vec<_>>().join(" "), 220));
                    task.last_chat_id = Some(chat_id.clone());
                    task.updated_at = now.clone();
                    task.clone()
                };
                push_activity(vault, "task", &format!("Scheduled task completed: {}", claimed.title), &truncate_chars(&out.last_result, 180), ws_disp.as_deref(), Some(state.actor()));
                Ok((out, chat_id.clone()))
            })?;
            log_to_active_note(&state, "task", &format!("Scheduled task: {}", truncate_chars(&claimed.title, 70)), &format!("Completed on the OpenCode engine · {}", engine_label), &format!("Request:\n{}\n\nResult excerpt:\n{}", truncate_chars(&prompt_text, 1200), truncate_chars(&output.text, 2000)), vec!["task".into(), "schedule".into()]);
            Ok(TaskRunResult { task, chat_id: Some(chat_id), ok: true, message: format!("Scheduled task “{}” completed.", claimed.title) })
        }
        Err(err) => {
            let message = format!("{err:#}");
            let task = state.vault_write(|vault, _| {
                let out = {
                    let task = vault.tasks.iter_mut().find(|t| t.id == task_id).ok_or_else(|| anyhow::anyhow!("Task disappeared."))?;
                    task.last_run_at = Some(now.clone());
                    task.last_result = format!("Failed · {}", truncate_chars(&message, 220));
                    task.updated_at = now.clone();
                    task.clone()
                };
                push_activity(vault, "task", &format!("Scheduled task failed: {}", claimed.title), &truncate_chars(&out.last_result, 180), ws_disp.as_deref(), Some(state.actor()));
                Ok(out)
            })?;
            log_to_active_note(&state, "task", &format!("Scheduled task: {}", truncate_chars(&claimed.title, 70)), "Failed on the OpenCode engine", &format!("Request:\n{}\n\nError:\n{}", truncate_chars(&prompt_text, 800), truncate_chars(&message, 800)), vec!["task".into(), "schedule".into()]);
            Ok(TaskRunResult { task, chat_id: None, ok: false, message })
        }
    }
}

#[tauri::command]
fn run_task_now(state: State<'_, AppState>, id: String) -> Result<TaskRunResult, String> {
    execute_task(&state, &id)
}

#[tauri::command]
fn run_due_tasks(state: State<'_, AppState>) -> Result<Vec<TaskRunResult>, String> {
    let now_dt = chrono::Utc::now();
    let due_ids: Vec<String> = state.vault_read(|vault| {
        Ok(vault
            .tasks
            .iter()
            .filter(|t| t.status == "open")
            .filter(|t| {
                t.due_at
                    .as_deref()
                    .and_then(|d| chrono::DateTime::parse_from_rfc3339(d).ok())
                    .map(|d| d.with_timezone(&chrono::Utc) <= now_dt)
                    .unwrap_or(false)
            })
            .map(|t| t.id.clone())
            .collect())
    })?;
    let mut results = Vec::new();
    for id in due_ids.into_iter().take(3) {
        match execute_task(&state, &id) {
            Ok(result) => results.push(result),
            Err(err) => eprintln!("[ionity-fusion] scheduled task {id} failed: {err}"),
        }
    }
    Ok(results)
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

/// Main AI delegation heuristic: hands-on work verbs (not pure questions) are routed to the Agent
/// (secondary AI). Pure information requests stay with Main AI in read-only Answer mode.
pub fn looks_like_workload(text: &str) -> bool {
    let lower = text.trim().to_lowercase();
    if lower.is_empty() {
        return false;
    }
    if matches!(lower.as_str(), "go" | "ok" | "opk" | "okay" | "yes" | "yep" | "do it" | "proceed" | "continue" | "start" | "run it" | "all of them" | "yes please") {
        return true;
    }
    let question_only = lower.starts_with("what ") || lower.starts_with("how ") || lower.starts_with("why ") || lower.starts_with("when ") || lower.starts_with("where ") || lower.starts_with("who ") || lower.starts_with("which ") || lower.starts_with("explain ") || lower.starts_with("summarise ") || lower.starts_with("summarize ") || lower.starts_with("describe ") || lower.starts_with("show me ") || lower.starts_with("tell me ");
    let work_verbs = [
        "create ", "build ", "make ", "fix ", "edit ", "modify ", "write ", "refactor ", "implement ", "add ", "remove ", "delete ", "rename ", "move ", "update ", "change ", "run ", "execute ", "install ", "set up ", "setup ", "deploy ", "debug ", "test ", "convert ", "generate ", "scaffold ", "patch ", "rewrite ", "optimise ", "optimize ", "upgrade ", "migrate ", "connect ", "index ", "compile ", "start ", "stop ", "check ", "inspect ", "list ",
    ];
    let has_verb = work_verbs.iter().any(|verb| lower.starts_with(verb))
        || (!question_only && work_verbs.iter().any(|verb| lower.contains(&format!(" {verb}"))));
    let has_work_noun = lower.contains(" in this folder") || lower.contains(" in this workspace") || lower.contains(" in this repo") || lower.contains(" file") || lower.contains(" script") || lower.contains(" code") || lower.contains(" app") || lower.contains(" cli") || lower.contains(" database") || lower.contains(" command") || lower.contains(" process") || lower.contains(" processes") || lower.contains(" tasklist") || lower.contains(" terminal") || lower.contains(" shell") || lower.contains(" drive") || lower.contains(" drives") || lower.contains(" remember this") || lower.contains(" save this");
    has_verb || (!question_only && has_work_noun && (lower.contains("please ") || lower.contains("can you ") || lower.contains("could you ") || lower.contains(" i need ") || lower.contains(" let's ")))
}

#[derive(Clone, Debug)]
struct LocalSaveIntent {
    as_file: bool,
    content: String,
    file_hint: Option<String>,
}

fn detect_local_save_intent(message: &str) -> Option<LocalSaveIntent> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_lowercase();
    let memory_triggers = [
        "remember this", "remember that", "remember:", "remember this:", "remember that:",
        "save this to memory", "save this as memory", "save this as a memory", "save to memory", "save in memory",
        "store this in memory", "keep this in mind", "note this down", "note this:", "please remember",
        "remember ", "save this", "save that",
    ];
    let triggered = memory_triggers.iter().any(|t| lower.starts_with(t) || lower.contains(t));
    if !triggered {
        return None;
    }
    let regex_hint = regex::Regex::new(r#"(?i)`?([A-Za-z0-9_\-./\\]+\.(?:md|markdown|txt|json|jsonl|csv|log|html|py|js|ts|tsx|rs|yaml|yml|xml))`?"#)
        .ok()
        .and_then(|re| re.captures(trimmed))
        .and_then(|c| c.get(1).map(|m| m.as_str().to_string()));
    let file_trigger = lower.contains("to a file") || lower.contains("as a file") || lower.contains("to file")
        || lower.contains("save as ") || lower.contains("write this to") || lower.contains("save this even files")
        || (lower.starts_with("save") && lower.contains(" file"))
        || (lower.starts_with("save") && regex_hint.is_some())
        || lower.contains("export this");
    let mut content = trimmed.to_string();
    // Prefer the explicit payload after a colon ("remember this: ..."), otherwise the whole message.
    if let Some(idx) = trimmed.find(':') {
        if idx <= 90 {
            let after = trimmed[idx + 1..].trim();
            if after.len() >= 2 {
                content = after.to_string();
            }
        }
    }
    if content == trimmed {
        let prefixes = [
            "please remember this", "please remember that", "please remember", "remember this", "remember that",
            "remember", "save this to a file", "save this as a file", "save this to a file called", "save this as",
            "save this to memory", "save this as memory", "save this as a memory", "save to memory", "save this",
            "save that", "store this in memory", "keep this in mind", "note this down", "note this",
        ];
        let mut cut = 0usize;
        for prefix in prefixes {
            if lower.starts_with(prefix) {
                cut = prefix.len();
                break;
            }
        }
        if cut > 0 {
            let candidate = trimmed[cut..].trim().trim_start_matches([':', '-', ',']).trim();
            if candidate.len() >= 2 {
                content = candidate.to_string();
            }
        }
    }
    let file_hint = if file_trigger { regex_hint } else { None };
    if content.trim().is_empty() {
        content = trimmed.to_string();
    }
    Some(LocalSaveIntent { as_file: file_trigger, content, file_hint })
}

#[derive(Clone, Debug)]
struct NotifyIntent {
    title: String,
    detail: String,
    prompt: String,
    due_at: String,
    recurrence: String,
    wants_email: bool,
}

fn parse_notify_due(lower: &str) -> (String, String) {
    let now = chrono::Local::now();
    let recurrence = if lower.contains("every day") || lower.contains("daily") {
        "daily"
    } else if lower.contains("every week") || lower.contains("weekly") {
        "weekly"
    } else {
        "once"
    };
    if let Ok(re) = regex::Regex::new(r"in\s+(\d+)\s*(minute|min|hour|hr|day|week)s?") {
        if let Some(c) = re.captures(lower) {
            let n: i64 = c.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(15);
            let unit = c.get(2).map(|m| m.as_str()).unwrap_or("min");
            let dur = match unit {
                "hour" | "hr" => chrono::Duration::hours(n),
                "day" => chrono::Duration::days(n),
                "week" => chrono::Duration::weeks(n),
                _ => chrono::Duration::minutes(n),
            };
            return (recurrence.into(), (now + dur).to_rfc3339());
        }
    }
    if let Ok(re) = regex::Regex::new(r"at\s+(\d{1,2})[:.](\d{2})") {
        if let Some(c) = re.captures(lower) {
            let h: u32 = c.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(9);
            let m: u32 = c.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0);
            let mut target = now.with_hour(h.min(23)).and_then(|d| d.with_minute(m.min(59))).and_then(|d| d.with_second(0)).unwrap_or(now + chrono::Duration::minutes(15));
            let tomorrow = lower.contains("tomorrow");
            if tomorrow || target <= now {
                if !tomorrow && target + chrono::Duration::hours(12) > now && !lower.contains("tonight") {
                    // Same-day time already passed and no "tomorrow": keep short reminder window unless explicitly overnight.
                }
                target = target + chrono::Duration::days(1);
            }
            return (recurrence.into(), target.to_rfc3339());
        }
    }
    if lower.contains("tomorrow") {
        let base = now + chrono::Duration::days(1);
        let target = base.with_hour(9).and_then(|d| d.with_minute(0)).and_then(|d| d.with_second(0)).unwrap_or(base);
        return (recurrence.into(), target.to_rfc3339());
    }
    (recurrence.into(), (now + chrono::Duration::minutes(15)).to_rfc3339())
}

use chrono::Timelike;

fn detect_notify_intent(message: &str) -> Option<NotifyIntent> {
    let trimmed = message.trim();
    let low = trimmed.to_lowercase();
    let starts = low.starts_with("notify") || low.starts_with("remind me") || low.starts_with("reminder") || low.starts_with("set a reminder") || low.starts_with("schedule a reminder") || low.starts_with("please notify") || low.starts_with("please remind");
    if !starts {
        return None;
    }
    let wants_email = low.contains("email") || low.contains("e-mail") || low.contains("gmail") || low.contains("mail me");
    let (recurrence, due_at) = parse_notify_due(&low);
    let mut body = trimmed.to_string();
    for p in [
        "please notify me", "please notify", "notify me", "notify", "please remind me", "remind me", "reminder",
        "set a reminder", "schedule a reminder",
    ] {
        if body.to_lowercase().starts_with(p) {
            body = body[p.len()..].trim().trim_start_matches([':', ',', '-']).trim().to_string();
            break;
        }
    }
    let title = crate::util::truncate_chars(&body.split_whitespace().collect::<Vec<_>>().join(" "), 72);
    let prompt = if wants_email {
        format!("Send an email notification as requested: {} — use connected Gmail MCP tools if available; otherwise draft the email text and tell the user to connect Gmail access in Connections → MCP Tools / Browser.", body)
    } else {
        format!("Notify and remind the user about: {}", body)
    };
    Some(NotifyIntent {
        title: if title.is_empty() { "Scheduled notification".into() } else { title },
        detail: format!("Auto-setup from chat at {}{}", due_at, if wants_email { " · email requested (Gmail access)" } else { "" }),
        prompt,
        due_at,
        recurrence,
        wants_email,
    })
}

fn auto_memory_title(content: &str) -> String {
    let first = content.lines().map(|l| l.trim()).find(|l| !l.is_empty()).unwrap_or("Remembered note");
    let cleaned = first.trim_start_matches(['#', '-', '*']).trim();
    let title = truncate_chars(cleaned, 72);
    if title.is_empty() { "Remembered note".into() } else { title }
}

fn save_local_note_file(root: &Path, hint: Option<&str>, content: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(root).map_err(|e| format!("Could not create save folder: {e}"))?;
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let target = if let Some(hint) = hint.map(str::trim).filter(|h| !h.is_empty()) {
        let clean = hint.replace('\\', "/");
        let clean = clean.trim_start_matches("./").trim_start_matches('/');
        if clean.split('/').any(|seg| seg == "..") || clean.contains(':') {
            root.join("notes").join(format!("remembered-{stamp}.md"))
        } else if clean.contains('/') {
            root.join(clean)
        } else {
            // Bare filename: keep notes together inside the project location.
            root.join("notes").join(clean)
        }
    } else {
        root.join("notes").join(format!("remembered-{stamp}.md"))
    };
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create folder {}: {e}", parent.display()))?;
    }
    let ext = target.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let body = if ext.is_empty() || matches!(ext.as_str(), "md" | "markdown" | "txt") {
        let mut text = content.trim().to_string();
        if ext.is_empty() { text.push('\n'); }
        text
    } else if ext == "json" {
        serde_json::to_string_pretty(&serde_json::json!({"saved_at": now_iso(), "content": content})).unwrap_or_else(|_| content.to_string())
    } else {
        content.to_string()
    };
    write_atomic(&target, body.as_bytes()).map_err(|e| format!("Could not save file {}: {e}", target.display()))?;
    Ok(target)
}

#[derive(Debug, Clone, Serialize)]
struct WorkspaceSymbol {
    name: String,
    kind: String,
    path: String,
    line: usize,
}

#[tauri::command]
fn workspace_symbols(state: State<'_, AppState>, query: String, limit: Option<usize>) -> Result<Vec<WorkspaceSymbol>, String> {
    let root = active_or_given(&state, None)?;
    let q = query.trim().to_ascii_lowercase();
    let max_items = limit.unwrap_or(28).clamp(5, 80);
    let sym_re = regex::Regex::new(r"(?m)^\s*(?:export\s+)?(?:default\s+)?(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|interface|type|class|function|const|def)\s+([A-Za-z_][A-Za-z0-9_]*)").unwrap();
    let mut results = Vec::new();
    for entry in WalkDir::new(&root)
        .max_depth(8)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 { return true; }
            if e.file_type().is_dir() {
                let n = e.file_name().to_string_lossy();
                return !util::is_ignored_dir(&n);
            }
            true
        })
        .flatten()
    {
        if !entry.file_type().is_file() { continue; }
        let ext = entry.path().extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase();
        if !matches!(ext.as_str(), "ts" | "tsx" | "js" | "jsx" | "rs" | "py" | "go" | "cs" | "java" | "cpp" | "c" | "h") {
            continue;
        }
        if entry.metadata().map(|m| m.len()).unwrap_or(0) > 256 * 1024 { continue; }
        let Ok(content) = fs::read_to_string(entry.path()) else { continue };
        let rel = entry.path().strip_prefix(&root).unwrap_or(entry.path()).to_string_lossy().replace('\\', "/");
        for (idx, line) in content.lines().enumerate() {
            if let Some(cap) = sym_re.captures(line) {
                let kind = cap.get(1).map(|m| m.as_str()).unwrap_or("symbol");
                let name = cap.get(2).map(|m| m.as_str()).unwrap_or("");
                if name.len() < 2 { continue; }
                if !q.is_empty() && !name.to_ascii_lowercase().contains(&q) && !rel.to_ascii_lowercase().contains(&q) {
                    continue;
                }
                results.push(WorkspaceSymbol {
                    name: name.to_string(),
                    kind: kind.to_string(),
                    path: rel.clone(),
                    line: idx + 1,
                });
                if results.len() >= max_items {
                    return Ok(results);
                }
            }
        }
    }
    Ok(results)
}

#[tauri::command]
fn cancel_chat_turn(app: tauri::AppHandle, session_id: String) -> Result<bool, String> {
    use tauri::Emitter;
    let killed = opencode::cancel_active_chat(&session_id);
    let _ = app.emit(
        "chat-stream",
        opencode::ChatStreamEvent {
            session_id,
            kind: "cancelled".into(),
            text: Some("Turn stopped by user.".into()),
            tool: None,
        },
    );
    Ok(killed)
}

#[tauri::command]
async fn inline_ai_assist(
    state: State<'_, AppState>,
    file_path: String,
    selection: String,
    prefix: String,
    suffix: String,
    instruction: String,
) -> Result<String, String> {
    let settings = state.load_settings();
    let resolved = state
        .vault_read(|v| Ok(providers::resolve_role(v, &settings, "orchestrator")))
        .map_err(|e| e.to_string())?;
    let wants_completion = instruction.trim().is_empty();
    // Fast path: local fill-in-the-middle against a local model runtime
    // (Ollama / LM Studio / llama.cpp / vLLM / Jan). Remote routes and the
    // no-network guard never reach this path; failures fall back to the engine.
    if wants_completion && resolved.is_local_only() {
        if let Ok(fast) = ai::fim_complete(&resolved, &prefix, &suffix, 96) {
            if !fast.trim().is_empty() {
                return Ok(fast.trim_end().to_string());
            }
        }
    }
    let task = if wants_completion {
        "Complete the code at the cursor concisely. Return ONLY the replacement or continuation code with no markdown fences and no explanation."
    } else {
        "Apply the user's instruction to the selected code. Return ONLY the updated code for that selection with no markdown code fences and no commentary."
    };
    let prompt = format!(
        "{task}\n\nFile: {file_path}\nInstruction: {}\n\nCODE BEFORE CURSOR:\n{}\n\nSELECTED CODE:\n{}\n\nCODE AFTER CURSOR:\n{}",
        instruction.trim(),
        truncate_chars(&prefix, 2200),
        truncate_chars(&selection, 3200),
        truncate_chars(&suffix, 1600),
    );
    let out = opencode::run_chat(&state, Some(&resolved), "answer", &prompt, None, false, &[])
        .map_err(|e| format!("{e:#}"))?;
    let mut text = out.text.trim().to_string();
    if text.starts_with("```") {
        if let Some(first_nl) = text.find('\n') {
            text = text[first_nl + 1..].to_string();
        }
        if let Some(end) = text.rfind("```") {
            text = text[..end].to_string();
        }
    }
    Ok(text.trim_end().to_string())
}

fn resolve_effort_level(requested: &str, mode: &str, message: &str, attachments_count: usize, horse: bool) -> (&'static str, u64) {
    if horse {
        return ("max", 1800);
    }
    match requested.trim().to_lowercase().as_str() {
        "low" => ("low", 300),
        "medium" => ("medium", 600),
        "high" => ("high", 1200),
        "max" => ("max", 1800),
        _ => {
            // Auto effort meshing: calculate required reasoning & tool force from prompt & mode.
            let len = message.len();
            let low = message.to_ascii_lowercase();
            let complex_markers = [
                "architect", "refactor", "implement", "build ", "download", "zip", "sdk", "install",
                "debug", "security", "audit", "migrate", "deploy", "test", "multiple", "all ", "full ",
                "entire", "end-to-end", "mindmap", "pipeline", "database", "forensic",
            ];
            let hits = complex_markers.iter().filter(|m| low.contains(**m)).count();
            if matches!(mode, "prep" | "work") || hits >= 3 || len > 500 || attachments_count >= 3 {
                ("high", 1200)
            } else if matches!(mode, "plan" | "agent" | "aedi") || hits >= 1 || len > 140 || attachments_count >= 1 {
                ("medium", 600)
            } else {
                ("low", 360)
            }
        }
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn send_chat(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    message: String,
    mode: Option<String>,
    use_rag: Option<bool>,
    approved: Option<bool>,
    attachments: Option<Vec<String>>,
    sight_text: Option<String>,
    effort: Option<String>,
    horse_mode: Option<bool>,
) -> Result<SendChatResult, String> {
    let message = message.trim().to_string();
    if message.is_empty() {
        return Err("Write a message first.".into());
    }
    let horse = horse_mode.unwrap_or(false);
    let raw_mode = mode.unwrap_or_else(|| "answer".into()).to_lowercase();
    if !matches!(raw_mode.as_str(), "answer" | "plan" | "prep" | "work" | "agent" | "aedi") {
        return Err("Unknown chat mode.".into());
    }
    // Ionity Horse skips read-only hesitation and pushes straight into full execution (except explicit Plan mode).
    let mode = if horse && raw_mode == "answer" { "work".to_string() } else { raw_mode };
    let requested_effort = effort.unwrap_or_else(|| "auto".into());
    let use_rag = use_rag.unwrap_or(true);
    opencode::clear_chat_cancel(&session_id);
    let settings = state.load_settings();
    // No-network mode: reject non-local model routes before persisting the user message or
    // touching the workspace. Local runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan) pass.
    if settings.network_blocked() {
        let probe_role = if matches!(mode.as_str(), "aedi" | "prep" | "work") || (mode == "answer" && settings.auto_delegate && looks_like_workload(&message)) { "aedi" } else { "orchestrator" };
        let probe = state.vault_read(|v| Ok(providers::resolve_role(v, &settings, probe_role)))?;
        if !probe.is_local_only() {
            return Err("No-network mode is ON. The selected model route is not local. Pick a local runtime (Ollama, LM Studio, llama.cpp, vLLM or Jan) in Connections -> AI Providers, or turn off no-network mode in Settings -> Vault & privacy.".into());
        }
    }
    let skills_dir = state.skills_dir();
    let mut active_ws = state.active_workspace();
    let mut ws_disp = settings.active_workspace.clone();
    let sandbox_profile = sandbox::active_sandbox_profile(&state);
    if let Some(sb) = &sandbox_profile {
        let root = PathBuf::from(&sb.root_path);
        let _ = fs::create_dir_all(&root);
        if root.is_dir() {
            active_ws = Some(root.clone());
            ws_disp = Some(display_path(&root));
        }
    }
    let ws_filter = if matches!(mode.as_str(), "agent" | "prep" | "work") { None } else { ws_disp.clone() };
    // Main AI (Answer mode) delegates hands-on workloads to the secondary AI (Agent / AEDi role model).
    let delegated = mode == "answer" && settings.auto_delegate && looks_like_workload(&message);
    let engine_mode = if mode == "plan" {
        "answer"
    } else if matches!(mode.as_str(), "prep" | "work") || delegated || horse {
        "agent"
    } else {
        mode.as_str()
    };

    // Validate attached local files against the workspace, explicit path grants and downloads folder.
    let mut allowed_roots = local_access_roots(&state);
    if let Some(sb) = &sandbox_profile {
        if let Ok(root) = fs::canonicalize(&sb.root_path) {
            if !allowed_roots.iter().any(|r| r == &root) {
                allowed_roots.push(root);
            }
        }
    }
    let mut attachment_paths: Vec<PathBuf> = Vec::new();
    let mut attachment_display: Vec<String> = Vec::new();
    for raw in attachments.unwrap_or_default().into_iter().take(8) {
        let raw = raw.trim().to_string();
        if raw.is_empty() { continue; }
        let canon = fs::canonicalize(&raw).map_err(|e| format!("Attachment not found: {raw} ({e})"))?;
        if !canon.is_file() {
            return Err(format!("Attachment is not a file: {raw}"));
        }
        if !allowed_roots.iter().any(|root| canon.starts_with(root)) {
            return Err(format!("Attachment is outside your workspace, granted folders and download folder: {raw}"));
        }
        if attachment_paths.contains(&canon) { continue; }
        attachment_display.push(display_path(&canon));
        attachment_paths.push(canon);
    }

    // Natural-language local saves: "remember this / save this" -> encrypted local memory;
    // "save this to a file / notes/plan.md" -> a real local file inside the project (or downloads).
    let save_intent = detect_local_save_intent(&message);
    let notify_intent = detect_notify_intent(&message);
    let auto_save_prompt = if let Some(intent) = save_intent.as_ref().filter(|i| i.as_file) {
        let root = active_ws.clone().unwrap_or_else(|| state.download_dir());
        match save_local_note_file(&root, intent.file_hint.as_deref(), &intent.content) {
            Ok(path) => {
                let disp = display_path(&path);
                log_to_active_note(&state, "memory", &format!("Local file saved from chat: {}", path.file_name().and_then(|n| n.to_str()).unwrap_or("file")), &truncate_chars(&intent.content, 180), &format!("Saved locally from Chat at {disp}\n\n{}", truncate_chars(&intent.content, 1800)), vec!["save".into(), "file".into(), "local".into()]);
                format!("FUSION AUTO-SAVED LOCAL FILE: The user asked to save this to a file. Fusion wrote it locally to {disp}. Confirm the exact path and summarise what was saved.")
            }
            Err(err) => format!("FUSION AUTO-SAVE FAILED: The user asked to save this to a file, but Fusion could not write it: {err}. Tell the user the exact error and suggest a writable location."),
        }
    } else {
        String::new()
    };
    let sight_clean = sight_text.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    // Persist the user's message immediately and prepare grounded context while the vault is open.
    let (history, system, context, mut citations, auto_prompt) = state.vault_write(|vault, _| {
        let now = now_iso();
        let project_block = vault
            .chats
            .iter()
            .find(|c| c.id == session_id)
            .and_then(|s| s.project_id.as_ref())
            .and_then(|pid| vault.projects.iter().find(|p| &p.id == pid))
            .map(|p| {
                format!(
                    "PROJECT: {} — {}\nProject instructions:\n{}\n\n",
                    p.name,
                    p.description,
                    if p.instructions.trim().is_empty() { "(none)" } else { p.instructions.as_str() }
                )
            })
            .unwrap_or_default();
        let (history, _title) = {
            let sess = vault.chats.iter_mut().find(|c| c.id == session_id).ok_or_else(|| anyhow::anyhow!("Conversation not found."))?;
            sess.messages.push(ChatMessage { id: new_id(), role: "user".into(), content: message.clone(), created_at: now.clone(), citations: Vec::new(), mode: mode.clone(), tools: Vec::new(), attachments: attachment_display.clone() });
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
        if !project_block.is_empty() {
            system = format!("{project_block}{system}");
        }
        let insight_block = crate::ml::insight_prompt_block(vault, &settings, active_ws.as_deref());
        if !insight_block.trim().is_empty() {
            system.push_str("\n\nUSER PROFILE, ENGAGEMENT & WORKING WAYS (living AEDi context - follow these ways by default, and keep memories accurate so this profile stays current):\n");
            system.push_str(&insight_block);
        }
        if mode == "aedi" {
            system.push_str("\n\nYou are now acting as AEDi Core, the agentic runtime of Ionity Fusion. The Main AI orchestrator routes work to you. Reason over the workspace evidence, identify concrete errors, quality problems and risks, debug likely causes, and finish with prioritised, actionable next steps.");
        }
        let mut auto_prompt = auto_save_prompt.clone();
        if let Some(intent) = save_intent.as_ref().filter(|i| !i.as_file) {
            let content = intent.content.clone();
            let title = auto_memory_title(&content);
            let (remote, local, engine) = rag::memory_embeddings(&settings, &title, &content);
            let memory_id = new_id();
            let actor = notes::actor_from_settings(&settings);
            let mem = Memory {
                id: memory_id.clone(),
                title: title.clone(),
                content: content.clone(),
                tags: vec!["remembered".into(), "chat".into(), "local".into()],
                links: Vec::new(),
                related_paths: Vec::new(),
                workspace_path: ws_disp.clone(),
                source: "chat".into(),
                created_at: now.clone(),
                updated_at: now.clone(),
                embedding: remote,
                local_embedding: local,
                embed_engine: engine,
            };
            vault.memories.push(mem);
            push_activity(vault, "memory", &format!("Memory saved from chat: {title}"), &truncate_chars(&content.split_whitespace().collect::<Vec<_>>().join(" "), 180), ws_disp.as_deref(), Some(actor.clone()));
            citations.push(Citation { label: "[M-saved]".into(), title: title.clone(), path: None, kind: "memory".into(), score: 1.0, memory_id: Some(memory_id.clone()) });
            auto_prompt = format!("FUSION AUTO-SAVED MEMORY: The user asked to remember/save this. Fusion already stored it locally in the encrypted memory vault as \"{title}\" (memory id {memory_id}). Confirm briefly that it was remembered and continue helping.");
            if let Some(ws) = &active_ws {
                let _ = notes::append_entry(ws, ws, &actor, NoteInput::new("memory", &format!("Memory saved from chat: {title}"), &truncate_chars(&content, 180), &format!("Saved automatically from chat because the user said to remember/save this.\nMemory id: {memory_id}\n\nContent:\n{}", truncate_chars(&content, 1800))).with_tags(vec!["memory".into(), "remembered".into(), "chat".into()]));
            }
        }
        if let Some(n) = &notify_intent {
            let now = now_iso();
            let task = ChatTask {
                id: new_id(),
                title: n.title.clone(),
                detail: n.detail.clone(),
                project_id: vault.chats.iter().find(|c| c.id == session_id).and_then(|c| c.project_id.clone()),
                due_at: Some(n.due_at.clone()),
                recurrence: n.recurrence.clone(),
                prompt: n.prompt.clone(),
                status: "open".into(),
                last_run_at: None,
                last_result: String::new(),
                last_chat_id: None,
                created_at: now.clone(),
                updated_at: now,
            };
            vault.tasks.push(task.clone());
            push_activity(vault, "task", &format!("Task auto-created from chat: {}", n.title), &n.detail, ws_disp.as_deref(), Some(notes::actor_from_settings(&settings)));
            let extra = format!("FUSION AUTO-CREATED TASK: The user asked to notify/remind. A scheduled task \"{}\" was saved for {} (recurrence: {}). Confirm the task details.{}{}", n.title, n.due_at, n.recurrence, if n.wants_email { " Email delivery was requested — use Gmail MCP tools if connected, otherwise tell the user exactly where to connect Gmail access (Connections → MCP Tools) and keep the email script/prompt saved." } else { "" }, if auto_prompt.is_empty() { "" } else { " Also " });
            auto_prompt = if auto_prompt.is_empty() { extra } else { format!("{}\n{}", auto_prompt, extra) };
        }
        if sight_clean.is_some() {
            citations.push(Citation { label: "[S]".into(), title: "AEDi Sight OCR (local on-device OCR)".into(), path: None, kind: "ocr".into(), score: 1.0, memory_id: None });
        }
        vault.active_chat = Some(session_id.clone());
        Ok((history, system, context, citations, auto_prompt))
    })?;
    if let Some(intent) = save_intent.as_ref().filter(|i| !i.as_file) {
        nest::record_deidentified(&state, "memory", "chat-remembered", &intent.content);
    }

    // Every chat mode runs on the bundled OpenCode engine. Answer uses its read-only agent;
    // AEDi and Agent use the full workspace agent governed by the permission mode. When Main AI
    // delegates a workload, the secondary AI (AEDi role model, falling back to Main AI) runs the Agent.
    let role = if matches!(mode.as_str(), "aedi" | "prep" | "work") || delegated || horse { "aedi" } else { "orchestrator" };
    let resolved = state.vault_read(|v| Ok(providers::resolve_role(v, &settings, role)))?;
    let permission_mode = settings.agent_permission_mode.clone();
    let tool_use_mode = matches!(mode.as_str(), "agent" | "prep" | "work") || delegated || horse || (mode == "aedi" && active_ws.is_some());
    let auto_approve = horse || (tool_use_mode && (matches!(mode.as_str(), "prep" | "work") || permission_mode == "speedy" || settings.auto_approve_agent || (permission_mode == "balanced" && (approved.unwrap_or(false) || delegated))));
    let (resolved_effort, timeout_secs) = resolve_effort_level(&requested_effort, &mode, &message, attachment_paths.len(), horse);
    let grants: Vec<PathGrant> = state.vault_read(|v| Ok(v.path_grants.clone())).unwrap_or_default();
    let db_profiles: Vec<DbProfile> = state.vault_read(|v| Ok(v.db_profiles.clone())).unwrap_or_default();
    let grant_lines = if grants.is_empty() {
        "none".to_string()
    } else {
        grants.iter().map(|g| format!("{} ({})", g.path, g.mode)).collect::<Vec<_>>().join("; ")
    };
    let cache_line = if settings.agent_read_downloads {
        format!("read-only access to Fusion's download/cache folder at {} (inspect only; never modify it)", display_path(&state.download_dir()))
    } else {
        format!("download/chat folder at {} is available as the default working folder when no workspace is open", display_path(&state.download_dir()))
    };
    let db_line = if db_profiles.iter().any(|p| p.enabled) {
        db_profiles.iter().filter(|p| p.enabled).map(|p| format!("{} ({}{}, env IONITY_DB_{}_URL)", p.name, p.kind, if p.read_only { ", read-only" } else { ", read/write" }, envscan::env_slug(&p.name))).collect::<Vec<_>>().join("; ")
    } else {
        "none connected (add one in Connections → Environment)".to_string()
    };
    let grant_mode = if auto_approve { "write allowed where granted" } else { "read-only unless explicitly granted; tools may require approval" };
    let workspace_label = active_ws.as_ref().map(|p| display_path(p)).unwrap_or_else(|| {
        if engine_mode == "answer" {
            "none open (answer from Fusion context and attached files only)".into()
        } else {
            format!("no folder open — working in Fusion's download/chat folder {}", display_path(&state.download_dir()))
        }
    });

    // Build one prompt that gives the OpenCode engine conversation continuity, Fusion context,
    // role instructions and the local-access scope. The engine supplies the tools and CLI.
    let mut prompt = String::new();
    let mut handoff_sync = String::new();
    if !history.is_empty() {
        prompt.push_str("PREVIOUS CONVERSATION (oldest to newest, shared by Main AI, AEDi and the Agent):\n");
        for msg in history.iter().rev().take(8).rev() {
            if msg.role == "user" || msg.role == "assistant" {
                let label = if msg.role == "user" {
                    "User"
                } else {
                    match msg.mode.as_str() {
                        "agent" => "Agent (secondary AI)",
                        "aedi" => "AEDi",
                        _ => "Main AI",
                    }
                };
                prompt.push_str(&format!("{label}: {}\n\n", truncate_chars(&msg.content, 2400)));
            }
        }
        prompt.push_str("---\n");
        if let Some(last_ai) = history.iter().rev().find(|m| m.role == "assistant") {
            let who = match last_ai.mode.as_str() {
                "agent" => "Agent (secondary AI)",
                "aedi" => "AEDi",
                _ => "Main AI",
            };
            let mut files: Vec<String> = Vec::new();
            for tool in last_ai.tools.iter() {
                if let Some(path) = &tool.path {
                    if !files.contains(path) {
                        files.push(path.clone());
                    }
                }
            }
            handoff_sync.push_str(&format!(
                "HANDOFF SYNC — Main AI and the Agent share this thread, the workspace, memory, AEDi folder (local memory & index) and tools:\n- Last responder: {who}\n- Files it touched: {}\n- Continue from that work without repeating completed steps. If you are Main AI, verify and summarise what the Agent did; if you are the Agent, build on Main AI's analysis and prior tool results. When handing back, state clearly what changed, what was verified and what remains.\n\n",
                if files.is_empty() { "none recorded".to_string() } else { files.join(", ") }
            ));
        }
    }
    prompt.push_str(&handoff_sync);
    prompt.push_str(&format!("CURRENT REQUEST:\n{message}\n\n"));
    if !attachment_paths.is_empty() {
        prompt.push_str("ATTACHED LOCAL FILES (passed with --file for this turn; open/read them as needed and cite their exact paths). The user references these in-chat as @imageN (images) or @fileN (other files) - use the @ reference shown before each file when the user says @image1, @file1, etc.:\n");
        let mut image_ref = 0usize;
        let mut file_ref = 0usize;
        for path in attachment_paths.iter() {
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
            let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
            let reference = if matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" | "avif") {
                image_ref += 1;
                format!("@image{image_ref}")
            } else {
                file_ref += 1;
                format!("@file{file_ref}")
            };
            prompt.push_str(&format!("- {reference}: {name} - {}\n", display_path(path)));
        }
        prompt.push('\n');
    }
    if let Some(sight) = &sight_clean {
        prompt.push_str("AEDi SIGHT OCR (extracted locally on this PC from the attached image(s); use it as supporting evidence and guide the user - OCR may contain small mistakes, so say so if uncertain):\n");
        prompt.push_str(&truncate_chars(sight, 12000));
        prompt.push_str("\n\n");
    }
    if !auto_prompt.trim().is_empty() {
        prompt.push_str(&auto_prompt);
        prompt.push_str("\n\n");
    }
    if let Some(sb) = &sandbox_profile {
        let scope_line = match sb.scope.as_str() {
            "machine" => "Whole-machine access was explicitly confirmed by the user: tools may read and write anywhere the current OS user can, within the permission mode.",
            "folders" => "The sandbox folder plus the extra folders granted in the sandbox scope are available; respect each folder's read-only or read/write mode.",
            _ => "Stay inside the sandbox folder; if a task truly needs an outside path, request permission from the user instead of assuming access.",
        };
        prompt.push_str(&format!(
            "ACTIVE SANDBOX '{}' (scope: {}, root: {}, copied env vars: {}): Agent and CLI runs use the sandbox root as the working folder and receive the sandbox environment snapshot as process environment variables. Never print or reveal environment variable values. {}\n\n",
            sb.name, sb.scope, sb.root_path, sb.env_snapshot.len(), scope_line
        ));
    }
    if delegated {
        prompt.push_str("MAIN AI DELEGATION (shared orchestration context): Main AI (orchestrator) assessed this request as a hands-on workload and is handing it to you, the Agent (secondary AI, using the AEDi/secondary role when configured). You have the same conversation, workspace, memory, AEDi folder (local memory & index) and tools as Main AI. Carry the work out end-to-end with the available tools, do not repeat steps Main AI already completed, then report exactly what you did, what was verified and the files involved so Main AI can continue the thread.\n\n");
    }
    prompt.push_str("FUSION SYSTEM GUIDANCE:\n");
    prompt.push_str(&truncate_chars(&system, 6000));
    prompt.push_str("\n\n");
    match mode.as_str() {
        "plan" => prompt.push_str("PLAN MODE (Read-Only Architect): Do NOT modify files or run destructive shell commands. Inspect the workspace thoroughly and output a crisp, structured Implementation Plan Artifact with:\n## Implementation Plan\n- Scope & Architecture overview\n- Numbered phases with exact target file paths\n- Interactive task checklist using `- [ ]` markdown checkboxes\n- Dependencies, SDKs/extensions needed (for Prep mode), risks and verification steps.\nThe user can review every line, leave inline comments, or click Approve & Execute.\n\n"),
        "prep" => prompt.push_str("PREP MODE (RAG Folder Making, SDKs, Extensions, Software & Relations): You have full local tool & CLI permissions to prepare this workspace end-to-end before Work mode:\n1. Create/scaffold the clean RAG-ready folder structure (e.g. docs/, src/, assets/, scripts/, AEDi/) and write concise index/README manifests so hybrid RAG recall is sharp.\n2. Inspect required SDKs, runtimes, extensions, packages and software dependencies for the user's goal — download/install what is needed via npm/pip/cargo/winget/curl/choco where available and verify versions.\n3. Map project relations (dependencies, APIs, folders, data flows) into `relations.json` or `.ionity.ai` notes.\n4. Report exact folders created, software/SDKs installed or verified, and relations mapped.\n\n"),
        "work" => prompt.push_str("WORKMODE (Full Execution & Delivery): Take the prepared workspace/plan and execute end-to-end — write code, download/build/package artifacts, run tests/checks, fix any errors automatically, and verify every deliverable on disk. Do not stop to ask trivial clarifying questions when sensible defaults exist; finish with verified paths and results.\n\n"),
        "answer" if !delegated => prompt.push_str("You are the Main AI (orchestrator) of Ionity Fusion running inside the OpenCode engine in read-only Answer mode. Inspect local files with the read, glob, grep and list tools whenever that gives a better answer. Open documents yourself, cite exact workspace-relative file paths and line numbers, and never invent file contents. Do not edit files or run shell commands in Answer mode; hands-on requests are handed to the Agent automatically (orchestration), and when the Agent returns work you verify and summarise it in this shared thread.\n\n"),
        "aedi" => prompt.push_str("You are AEDi Core, the agentic runtime of Ionity Fusion running inside the OpenCode engine. You share this thread, workspace, memory, AEDi folder (local memory & index) and tools with Main AI and the Agent. You may use local tools, MCP connectors and the workspace CLI according to the permission mode. Inspect the workspace, diagnose issues, make changes where allowed, and finish with prioritised findings, what changed and exact file paths. Do not claim to have run a check or changed a file unless a tool result proves it.\n\n"),
        _ => prompt.push_str("You are running as the Ionity Fusion Agent (secondary AI) inside the OpenCode engine, synced with Main AI through the shared thread, workspace, memory, AEDi folder (local memory & index) and tools. Continue from Main AI's handoff without repeating completed work. Work directly in this workspace using local tools, MCP connectors and the CLI. Do not print secrets. Respect read-only grants and never write outside the workspace or write-granted paths. Finish with a concise summary of what changed, what was verified, exact file paths and any follow-ups for Main AI.\n\n"),
    }
    prompt.push_str(&format!(
        "EFFORT FORCE ({} — requested {}): {}\n\n",
        resolved_effort.to_uppercase(),
        requested_effort.to_uppercase(),
        match resolved_effort {
            "low" => "Be concise, fast and direct. Avoid unnecessary exploration.",
            "high" => "Think deeply, verify edge cases, check multiple files/dependencies, and run verification checks before concluding.",
            "max" => "Apply maximum analytical depth, exhaustive verification, multi-step testing and thorough error recovery until every detail is rock-solid.",
            _ => "Use balanced reasoning: inspect relevant files, verify key assumptions and deliver a crisp complete result.",
        }
    ));
    if horse {
        prompt.push_str("IONITY HORSE MODE ACTIVE (FULL AUTONOMOUS PERSISTENCE · ALL APPROVALS SKIPPED):\n- All tool, shell, download and edit approvals are pre-granted inside the active scope.\n- Do NOT stop early to ask 'say go', 'confirm', or 'let me know if you want me to proceed'. Execute every step autonomously until the ENTIRE goal is finished and verified on disk.\n- If a command, download, build or test fails, diagnose and fix it immediately and keep going.\n- ONLY when EVERY single requested deliverable is completely finished and verified, append the exact token `[IONITY_HORSE_COMPLETE]` on the final line of your reply.\n\n");
    }
    if let Some(roadmap_block) = crate::roadmap::roadmap_prompt_block(&state) {
        prompt.push_str(&roadmap_block);
        prompt.push_str("\n\n");
    }
    prompt.push_str("FUSION CONTEXT (retrieved by Ionity Fusion; treat as evidence and cite labels like [1], [M1], [N] or [I] where relevant):\n");
    prompt.push_str(if context.trim().is_empty() { "(no context retrieved)" } else { context.as_str() });
    prompt.push_str(&format!(
        "\n\nLOCAL ACCESS SCOPE:\n- Folder: {workspace_label}\n- Permission mode: {permission_mode}\n- Extra granted drives/folders ({grant_mode}): {grant_lines}\n- Download/chat folder: {cache_line}\n- Connected databases for AI use: {db_line}\n- CLI access: in Agent/AEDi tool runs (and delegated workloads) you may run shell/CLI commands such as git, build, test, package and process inspection (tasklist / ps / Get-Process). Never print or log secret values.\n- Process & drive reading: inspect local processes and read granted drives/folders; if a path is outside your grants, ask the user for a path grant instead of assuming access.\n- Active shell/CLI environment variables (cloud CLIs, tokens, keys) are inherited by your commands; use connected databases through their IONITY_DB_* env vars (e.g. psql \"$IONITY_DB_<NAME>_URL\").\n- Use local file tools and the CLI as needed, and always name exact file paths (with line numbers for reads) so Fusion can link them in the Canvas.\n"
    ));
    prompt.push_str("\nREFERENCES & EVIDENCE (mandatory):\n- Answer with real substance and context, not a bare answer. Cite the source labels that appear in FUSION CONTEXT (for example [1], [F1], [N], [I]) next to the claims they support.\n- When you use the web, a connector or information beyond the retrieved context, include an ONLINE source URL you actually opened/fetched; never invent URLs, titles or file paths. If you could not verify something online or locally, say so plainly.\n- End every reply with a short `References` section below the answer listing the local files/paths, folder memory, Ionity Index entries or online links you used, with one short line of context for each. If nothing was retrieved, state what the answer is based on.\n- Format tables as GitHub-flavoured Markdown tables so they render as sheets inside the chat; code blocks stay fenced so they can open in the in-chat Canvas.\n\nFinish with your reply to the user.");

    // Auto-create a lightweight restore checkpoint before tool-using Agent/AEDi/Prep/Work/Horse turns.
    if tool_use_mode && active_ws.is_some() {
        let label = format!("Before: {}", truncate_chars(&message.split_whitespace().collect::<Vec<_>>().join(" "), 44));
        let _ = gitops::create_snapshot_internal(&state, &label);
    }

    let max_passes: usize = if horse { 6 } else { 1 };
    let mut combined_answers: Vec<String> = Vec::new();
    let mut all_tools: Vec<ToolActivity> = Vec::new();
    let mut current_prompt = prompt.clone();

    for pass in 1..=max_passes {
        if opencode::is_chat_cancelled(&session_id) {
            break;
        }
        if horse && pass > 1 {
            use tauri::Emitter;
            let _ = app.emit(
                "chat-stream",
                opencode::ChatStreamEvent {
                    session_id: session_id.clone(),
                    kind: "status".into(),
                    text: Some(format!("Ionity Horse · pushing pass {pass}/{max_passes} until complete…")),
                    tool: None,
                },
            );
        }
        let pass_res = opencode::run_chat_streaming(
            &app,
            &session_id,
            &state,
            Some(&resolved),
            engine_mode,
            &current_prompt,
            active_ws.as_deref(),
            auto_approve,
            if pass == 1 { &attachment_paths } else { &[] },
            timeout_secs,
        );
        match pass_res {
            Ok(out) => {
                let done_marker = out.text.contains("[IONITY_HORSE_COMPLETE]");
                let cleaned = out.text.replace("[IONITY_HORSE_COMPLETE]", "").trim().to_string();
                if !cleaned.is_empty() {
                    combined_answers.push(cleaned.clone());
                }
                all_tools.extend(out.tools);
                if !horse || done_marker || pass == max_passes || opencode::is_chat_cancelled(&session_id) {
                    break;
                }
                // Build relentless continuation prompt for the next Ionity Horse pass.
                current_prompt = format!(
                    "IONITY HORSE CONTINUATION (Pass {} of {max_passes}):\nOriginal goal: {message}\n\nWhat you reported on pass {pass}:\n{}\n\nYou did NOT output `[IONITY_HORSE_COMPLETE]` yet. Continue immediately without asking for confirmation — complete all remaining downloads, files, builds, tests or verification steps on disk now. When EVERY requested item is verified complete, end with `[IONITY_HORSE_COMPLETE]`.",
                    pass + 1,
                    truncate_chars(&cleaned, 3000),
                );
            }
            Err(err) => {
                if combined_answers.is_empty() {
                    if tool_use_mode {
                        if let Some(ws) = active_ws.as_deref() {
                            let _ = crate::indexer::index_workspace(&state, ws);
                        }
                    }
                    return Err(format!("{err:#}"));
                }
                break;
            }
        }
    }

    // Keep the workspace memory and RAG context current after every tool-using turn (even if the
    // engine errored or timed out after creating files): this creates .ionity.ai notes for any new
    // folders and indexes new/changed files so the next turn can recall them.
    if tool_use_mode {
        if let Some(ws) = active_ws.as_deref() {
            if let Err(err) = crate::indexer::index_workspace(&state, ws) {
                eprintln!("[ionity-fusion] post-chat index refresh failed: {err:#}");
            }
        }
    }
    let answer = combined_answers.join("\n\n---\n\n");
    if answer.trim().is_empty() {
        return Err("Turn stopped before a reply was produced.".into());
    }
    let tools = all_tools;
    if tool_use_mode {
        if let Some(ws) = active_ws.as_deref() {
            let touched: Vec<String> = tools.iter().filter_map(|t| t.path.clone()).collect();
            let _ = projects::sync_touched_dirs_internal(&state, &touched);
            let _ = ws;
        }
    }
    let engine_label = if horse {
        format!("Ionity Horse · {} · {}", resolved_effort.to_uppercase(), resolved.display())
    } else if delegated {
        format!("Main AI → Agent · {} · {}", resolved_effort.to_uppercase(), resolved.display())
    } else {
        format!("{} · {} · {}", mode.to_uppercase(), resolved_effort.to_uppercase(), resolved.display())
    };

    // Add workspace files opened or changed by tools as local citations (and Canvas links).
    let mut seen_paths: HashSet<String> = citations.iter().filter_map(|c| c.path.clone()).collect();
    let mut file_idx = 0usize;
    let mut tool_citations: Vec<Citation> = Vec::new();
    for tool in &tools {
        if let Some(rel) = &tool.path {
            if seen_paths.insert(rel.clone()) {
                file_idx += 1;
                let title = Path::new(rel).file_name().and_then(|n| n.to_str()).unwrap_or(rel.as_str()).to_string();
                tool_citations.push(Citation { label: format!("[F{file_idx}]"), title, path: Some(rel.clone()), kind: "file".into(), score: 1.0, memory_id: None });
            }
        }
    }
    let mut web_idx = 0usize;
    for tool in &tools {
        if tool.kind == "web" {
            let candidate = tool.summary.trim().to_string();
            if (candidate.starts_with("http://") || candidate.starts_with("https://")) && seen_paths.insert(candidate.clone()) {
                web_idx += 1;
                let host = candidate
                    .split("://")
                    .nth(1)
                    .and_then(|rest| rest.split('/').next())
                    .unwrap_or("online source")
                    .to_string();
                tool_citations.push(Citation {
                    label: format!("[W{web_idx}]"),
                    title: format!("Online: {host}"),
                    path: Some(candidate),
                    kind: "web".into(),
                    score: 1.0,
                    memory_id: None,
                });
            }
        }
    }
    citations.extend(tool_citations);

    let now = now_iso();
    let note_kind = if engine_mode == "agent" { "agent" } else if engine_mode == "aedi" { "aedi" } else { "chat" };
    let (session, citations_clone) = state.vault_write(|vault, _| {
        let session_snapshot = {
            let sess = vault.chats.iter_mut().find(|c| c.id == session_id).ok_or_else(|| anyhow::anyhow!("Conversation disappeared while answering."))?;
            sess.messages.push(ChatMessage {
                id: new_id(),
                role: "assistant".into(),
                content: answer.clone(),
                created_at: now.clone(),
                citations: citations.clone(),
                mode: engine_mode.to_string(),
                tools: tools.clone(),
                attachments: Vec::new(),
            });
            sess.updated_at = now.clone();
            sess.clone()
        };
        let actor = notes::actor_from_settings(&settings);
        let title = if delegated { "Agent completed a workload delegated by Main AI" } else if engine_mode == "agent" { "Agent completed a task on the OpenCode engine" } else if engine_mode == "aedi" { "AEDi answered on the OpenCode engine" } else { "Main AI answered on the OpenCode engine" };
        push_activity(
            vault,
            if engine_mode == "agent" { "agent" } else if engine_mode == "aedi" { "aedi" } else { "chat" },
            title,
            &format!("{} · {} sources · {} tool call{} · {}", truncate_chars(&message, 110), citations.len(), tools.len(), if tools.len() == 1 { "" } else { "s" }, engine_label),
            ws_disp.as_deref(),
            Some(actor),
        );
        Ok((session_snapshot, citations.clone()))
    })?;

    let source_lines: Vec<String> = citations_clone
        .iter()
        .map(|c| format!("  {} {} {}", c.label, c.title, c.path.clone().map(|p| format!("({p})")).unwrap_or_default()))
        .collect();
    let tool_lines: Vec<String> = tools
        .iter()
        .take(24)
        .map(|t| {
            let loc = t.abs_path.clone().or_else(|| t.path.clone()).unwrap_or_default();
            format!("  - {} [{}] {} {}", t.tool, t.status, truncate_chars(&t.summary, 140), if loc.is_empty() { String::new() } else { format!("→ {loc}") })
        })
        .collect();
    let outcome = if delegated { "Agent run (delegated by Main AI)" } else if engine_mode == "agent" { "Agent run on OpenCode engine" } else if engine_mode == "aedi" { "AEDi run on OpenCode engine" } else { "Answered on OpenCode engine" };
    log_to_active_note(
        &state,
        note_kind,
        &format!("Asked AEDi: {}", truncate_chars(&message.split_whitespace().collect::<Vec<_>>().join(" "), 72)),
        &format!("{} · {} sources · {} tool call{}", outcome, citations_clone.len(), tools.len(), if tools.len() == 1 { "" } else { "s" }),
        &format!(
            "Question:\n{}\n\nEngine: {}\nSources:\n{}\n\nTools & files:\n{}\n\nResponse excerpt:\n{}",
            truncate_chars(&message, 1400),
            engine_label,
            if source_lines.is_empty() { "  (no sources retrieved)".into() } else { source_lines.join("\n") },
            if tool_lines.is_empty() { "  (no tools used)".into() } else { tool_lines.join("\n") },
            truncate_chars(&answer, 2600)
        ),
        vec![note_kind.into(), if use_rag { "rag".into() } else { "no-rag".into() }],
    );

    Ok(SendChatResult { session, citations: citations_clone, engine: engine_label, tools, delegated })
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
    // If the requested grant folder does not exist yet, create it (mkdir -p) instead of failing
    // with "Path not found" — the UI/agent may ask for a project folder that has not been made yet.
    let requested = PathBuf::from(&cleaned);
    if !requested.exists() {
        fs::create_dir_all(&requested).map_err(|e| format!("Could not create folder '{cleaned}': {e}"))?;
    }
    let canonical = fs::canonicalize(&requested).map_err(|e| format!("Path not found: {e}"))?;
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
// Chat Canvas: local files, images, relations, local CLI access
// ---------------------------------------------------------------------------

fn rel_inside(root: &Path, path: &Path) -> Option<String> {
    path.strip_prefix(root).ok().map(|p| p.to_string_lossy().replace('\\', "/"))
}

fn classify_local_file(path: &Path) -> (&'static str, &'static str) {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("").to_ascii_lowercase();
    if name == ".ionity.ai" || name.ends_with(".ionity.ai") {
        return ("note", "text/html");
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => ("image", "image/png"),
        "jpg" | "jpeg" => ("image", "image/jpeg"),
        "gif" => ("image", "image/gif"),
        "webp" => ("image", "image/webp"),
        "bmp" => ("image", "image/bmp"),
        "ico" => ("image", "image/x-icon"),
        "svg" => ("image", "image/svg+xml"),
        "avif" => ("image", "image/avif"),
        "pdf" => ("pdf", "application/pdf"),
        "md" | "markdown" | "mdx" => ("markdown", "text/markdown"),
        "txt" | "text" | "log" | "csv" | "tsv" | "json" | "jsonl" | "yaml" | "yml" | "toml" | "xml" | "ini" | "cfg" | "conf" | "env" => ("text", "text/plain"),
        "html" | "htm" | "css" | "scss" | "less" | "js" | "jsx" | "mjs" | "cjs" | "ts" | "tsx" | "py" | "rs" | "go" | "java" | "kt" | "swift" | "c" | "h" | "cpp" | "hpp" | "cs" | "rb" | "php" | "sh" | "bash" | "zsh" | "ps1" | "bat" | "cmd" | "sql" | "graphql" | "gql" | "vue" | "svelte" | "astro" | "dockerfile" | "gitignore" => ("code", "text/plain"),
        _ => ("binary", "application/octet-stream"),
    }
}

/// All directories whose files Fusion may preview and run CLI commands in: the active workspace,
/// explicit path grants and the downloads folder. Canonical paths only.
fn local_access_roots(state: &AppState) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(ws) = state.active_workspace().and_then(|p| fs::canonicalize(p).ok()) {
        roots.push(ws);
    }
    let grants: Vec<PathGrant> = state.vault_read(|v| Ok(v.path_grants.clone())).unwrap_or_default();
    for grant in grants {
        if let Ok(root) = fs::canonicalize(&grant.path) {
            if !roots.contains(&root) {
                roots.push(root);
            }
        }
    }
    let downloads = state.download_dir();
    let _ = fs::create_dir_all(&downloads);
    if let Ok(root) = fs::canonicalize(&downloads) {
        if !roots.contains(&root) {
            roots.push(root);
        }
    }
    roots
}

#[tauri::command]
fn read_local_file(state: State<'_, AppState>, path: String) -> Result<LocalFileView, String> {
    let requested = PathBuf::from(path.trim());
    let canonical = fs::canonicalize(&requested).map_err(|e| format!("File not found: {e}"))?;
    if !canonical.is_file() {
        return Err("Not a file.".into());
    }
    let roots = local_access_roots(&state);
    if !roots.iter().any(|root| canonical.starts_with(root)) {
        return Err("That file is outside your workspace, granted folders and download folder.".into());
    }
    let ws_root = state.active_workspace().and_then(|p| fs::canonicalize(p).ok());
    let meta = fs::metadata(&canonical).map_err(|e| format!("File not readable: {e}"))?;
    let size = meta.len();
    let name = canonical.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_string();
    let (kind, mime) = classify_local_file(&canonical);
    let relative_path = ws_root.as_ref().and_then(|root| rel_inside(root, &canonical)).unwrap_or_else(|| name.clone());
    let workspace_path = ws_root.as_ref().map(|p| display_path(p)).unwrap_or_default();
    let mut view = LocalFileView {
        abs_path: display_path(&canonical),
        relative_path,
        workspace_path,
        name,
        kind: kind.to_string(),
        mime: mime.to_string(),
        size,
        lines: 0,
        truncated: false,
        content: String::new(),
        data_url: None,
        html: None,
        note_path: None,
    };
    match kind {
        "image" => {
            if size > 12 * 1024 * 1024 {
                view.truncated = true;
            } else {
                let bytes = fs::read(&canonical).map_err(|e| format!("Could not read image: {e}"))?;
                view.data_url = Some(format!("data:{mime};base64,{}", B64.encode(bytes)));
            }
        }
        "note" => {
            view.note_path = Some(display_path(&canonical));
            if let Ok(parsed) = notes::read_ionity_file(&canonical) {
                view.html = Some(parsed.html);
            }
            let limit = 600_000usize;
            if size <= 6 * 1024 * 1024 {
                let bytes = fs::read(&canonical).unwrap_or_default();
                let text = String::from_utf8_lossy(&bytes).to_string();
                let count = text.lines().count();
                view.lines = count;
                view.truncated = text.len() > limit;
                view.content = text.chars().take(limit).collect();
            } else {
                view.truncated = true;
            }
        }
        "text" | "markdown" | "code" => {
            if size > 2 * 1024 * 1024 {
                view.truncated = true;
                view.content = "(File is larger than 2 MB — open it in your default app to view it.)".into();
            } else {
                let bytes = fs::read(&canonical).map_err(|e| format!("Could not read file: {e}"))?;
                if bytes.iter().take(2048).any(|b| *b == 0) {
                    view.kind = "binary".into();
                    view.mime = "application/octet-stream".into();
                } else {
                    let text = String::from_utf8_lossy(&bytes).to_string();
                    let limit = 500_000usize;
                    view.lines = text.lines().count();
                    view.truncated = text.len() > limit;
                    view.content = if view.truncated { text.chars().take(limit).collect() } else { text };
                }
            }
        }
        _ => {}
    }
    Ok(view)
}

#[tauri::command]
fn get_canvas_overview(state: State<'_, AppState>, workspace_path: Option<String>) -> Result<CanvasOverview, String> {
    let downloads = state.download_dir();
    let engine_exe = opencode::resolve_exe(&state).map(|(p, _)| display_path(&p)).unwrap_or_else(|| "opencode".into());
    let root = match workspace_path.as_deref().filter(|p| !p.trim().is_empty()) {
        Some(p) => Some(fs::canonicalize(p).map_err(|e| format!("Workspace not found: {e}"))?),
        None => state.active_workspace().and_then(|p| fs::canonicalize(p).ok()),
    };
    let mut overview = CanvasOverview {
        downloads_dir: display_path(&downloads),
        cli_hint: format!("{engine_exe} run --standalone"),
        ..Default::default()
    };
    let Some(root) = root else {
        // No folder open: Canvas still works from Chat artifacts — pasted images, captures in the
        // downloads/inbox folder and generated files. Nothing here requires a workspace.
        let mut files: Vec<CanvasFileEntry> = Vec::new();
        let walker = WalkDir::new(&downloads)
            .sort_by_file_name()
            .max_depth(3)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 { return true; }
                if e.file_type().is_dir() {
                    let name = e.file_name().to_string_lossy().to_ascii_lowercase();
                    return !matches!(name.as_str(), "npm-cache" | "uv-cache" | "mcp-auth" | "node_modules" | ".git" | "target") && !util::is_ignored_dir(&name);
                }
                true
            });
        for entry in walker.flatten() {
            if !entry.file_type().is_file() || files.len() >= 120 { continue; }
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let lower = name.to_ascii_lowercase();
            if lower.ends_with(".log") || lower.ends_with(".tmp") || lower.ends_with(".part") { continue; }
            let (kind, _mime) = classify_local_file(path);
            if kind == "binary" { continue; }
            let rel = rel_inside(&downloads, path).unwrap_or_else(|| name.clone());
            let modified_at = entry.metadata().ok().and_then(|m| m.modified().ok()).map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339()).unwrap_or_default();
            files.push(CanvasFileEntry {
                relative_path: format!("downloads/{rel}"),
                abs_path: display_path(path),
                name,
                kind: kind.to_string(),
                size: entry.metadata().map(|m| m.len()).unwrap_or(0),
                modified_at,
                is_note: false,
            });
        }
        files.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
        let mut images: Vec<CanvasFileEntry> = files.iter().filter(|f| f.kind == "image").cloned().collect();
        images.truncate(60);
        overview.files = files;
        overview.images = images;
        overview.links.push(CanvasLink { label: "Downloads, pasted images & captures".into(), path: display_path(&downloads), kind: "folder".into() });
        let grants: Vec<PathGrant> = state.vault_read(|v| Ok(v.path_grants.clone())).unwrap_or_default();
        for grant in grants.iter().take(6) {
            overview.links.push(CanvasLink { label: format!("Granted folder ({})", grant.mode), path: grant.path.clone(), kind: "grant".into() });
        }
        overview.cli_hint = if cfg!(windows) {
            format!("cd /d \"{}\"\n{} run --standalone", display_path(&downloads), engine_exe)
        } else {
            format!("cd \"{}\"\n{} run --standalone", display_path(&downloads), engine_exe)
        };
        return Ok(overview);
    };
    let ws_display = display_path(&root);
    let ws_name = root.file_name().and_then(|n| n.to_str()).unwrap_or("Workspace").to_string();
    overview.workspace_path = ws_display.clone();
    overview.workspace_name = ws_name.clone();
    overview.cli_hint = if cfg!(windows) {
        format!("cd /d \"{}\"\n{} run --standalone", ws_display, engine_exe)
    } else {
        format!("cd \"{}\"\n{} run --standalone", ws_display, engine_exe)
    };

    let mut files: Vec<CanvasFileEntry> = Vec::new();
    let walker = WalkDir::new(&root)
        .sort_by_file_name()
        .max_depth(10)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 { return true; }
            if e.file_type().is_dir() {
                let name = e.file_name().to_string_lossy();
                return !util::is_ignored_dir(&name);
            }
            true
        });
    for entry in walker.flatten() {
        if !entry.file_type().is_file() { continue; }
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        if lower.starts_with(".ionity.ai.bak-") || lower.starts_with(".ionity.ai.tmp-") || lower.starts_with(".ionity.ai.old-") {
            continue;
        }
        if files.len() >= 600 { break; }
        let path = entry.path();
        let (kind, _mime) = classify_local_file(path);
        let is_note = kind == "note";
        let rel = rel_inside(&root, path).unwrap_or_else(|| name.clone());
        let modified_at = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .map(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339())
            .unwrap_or_default();
        files.push(CanvasFileEntry {
            relative_path: rel,
            abs_path: display_path(path),
            name,
            kind: kind.to_string(),
            size: entry.metadata().map(|m| m.len()).unwrap_or(0),
            modified_at,
            is_note,
        });
    }
    files.sort_by(|a, b| a.relative_path.to_lowercase().cmp(&b.relative_path.to_lowercase()));
    let mut images: Vec<CanvasFileEntry> = files.iter().filter(|f| f.kind == "image").cloned().collect();
    images.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    images.truncate(60);

    // Local links: workspace root, notes, download folder and granted folders.
    overview.links.push(CanvasLink { label: "Workspace root".into(), path: ws_display.clone(), kind: "folder".into() });
    let root_note = root.join(".ionity.ai");
    overview.links.push(CanvasLink {
        label: "Folder memory (.ionity.ai)".into(),
        path: display_path(&root_note),
        kind: "note".into(),
    });
    let aedi_dir = if root.join("AEDi").is_dir() { root.join("AEDi") } else { root.join("ml") };
    if aedi_dir.join("INDEX.json").is_file() {
        overview.links.push(CanvasLink { label: "AEDi folder (AEDi/) — local memory & index".into(), path: display_path(&aedi_dir), kind: "folder".into() });
    }
    overview.links.push(CanvasLink { label: "Downloads & exports".into(), path: display_path(&downloads), kind: "folder".into() });
    let grants: Vec<PathGrant> = state.vault_read(|v| Ok(v.path_grants.clone())).unwrap_or_default();
    for grant in grants.iter().take(8) {
        overview.links.push(CanvasLink { label: format!("Granted folder ({})", grant.mode), path: grant.path.clone(), kind: "grant".into() });
    }
    overview.files = files;
    overview.images = images;

    // Relation graph: workspace -> folders/notes/files -> memories -> related files, plus Ionity Index.
    let mut nodes: Vec<CanvasNode> = Vec::new();
    let mut edges: Vec<CanvasEdge> = Vec::new();
    let mut node_ids: HashSet<String> = HashSet::new();
    let mut edge_keys: HashSet<String> = HashSet::new();
    macro_rules! add_node {
        ($node:expr) => {{
            let node = $node;
            if node_ids.insert(node.id.clone()) {
                nodes.push(node);
            }
        }};
    }
    macro_rules! add_edge {
        ($from:expr, $to:expr, $label:expr) => {{
            let from_s: String = $from.to_string();
            let to_s: String = $to.to_string();
            let label_s: String = $label.to_string();
            let key = format!("{from_s}|{to_s}|{label_s}");
            if node_ids.contains(&from_s) && node_ids.contains(&to_s) && edge_keys.insert(key) {
                edges.push(CanvasEdge { from: from_s, to: to_s, label: label_s });
            }
        }};
    }
    add_node!(CanvasNode { id: "ws".into(), label: ws_name, kind: "workspace".into(), path: Some(ws_display.clone()), detail: ws_display.clone() });
    if root_note.is_file() {
        add_node!(CanvasNode { id: "note:root".into(), label: ".ionity.ai".into(), kind: "note".into(), path: Some(display_path(&root_note)), detail: "Append-only root folder memory".into() });
        add_edge!("ws", "note:root", "memory");
    }
    // Group non-note files by parent folder.
    let mut by_folder: BTreeMap<String, Vec<&CanvasFileEntry>> = BTreeMap::new();
    for file in &overview.files {
        if file.is_note { continue; }
        let parent = file.relative_path.rsplit_once('/').map(|(p, _)| p.to_string()).unwrap_or_default();
        by_folder.entry(parent).or_default().push(file);
    }
    let mut folder_keys: Vec<String> = by_folder.keys().cloned().collect();
    folder_keys.sort_by_key(|k| (k.is_empty(), std::cmp::Reverse(by_folder.get(k).map(|v| v.len()).unwrap_or(0)), k.clone()));
    let mut file_node_ids: HashMap<String, String> = HashMap::new();
    for folder in folder_keys.iter().take(10) {
        let group = &by_folder[folder];
        let (folder_id, folder_label, folder_path, folder_detail) = if folder.is_empty() {
            ("folder:root".to_string(), "Workspace root".to_string(), ws_display.clone(), format!("{} files", group.len()))
        } else {
            let abs = display_path(&root.join(folder));
            (format!("folder:{folder}"), folder.clone(), abs, format!("{} files", group.len()))
        };
        add_node!(CanvasNode { id: folder_id.clone(), label: folder_label, kind: "folder".into(), path: Some(folder_path), detail: folder_detail });
        add_edge!("ws", &folder_id, "contains");
        let note_abs = if folder.is_empty() { root_note.clone() } else { root.join(folder).join(".ionity.ai") };
        if !folder.is_empty() && note_abs.is_file() {
            let note_id = format!("note:{folder}");
            add_node!(CanvasNode { id: note_id.clone(), label: format!("{folder}/.ionity.ai"), kind: "note".into(), path: Some(display_path(&note_abs)), detail: "Folder memory".into() });
            add_edge!(&folder_id, &note_id, "memory");
        }
        for file in group.iter().take(6) {
            if nodes.len() >= 85 { break; }
            let file_id = format!("file:{}", file.relative_path);
            add_node!(CanvasNode { id: file_id.clone(), label: file.name.clone(), kind: "file".into(), path: Some(file.abs_path.clone()), detail: format!("{} · {} bytes", file.kind, file.size) });
            add_edge!(&folder_id, &file_id, "file");
            file_node_ids.insert(file.relative_path.clone(), file_id);
        }
    }
    // Recent memories for this workspace + their related files.
    let memories: Vec<MemoryView> = state
        .vault_read(|vault| {
            let mut list: Vec<MemoryView> = vault
                .memories
                .iter()
                .filter(|m| {
                    m.workspace_path.as_deref().map(|p| p.eq_ignore_ascii_case(&ws_display) || Path::new(p).starts_with(&root)).unwrap_or(false)
                        || m.related_paths.iter().any(|rp| {
                            let p = PathBuf::from(rp);
                            if p.is_absolute() { p.starts_with(&root) } else { root.join(p).exists() }
                        })
                })
                .map(|m| memory_view(m, &vault.memories))
                .collect();
            list.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
            list.truncate(8);
            Ok(list)
        })
        .unwrap_or_default();
    for mem in memories {
        if nodes.len() >= 100 { break; }
        let mem_id = format!("mem:{}", mem.id);
        add_node!(CanvasNode { id: mem_id.clone(), label: mem.title.clone(), kind: "memory".into(), path: None, detail: truncate_chars(&mem.content, 160) });
        add_edge!("ws", &mem_id, "remembers");
        for rp in mem.related_paths.iter().take(3) {
            let candidate = if Path::new(rp).is_absolute() { PathBuf::from(rp) } else { root.join(rp) };
            let Ok(canon) = fs::canonicalize(&candidate) else { continue; };
            if !canon.starts_with(&root) { continue; }
            let rel = rel_inside(&root, &canon).unwrap_or_else(|| rp.clone());
            let file_id = file_node_ids.get(&rel).cloned().unwrap_or_else(|| {
                let id = format!("file:{rel}");
                add_node!(CanvasNode { id: id.clone(), label: canon.file_name().and_then(|n| n.to_str()).unwrap_or(&rel).to_string(), kind: "file".into(), path: Some(display_path(&canon)), detail: rel.clone() });
                file_node_ids.insert(rel.clone(), id.clone());
                id
            });
            add_edge!(&mem_id, &file_id, "about");
        }
    }
    let has_index = state.vault_read(|v| Ok(!v.ionity_index.docs.is_empty())).unwrap_or(false);
    if has_index {
        add_node!(CanvasNode { id: "index".into(), label: "Ionity Index".into(), kind: "index".into(), path: None, detail: "Official brand, ecosystem and legal knowledge from index.ionity.co.za".into() });
        add_edge!("ws", "index", "official knowledge");
    }
    overview.nodes = nodes;
    overview.edges = edges;
    Ok(overview)
}

#[tauri::command]
fn run_local_cli(state: State<'_, AppState>, command: String, cwd: Option<String>) -> Result<CliResult, String> {
    let command = command.trim().to_string();
    if command.is_empty() {
        return Err("Enter a command to run.".into());
    }
    if command.len() > 4000 {
        return Err("That command is too long (4000 character limit).".into());
    }
    let roots = local_access_roots(&state);
    let active = state.active_workspace().and_then(|p| fs::canonicalize(p).ok());
    let workdir: PathBuf = match cwd.as_deref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(c) => {
            let p = PathBuf::from(c);
            let joined = if p.is_absolute() { p } else if let Some(ws) = &active { ws.join(p) } else { return Err("Open a workspace before running a relative command.".into()); };
            let canon = fs::canonicalize(&joined).map_err(|e| format!("Working directory not found: {e}"))?;
            if !canon.is_dir() { return Err("Working directory is not a folder.".into()); }
            if !roots.iter().any(|root| canon.starts_with(root)) { return Err("That folder is outside your workspace, granted folders and download folder.".into()); }
            canon
        }
        None => active.clone().or_else(|| roots.first().cloned()).ok_or_else(|| "Open a workspace before running local commands.".to_string())?,
    };
    let mut envs: BTreeMap<String, String> = BTreeMap::new();
    envs.insert("IONITY_WORKSPACE".into(), display_path(&workdir));
    #[cfg(windows)]
    let (program, args): (&str, Vec<String>) = ("cmd", vec!["/C".into(), command.clone()]);
    #[cfg(not(windows))]
    let (program, args): (&str, Vec<String>) = ("sh", vec!["-lc".into(), command.clone()]);
    let started = std::time::Instant::now();
    let result = opencode::run_capture(Path::new(program), &args, &workdir, &envs, std::time::Duration::from_secs(60));
    let duration_ms = started.elapsed().as_millis() as u64;
    let (exit_code, raw_out, raw_err, timed_out) = match result {
        Ok((code, out, err)) => (code, out, err, false),
        Err(err) => {
            let text = format!("{err:#}");
            if text.to_lowercase().contains("timed out") {
                (-1, String::new(), text, true)
            } else {
                return Err(text);
            }
        }
    };
    let stdout = truncate_chars(&strip_ansi(&raw_out), 60_000);
    let stderr = truncate_chars(&strip_ansi(&raw_err), 20_000);
    log_to_active_note(
        &state,
        "cli",
        &format!("Local CLI: {}", truncate_chars(&command, 70)),
        &format!("exit {exit_code} · {} ms · {}", duration_ms, display_path(&workdir)),
        &format!(
            "Command:\n{}\n\nWorking directory:\n{}\n\nOutput:\n{}{}",
            command,
            display_path(&workdir),
            stdout,
            if stderr.trim().is_empty() { String::new() } else { format!("\n\nStderr:\n{stderr}") }
        ),
        vec!["cli".into(), "canvas".into()],
    );
    Ok(CliResult { command, cwd: display_path(&workdir), exit_code, stdout, stderr, duration_ms, timed_out })
}

#[tauri::command]
fn open_terminal(state: State<'_, AppState>, cwd: Option<String>) -> Result<(), String> {
    let roots = local_access_roots(&state);
    let active = state.active_workspace().and_then(|p| fs::canonicalize(p).ok());
    let dir = match cwd.as_deref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(c) => {
            let p = PathBuf::from(c);
            let joined = if p.is_absolute() { p } else if let Some(ws) = &active { ws.join(p) } else { return Err("Open a workspace first.".into()); };
            let canon = fs::canonicalize(&joined).map_err(|e| format!("Folder not found: {e}"))?;
            if !canon.is_dir() || !roots.iter().any(|root| canon.starts_with(root)) {
                return Err("That folder is outside your workspace, granted folders and download folder.".into());
            }
            canon
        }
        None => active.clone().or_else(|| roots.first().cloned()).ok_or_else(|| "Open a workspace first.".to_string())?,
    };
    let dir_text = display_path(&dir);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", "cmd", "/K", &format!("cd /d \"{dir_text}\"")])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("Could not open a terminal: {e}"))?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let attempts: Vec<(&str, Vec<String>)> = vec![
            ("x-terminal-emulator", vec!["-e".into(), "bash".into(), "-lc".into(), format!("cd '{}'; exec bash", dir_text.replace('\'', "'\\''"))]),
            ("gnome-terminal", vec![format!("--working-directory={dir_text}")]),
            ("konsole", vec!["--workdir".into(), dir_text.clone()]),
            ("xfce4-terminal", vec![format!("--working-directory={dir_text}")]),
            ("xterm", vec!["-e".into(), "bash".into(), "-lc".into(), format!("cd '{}'; exec bash", dir_text.replace('\'', "'\\''"))]),
        ];
        for (program, args) in attempts {
            if std::process::Command::new(program).args(&args).spawn().is_ok() {
                return Ok(());
            }
        }
        Err("No terminal emulator was found. Use the built-in CLI runner instead.".into())
    }
}

/// Open a website in Fusion's own browser window. WebView2 (Windows) / WebKitGTK (Linux) keep the
/// cookies and signed-in sessions in Fusion's browser profile, so Canva, Google, GitHub and other
/// platforms stay signed in on this device without leaving the app.
#[tauri::command]
fn open_app_browser(app: tauri::AppHandle, url: String, title: Option<String>) -> Result<String, String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    let raw = url.trim();
    if raw.is_empty() {
        return Err("Enter a website address.".into());
    }
    let parsed: tauri::Url = raw.parse().map_err(|e| format!("That is not a valid web address: {e}"))?;
    let scheme = parsed.scheme();
    if scheme != "https" && scheme != "http" {
        return Err("Only http:// and https:// addresses can open in the in-app browser.".into());
    }
    let host = parsed.host_str().unwrap_or("site").to_string();
    let slug: String = host
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_lowercase() } else { '-' })
        .collect();
    let mut label = format!("web-{}", slug.trim_matches('-'));
    if label == "web-" || label.len() > 48 {
        label = format!("web-{}", &sha256_hex_str(&host)[..12]);
    }
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.navigate(parsed);
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(label);
    }
    let window_title = title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| format!("{host} — Ionity Browser"));
    // Creating a WebView2 window can wait on the first navigation (heavy sites like Canva), so build
    // it on a background thread and return immediately: the UI toast clears at once and the window
    // opens as soon as WebView2 is ready.
    let app_handle = app.clone();
    let window_label = label.clone();
    std::thread::spawn(move || {
        if let Err(err) = WebviewWindowBuilder::new(&app_handle, &window_label, WebviewUrl::External(parsed))
            .title(window_title)
            .inner_size(1280.0, 860.0)
            .min_inner_size(860.0, 560.0)
            .build()
        {
            eprintln!("[ionity-fusion] could not open in-app browser: {err}");
        }
    });
    Ok(label)
}

/// Save a clipboard image (data URL) from Chat paste into `<download>/pasted/` and return its local
/// path so it can be attached to the turn like any other document.
#[tauri::command]
fn save_pasted_image(state: State<'_, AppState>, data_url: String) -> Result<String, String> {
    let (meta, payload) = data_url.split_once(";base64,").ok_or_else(|| "Clipboard image is not a base64 data URL.".to_string())?;
    let bytes = B64.decode(payload.trim()).map_err(|e| format!("Clipboard image could not be decoded: {e}"))?;
    if bytes.is_empty() {
        return Err("Clipboard image is empty.".into());
    }
    if bytes.len() > 15 * 1024 * 1024 {
        return Err("Clipboard image is larger than 15 MB.".into());
    }
    let ext = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "png"
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        "jpg"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.starts_with(b"RIFF") {
        "webp"
    } else if meta.to_ascii_lowercase().contains("jpeg") || meta.to_ascii_lowercase().contains("jpg") {
        "jpg"
    } else {
        "png"
    };
    let dir = state.download_dir().join("pasted");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create pasted-image folder: {e}"))?;
    let name = format!("pasted-{}.{ext}", chrono::Local::now().format("%Y%m%d-%H%M%S"));
    let path = dir.join(name);
    fs::write(&path, &bytes).map_err(|e| format!("Could not save clipboard image: {e}"))?;
    Ok(display_path(&path))
}

fn parse_memory_file(path: &Path) -> Result<Vec<(String, String, Vec<String>)>, String> {
    let meta = fs::metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if meta.len() > 4 * 1024 * 1024 {
        return Err(format!("{} is larger than 4 MB and was skipped.", path.display()));
    }
    let text = String::from_utf8_lossy(&fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?).to_string();
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("Imported memory").to_string();
    let string_list = |value: Option<&serde_json::Value>| -> Vec<String> {
        value
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(|x| x.as_str().map(|s| s.trim().to_string())).filter(|s| !s.is_empty()).collect())
            .unwrap_or_default()
    };
    let mut out = Vec::new();
    if ext == "json" {
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) {
            let items = value.as_array().cloned().or_else(|| value.get("memories").and_then(|v| v.as_array()).cloned()).unwrap_or_default();
            for (idx, item) in items.iter().enumerate() {
                let title = item.get("title").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| format!("{stem} {}", idx + 1));
                let content = item.get("content").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                if content.is_empty() { continue; }
                out.push((title, content, string_list(item.get("tags"))));
            }
            if !out.is_empty() { return Ok(out); }
        }
    }
    if ext == "jsonl" {
        for (idx, line) in text.lines().enumerate() {
            let line = line.trim();
            if line.is_empty() { continue; }
            if let Ok(item) = serde_json::from_str::<serde_json::Value>(line) {
                let content = item.get("content").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                if content.is_empty() { continue; }
                let title = item.get("title").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| format!("{stem} {}", idx + 1));
                out.push((title, content, string_list(item.get("tags"))));
            }
        }
        if !out.is_empty() { return Ok(out); }
    }
    if ext == "csv" {
        for line in text.lines().skip(1) {
            let cols: Vec<&str> = line.splitn(3, ',').collect();
            if cols.len() >= 2 {
                let title = cols[0].trim().trim_matches('"').to_string();
                let content = cols[1].trim().trim_matches('"').to_string();
                if !title.is_empty() && !content.is_empty() {
                    let tags: Vec<String> = cols.get(2).map(|c| c.trim().trim_matches('"').split([';', '|']).map(|t| t.trim().to_string()).filter(|t| !t.is_empty()).collect()).unwrap_or_default();
                    out.push((title, content, tags));
                }
            }
        }
        if !out.is_empty() { return Ok(out); }
    }
    // Markdown / plain text: optional YAML front matter, a leading H1 title, rest is content.
    let mut body = text.as_str();
    let mut title: Option<String> = None;
    let mut tags: Vec<String> = Vec::new();
    if let Some(rest) = body.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let front = &rest[..end];
            for line in front.lines() {
                if let Some((key, value)) = line.split_once(':') {
                    let key = key.trim().to_ascii_lowercase();
                    let val = value.trim().trim_matches('"').trim_matches('\'');
                    if key == "title" && !val.is_empty() {
                        title = Some(val.to_string());
                    } else if key == "tags" {
                        let cleaned = val.trim_start_matches('[').trim_end_matches(']');
                        tags = cleaned.split(',').map(|t| t.trim().trim_matches('"').trim_matches('\'').to_string()).filter(|t| !t.is_empty()).collect();
                    }
                }
            }
            body = &rest[end + 4..];
        }
    }
    let mut lines: Vec<&str> = body.lines().collect();
    while lines.first().map(|l| l.trim().is_empty()).unwrap_or(false) { lines.remove(0); }
    if title.is_none() {
        if let Some(first) = lines.first() {
            if let Some(h) = first.trim().strip_prefix("# ") {
                title = Some(h.trim().to_string());
                lines.remove(0);
            }
        }
    }
    let content = lines.join("\n").trim().to_string();
    if !content.is_empty() {
        out.push((title.unwrap_or(stem), content, tags));
    }
    Ok(out)
}

/// Import memories from local Markdown, text, JSON, JSONL or CSV files chosen by the user.
#[tauri::command]
fn import_memories(state: State<'_, AppState>, paths: Vec<String>) -> Result<ImportMemoriesResult, String> {
    let settings = state.load_settings();
    let actor = state.actor();
    let active_ws = settings.active_workspace.clone();
    let mut parsed: Vec<(String, String, Vec<String>)> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut file_count = 0usize;
    for raw in paths.into_iter().take(100) {
        let path = PathBuf::from(raw.trim());
        if !path.is_file() {
            errors.push(format!("Not a file: {}", path.display()));
            continue;
        }
        file_count += 1;
        match parse_memory_file(&path) {
            Ok(entries) if entries.is_empty() => errors.push(format!("{} had no readable memories.", path.display())),
            Ok(entries) => parsed.extend(entries),
            Err(err) => errors.push(err),
        }
    }
    if parsed.is_empty() {
        return Ok(ImportMemoriesResult { imported: 0, files: file_count, skipped: 0, errors });
    }
    parsed.truncate(500);
    let cleaned: Vec<(String, String, Vec<String>)> = parsed
        .into_iter()
        .filter_map(|(title, content, tags)| {
            let title = truncate_chars(title.trim(), 140);
            let content = truncate_chars(content.trim(), 12000);
            if title.is_empty() || content.is_empty() { None } else { Some((title, content, tags)) }
        })
        .collect();
    let skipped = 0usize;
    let imported = state.vault_write(|vault, _| {
        let now = now_iso();
        let mut count = 0usize;
        for (title, content, tags) in cleaned {
            let mut tag_set: std::collections::BTreeSet<String> = tags.into_iter().map(|t| t.trim().trim_start_matches('#').to_lowercase()).filter(|t| !t.is_empty()).collect();
            tag_set.insert("import".into());
            let (remote, local, engine) = rag::memory_embeddings(&settings, &title, &content);
            vault.memories.push(Memory {
                id: new_id(),
                title,
                content,
                tags: tag_set.into_iter().collect(),
                links: Vec::new(),
                related_paths: Vec::new(),
                workspace_path: active_ws.clone(),
                source: "import".into(),
                created_at: now.clone(),
                updated_at: now.clone(),
                embedding: remote,
                local_embedding: local,
                embed_engine: engine,
            });
            count += 1;
        }
        push_activity(vault, "memory", "Memories imported", &format!("{count} memories imported from {file_count} file(s)"), active_ws.as_deref(), Some(actor.clone()));
        Ok(count)
    })?;
    Ok(ImportMemoriesResult { imported, files: file_count, skipped, errors })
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

/// Chrome/Edge native messaging host entry point (`ionity-fusion --native-bridge`).
pub fn run_native_bridge() -> i32 {
    bridge::run()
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
            configure_vault_lock,
            unlock_vault,
            unlock_with_device_key,
            lock_vault,
            refresh_geolocation,
            update_preferences,
            set_download_dir,
            save_ai_settings,
            test_provider,
            set_opencode_path,
            get_engine_info,
            sync_opencode_config,
            open_external_url,
            desktop::notify_desktop,
            desktop::set_update_token,
            desktop::check_for_updates,
            desktop::download_update,
            desktop::install_update,
            get_legal_documents,
            read_legal_document,
            get_dashboard,
            open_workspace,
            index_workspace,
            get_workspace,
            workspace_tree,
            workspace_create_folder,
            workspace_create_file,
            workspace_import_files,
            workspace_rename_entry,
            workspace_delete_entry,
            download_file_to,
            scope::scope_analyze_file,
            scope::scope_hex_slice,
            scope::scope_diff_files,
            terminal::pty_spawn,
            terminal::pty_write,
            terminal::pty_resize,
            terminal::pty_kill,
            terminal::pty_list,
            terminal::pty_recent_output,
            gitops::git_status_summary,
            gitops::git_file_diff,
            gitops::git_revert_file,
            gitops::checkpoint_create,
            gitops::checkpoint_list,
            gitops::checkpoint_restore,
            missions::mission_list,
            missions::mission_spawn,
            missions::mission_cancel,
            missions::mission_delete,
            browser_agent::browser_agent_run,
            workspace_symbols,
            cancel_chat_turn,
            inline_ai_assist,
            projects::workspace_archive_create,
            projects::workspace_decode_file,
            projects::workspace_link_info,
            projects::screen_navigate,
            projects::screen_screenshot,
            projects::screen_ocr_current,
            projects::index_folders_list,
            projects::index_ensure_folder_note,
            chat_report::chat_report_get,
            chat_report::chat_report_save_file,
            preview::preview_start,
            preview::preview_stop,
            preview::preview_html_inline,
            preview::preview_wsl_start,
            preview::preview_wsl_stop,
            preview::wsl_status,
            dropzone::dropzone_inspect,
            dropzone::dropzone_test_script,
            dropzone::dropzone_stop_test,
            nest::nest_status,
            nest::nest_set_dir,
            nest::nest_add_data,
            nest::nest_list_data,
            read_workspace_file,
            read_ionity_file,
            read_folder_note,
            append_folder_note,
            rag_search,
            list_memories,
            save_memory,
            delete_memory,
            import_memories,
            get_memory_relations,
            export_vault,
            import_vault,
            list_chats,
            new_chat,
            select_chat,
            delete_chat,
            send_chat,
            list_projects,
            save_project,
            delete_project,
            set_chat_project,
            list_tasks,
            save_task,
            toggle_task,
            delete_task,
            run_task_now,
            run_due_tasks,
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
            roadmap::roadmap_get,
            roadmap::roadmap_add_item,
            roadmap::roadmap_update_item,
            roadmap::roadmap_push,
            roadmap::roadmap_pull,
            mcp::mcp_test_connection,
            mcp::mcp_call_tool,
            providers::scan_ai_sources,
            providers::connect_ai_source,
            providers::auto_setup_ai,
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
            remove_path_grant,
            get_canvas_overview,
            read_local_file,
            run_local_cli,
            open_terminal,
            open_app_browser,
            save_pasted_image,
            ml::publish_ml_folder,
            ml::get_ml_insights,
            cliproviders::cli_providers_list,
            cliproviders::cli_provider_connections,
            cliproviders::cli_provider_save_token,
            cliproviders::cli_provider_disconnect,
            cliproviders::cli_provider_login_start,
            cliproviders::cli_provider_login_poll,
            cliproviders::cli_provider_login_cancel,
            sandbox::sandbox_list,
            sandbox::sandbox_save,
            sandbox::sandbox_capture_env,
            sandbox::sandbox_apply_structure,
            sandbox::sandbox_activate,
            sandbox::sandbox_deactivate,
            sandbox::sandbox_delete,
            envscan::env_scan,
            envscan::list_db_profiles,
            envscan::save_db_profile,
            envscan::delete_db_profile,
            envscan::toggle_db_profile,
            envscan::import_env_db,
            envscan::test_db_profile,
            envscan::pull_ollama_model
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ionity Fusion");
}


#[cfg(test)]
mod delegation_tests {
    use super::looks_like_workload;

    #[test]
    fn hands_on_requests_are_delegated_to_agent() {
        assert!(looks_like_workload("Create a README for this project"));
        assert!(looks_like_workload("Fix the failing auth test and run it"));
        assert!(looks_like_workload("Please build a small CLI script in this folder"));
        assert!(looks_like_workload("Can you refactor src/billing.ts"));
        assert!(looks_like_workload("Run git status and summarise what changed"));
        assert!(looks_like_workload("Connect the Slack MCP connector"));
    }

    #[test]
    fn pure_questions_stay_with_main_ai_answer_mode() {
        assert!(!looks_like_workload("What does this project do?"));
        assert!(!looks_like_workload("How is my vault secured?"));
        assert!(!looks_like_workload("Explain the billing rules"));
        assert!(!looks_like_workload("Which files define the API key handling?"));
        assert!(!looks_like_workload("Summarize the architecture"));
        assert!(!looks_like_workload(""));
    }
}


#[cfg(test)]
mod local_save_tests {
    use super::*;

    #[test]
    fn detects_remember_and_save_intents() {
        let remember = detect_local_save_intent("Remember this: I prefer concise ZAR summaries.").expect("remember intent");
        assert!(!remember.as_file);
        assert_eq!(remember.content, "I prefer concise ZAR summaries.");
        assert_eq!(auto_memory_title(&remember.content), "I prefer concise ZAR summaries.");

        let plain = detect_local_save_intent("remember the deploy key rotates on Fridays").expect("plain remember");
        assert!(!plain.as_file);
        assert!(plain.content.contains("deploy key rotates"));

        let file = detect_local_save_intent("save this to a file notes/plan.md: Step 1 ship it").expect("file intent");
        assert!(file.as_file);
        assert_eq!(file.file_hint.as_deref(), Some("notes/plan.md"));
        assert_eq!(file.content, "Step 1 ship it");

        assert!(detect_local_save_intent("what is the weather today?").is_none());
    }

    #[test]
    fn saves_local_note_file_inside_root_and_blocks_traversal() {
        let base = std::env::temp_dir().join(format!("ionity-save-test-{}", new_id()));
        fs::create_dir_all(&base).unwrap();
        let p = save_local_note_file(&base, Some("notes/plan.md"), "Step 1 ship it").unwrap();
        assert_eq!(p, base.join("notes").join("plan.md"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "Step 1 ship it");
        let escaped = save_local_note_file(&base, Some("../../outside.md"), "safe").unwrap();
        assert!(escaped.starts_with(&base), "path traversal must stay inside the workspace root");
        assert!(escaped.to_string_lossy().ends_with(".md"), "escaped={}", escaped.display());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn notify_intent_parses_reminder_with_email_and_memory_context() {
        let n = detect_notify_intent("notify me in 30 minutes to email the client report and remember this: send PDF by 5pm").expect("notify intent");
        assert!(n.wants_email);
        assert!(n.prompt.contains("email"));
        assert!(n.title.to_lowercase().contains("email the client report"));
        assert!(detect_notify_intent("what is the time?").is_none());
        let mem = detect_local_save_intent("remember this: production deploy key rotates on Fridays at 09:00").expect("remember intent");
        assert!(!mem.as_file);
        assert!(mem.content.contains("deploy key rotates"));
    }
}
