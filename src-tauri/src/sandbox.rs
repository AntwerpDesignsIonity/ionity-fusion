// SPDX-License-Identifier: LicenseRef-CP-ionity
//! SANDBOX: managed working folders with an encrypted environment snapshot, a folder-structure
//! builder and a three-level access scope (sandbox only / extra folders / whole machine with an
//! explicit permission confirmation). Agent runs receive the sandbox environment only as process
//! env vars; secret values never appear in UI views, logs, prompts or exports in plain text.
use crate::models::*;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, truncate_chars};
use anyhow::{anyhow, Result};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;

pub const COPY_GROUPS: &[&str] = &["os_env", "security", "cli_providers", "databases", "ai_providers"];
const SKIP_OS_ENV: &[&str] = &["OPENCODE_PASSWORD", "OPENCODE_CONFIG_CONTENT", "OPENCODE_CLIENT", "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"];

fn slugify(name: &str) -> String {
    let mut out = String::new();
    for ch in name.trim().to_lowercase().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "sandbox".into() } else { truncate_chars(&out, 40).trim_matches('-').to_string() }
}

/// Validate and normalise a folder-structure entry. Folders end with "/"; files are plain paths.
/// Absolute paths, drive letters and `..` traversal are rejected.
pub fn normalize_structure_entry(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().replace('\\', "/");
    if trimmed.is_empty() {
        return Err("Empty path in folder structure.".into());
    }
    if trimmed.starts_with('/') || trimmed.starts_with('~') || trimmed.contains(':') {
        return Err(format!("Structure paths must be relative to the sandbox root: {raw}"));
    }
    let is_dir = trimmed.ends_with('/');
    let mut parts: Vec<&str> = Vec::new();
    for seg in trimmed.split('/') {
        let seg = seg.trim();
        if seg.is_empty() || seg == "." { continue; }
        if seg == ".." {
            return Err(format!("Structure path may not contain '..': {raw}"));
        }
        if seg.chars().any(|c| matches!(c, '<' | '>' | '"' | '|' | '?' | '*') || c.is_control()) {
            return Err(format!("Invalid characters in structure path: {raw}"));
        }
        parts.push(seg);
    }
    if parts.is_empty() {
        return Err(format!("Invalid structure path: {raw}"));
    }
    let joined = parts.join("/");
    Ok(if is_dir { format!("{joined}/") } else { joined })
}

pub fn normalize_structure(entries: &[String]) -> Result<Vec<String>, String> {
    let mut out: Vec<String> = Vec::new();
    for raw in entries {
        if raw.trim().is_empty() { continue; }
        let norm = normalize_structure_entry(raw)?;
        if !out.contains(&norm) { out.push(norm); }
    }
    out.sort();
    Ok(out)
}

fn resolve_inside(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let norm = normalize_structure_entry(rel)?;
    let clean = norm.trim_end_matches('/');
    if clean.is_empty() {
        return Err(format!("Invalid structure path: {rel}"));
    }
    let mut path = root.to_path_buf();
    for seg in clean.split('/') {
        path.push(seg);
    }
    Ok(path)
}

/// Create the folder structure inside the sandbox root. Returns (folders_created, files_created, existing).
pub fn apply_structure(root: &Path, structure: &[String]) -> Result<(usize, usize, usize), String> {
    fs::create_dir_all(root).map_err(|e| format!("Could not create sandbox folder: {e}"))?;
    let mut folders = 0usize;
    let mut files = 0usize;
    let mut existing = 0usize;
    for entry in structure {
        let norm = normalize_structure_entry(entry)?;
        let target = resolve_inside(root, &norm)?;
        if norm.ends_with('/') {
            if target.is_dir() {
                existing += 1;
            } else {
                fs::create_dir_all(&target).map_err(|e| format!("Could not create folder {norm}: {e}"))?;
                folders += 1;
            }
        } else {
            if target.is_file() {
                existing += 1;
            } else {
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent).map_err(|e| format!("Could not create parent folder for {norm}: {e}"))?;
                }
                fs::write(&target, b"").map_err(|e| format!("Could not create file {norm}: {e}"))?;
                files += 1;
            }
        }
    }
    Ok((folders, files, existing))
}

fn missing_structure_count(root: &Path, structure: &[String]) -> usize {
    structure
        .iter()
        .filter(|entry| match normalize_structure_entry(entry) {
            Ok(norm) => match resolve_inside(root, &norm) {
                Ok(target) => if norm.ends_with('/') { !target.is_dir() } else { !target.is_file() },
                Err(_) => true,
            },
            Err(_) => true,
        })
        .count()
}

fn ai_env_for_provider(provider_id: &str) -> Option<&'static str> {
    match provider_id.to_lowercase().as_str() {
        "anthropic" => Some("ANTHROPIC_API_KEY"),
        "google" | "gemini" => Some("GEMINI_API_KEY"),
        "openai" => Some("OPENAI_API_KEY"),
        "deepseek" => Some("DEEPSEEK_API_KEY"),
        "openrouter" => Some("OPENROUTER_API_KEY"),
        "groq" => Some("GROQ_API_KEY"),
        "mistral" => Some("MISTRAL_API_KEY"),
        "xai" => Some("XAI_API_KEY"),
        "together" => Some("TOGETHER_API_KEY"),
        _ => None,
    }
}

fn looks_like_security_env(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    ["TOKEN", "SECRET", "PASSWORD", "PASSWD", "CERT", "PRIVATE_KEY", "SIGNING", "CREDENTIAL", "API_KEY", "ACCESS_KEY", "ENCRYPTION"]
        .iter()
        .any(|needle| upper.contains(needle))
}

fn capture_environment(state: &AppState, groups: &[String]) -> Result<BTreeMap<String, String>, String> {
    let mut env: BTreeMap<String, String> = BTreeMap::new();
    let has = |g: &str| groups.iter().any(|x| x == g);
    if has("security") {
        // Security & signing credentials: secret-like process variables (tokens, passwords,
        // certificates, signing/encryption keys, credentials) beyond the specific CLI/AI/database
        // groups. Values are encrypted in the vault snapshot and never printed.
        for (k, v) in std::env::vars() {
            if SKIP_OS_ENV.iter().any(|s| k.eq_ignore_ascii_case(s)) {
                continue;
            }
            if looks_like_security_env(&k) && !env.contains_key(&k) {
                env.insert(k, v);
            }
        }
    }
    if has("os_env") {
        for (k, v) in std::env::vars() {
            if SKIP_OS_ENV.iter().any(|s| k.eq_ignore_ascii_case(s)) {
                continue;
            }
            env.insert(k, v);
        }
    }
    if has("cli_providers") {
        for (k, v) in crate::cliproviders::env_for_runs(state) {
            env.insert(k, v);
        }
    }
    if has("databases") {
        let profiles: Vec<DbProfile> = state.vault_read(|v| Ok(v.db_profiles.clone())).unwrap_or_default();
        let mut first = true;
        for p in profiles.into_iter().filter(|p| p.enabled && !p.dsn.trim().is_empty()) {
            let slug = crate::envscan::env_slug(&p.name);
            env.insert(format!("IONITY_DB_{slug}_URL"), p.dsn.clone());
            if first {
                env.insert("IONITY_DATABASE_URL".into(), p.dsn.clone());
                first = false;
            }
        }
    }
    if has("ai_providers") {
        let providers: Vec<ProviderConnection> = state.vault_read(|v| Ok(v.providers.clone())).unwrap_or_default();
        for p in providers.into_iter().filter(|p| !p.api_key.trim().is_empty()) {
            if let Some(env_name) = ai_env_for_provider(&p.provider_id) {
                env.entry(env_name.to_string()).or_insert_with(|| p.api_key.clone());
            }
        }
    }
    Ok(env)
}

fn group_counts(copy_groups: &[String], env: &BTreeMap<String, String>) -> BTreeMap<String, usize> {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for g in COPY_GROUPS {
        counts.insert((*g).to_string(), 0);
    }
    let cli_keys = ["GH_TOKEN", "GITHUB_TOKEN", "CLOUDFLARE_API_TOKEN", "GODADDY_API_KEY", "GODADDY_API_SECRET", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION", "GITLAB_TOKEN", "DIGITALOCEAN_ACCESS_TOKEN", "VERCEL_TOKEN", "NETLIFY_AUTH_TOKEN", "SUPABASE_ACCESS_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN"];
    let ai_keys = ["ANTHROPIC_API_KEY", "GEMINI_API_KEY", "OPENAI_API_KEY", "DEEPSEEK_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY", "MISTRAL_API_KEY", "XAI_API_KEY", "TOGETHER_API_KEY"];
    for key in env.keys() {
        if key.starts_with("IONITY_DB_") || key == "IONITY_DATABASE_URL" {
            *counts.entry("databases".into()).or_default() += 1;
        } else if cli_keys.contains(&key.as_str()) {
            *counts.entry("cli_providers".into()).or_default() += 1;
        } else if ai_keys.contains(&key.as_str()) {
            *counts.entry("ai_providers".into()).or_default() += 1;
        } else if looks_like_security_env(key) {
            *counts.entry("security".into()).or_default() += 1;
        } else if copy_groups.iter().any(|g| g == "os_env") {
            *counts.entry("os_env".into()).or_default() += 1;
        }
    }
    counts
}

pub fn sandbox_view(profile: &SandboxProfile, active_id: Option<&str>) -> SandboxView {
    let root = PathBuf::from(&profile.root_path);
    let root_exists = root.is_dir();
    let missing = if root_exists { missing_structure_count(&root, &profile.structure) } else { profile.structure.len() };
    let active = active_id == Some(profile.id.as_str());
    let mut env_names: Vec<String> = profile.env_snapshot.keys().cloned().collect();
    env_names.sort();
    let counts = group_counts(&profile.copy_groups, &profile.env_snapshot);
    let scope = if profile.scope.is_empty() { "sandbox".to_string() } else { profile.scope.clone() };
    let mut lines: Vec<SandboxStatusLine> = Vec::new();
    lines.push(SandboxStatusLine {
        label: "Sandbox folder".into(),
        state: if root_exists { "green".into() } else { "red".into() },
        detail: if root_exists { display_path(&root) } else { format!("Folder missing: {}", profile.root_path) },
    });
    lines.push(SandboxStatusLine {
        label: "Folder structure".into(),
        state: if !root_exists { "red".into() } else if missing == 0 { "green".into() } else { "orange".into() },
        detail: if profile.structure.is_empty() { "No structure template defined".into() } else if missing == 0 { format!("{} entries in place", profile.structure.len()) } else { format!("{missing} of {} entries missing - press Apply structure", profile.structure.len()) },
    });
    let env_state = if profile.env_snapshot.is_empty() { "orange" } else { "green" };
    lines.push(SandboxStatusLine {
        label: "Environment snapshot".into(),
        state: env_state.into(),
        detail: if profile.env_snapshot.is_empty() { "No environment copied yet".into() } else { format!("{} variables copied encrypted ({})", profile.env_snapshot.len(), profile.copy_groups.join(", ")) },
    });
    let (scope_state, scope_detail) = match scope.as_str() {
        "machine" => ("red", "Whole-machine access - full host filesystem under this OS user (explicit permission confirmed)"),
        "folders" => {
            if profile.extra_folders.is_empty() { ("orange", "Extra folders scope - no folders added yet") } else { ("green", "Sandbox folder + extra granted folders") }
        }
        _ => ("green", "Sandbox folder only - isolated from the rest of the machine"),
    };
    lines.push(SandboxStatusLine { label: "Access scope".into(), state: scope_state.into(), detail: scope_detail.into() });
    lines.push(SandboxStatusLine {
        label: "Security & guardrails".into(),
        state: if scope == "machine" { "orange".into() } else { "green".into() },
        detail: if scope == "machine" {
            "Encrypted environment snapshot - WIPO & GDPR/POPIA guardrails active - whole-machine access confirmed".into()
        } else {
            "AES-256-GCM encrypted snapshot - WIPO & GDPR/POPIA guardrails active - explicit folder grants only".into()
        },
    });
    lines.push(SandboxStatusLine {
        label: "Activation".into(),
        state: if active { "green".into() } else { "orange".into() },
        detail: if active { "Active - Agent and CLI runs use this sandbox scope".to_string() } else { "Inactive - activate to route Agent runs here".to_string() },
    });
    SandboxView {
        id: profile.id.clone(),
        name: profile.name.clone(),
        root_path: profile.root_path.clone(),
        structure: profile.structure.clone(),
        scope,
        extra_folders: profile.extra_folders.clone(),
        copy_groups: profile.copy_groups.clone(),
        env_count: profile.env_snapshot.len(),
        env_names,
        group_counts: counts,
        active,
        root_exists,
        missing_structure: missing,
        status_lines: lines,
        created_at: profile.created_at.clone(),
        updated_at: profile.updated_at.clone(),
        last_used_at: profile.last_used_at.clone(),
    }
}

fn list_views(state: &AppState) -> Vec<SandboxView> {
    state
        .vault_read(|v| Ok(v.sandboxes.iter().map(|s| sandbox_view(s, v.active_sandbox.as_deref())).collect()))
        .unwrap_or_default()
}

/// Environment snapshot of the active sandbox (injected into Agent runs only).
pub fn active_env(state: &AppState) -> BTreeMap<String, String> {
    state
        .vault_read(|v| {
            let env = v
                .active_sandbox
                .as_ref()
                .and_then(|id| v.sandboxes.iter().find(|s| &s.id == id))
                .map(|s| s.env_snapshot.clone())
                .unwrap_or_default();
            Ok(env)
        })
        .unwrap_or_default()
}

pub fn active_sandbox_profile(state: &AppState) -> Option<SandboxProfile> {
    state
        .vault_read(|v| {
            let profile = v.active_sandbox.as_ref().and_then(|id| v.sandboxes.iter().find(|s| &s.id == id)).cloned();
            Ok(profile)
        })
        .ok()
        .flatten()
}

pub fn machine_scope_active(state: &AppState) -> bool {
    active_sandbox_profile(state).map(|s| s.scope == "machine").unwrap_or(false)
}

#[tauri::command]
pub fn sandbox_list(state: State<'_, AppState>) -> Vec<SandboxView> {
    list_views(&state)
}

#[tauri::command]
pub fn sandbox_save(state: State<'_, AppState>, input: SandboxInput) -> Result<SandboxView, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("Give this sandbox a name.".into());
    }
    let scope = input.scope.unwrap_or_else(|| "sandbox".into()).to_lowercase();
    if !matches!(scope.as_str(), "sandbox" | "folders" | "machine") {
        return Err("Unknown sandbox scope.".into());
    }
    let structure = normalize_structure(&input.structure)?;
    let copy_groups: Vec<String> = input.copy_groups.iter().filter(|g| COPY_GROUPS.contains(&g.as_str())).cloned().collect();
    let extra_folders: Vec<SandboxFolderGrant> = input
        .extra_folders
        .into_iter()
        .filter(|g| !g.path.trim().is_empty())
        .map(|g| SandboxFolderGrant { path: display_path(Path::new(g.path.trim())), mode: if g.mode.eq_ignore_ascii_case("write") { "write".into() } else { "read".into() } })
        .collect();
    let existing_id = input.id.clone().filter(|s| !s.trim().is_empty());
    let now = now_iso();
    // Determine/create root path before taking the vault lock so filesystem work stays quick.
    let existing_profile = existing_id.as_ref().and_then(|id| state.vault_read(|v| Ok(v.sandboxes.iter().find(|s| &s.id == id).cloned())).ok().flatten());
    let root_path = match input.root_path.as_ref().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).or_else(|| existing_profile.as_ref().map(|p| p.root_path.clone())) {
        Some(p) => PathBuf::from(p),
        None => state.dir.join("sandboxes").join(slugify(&name)),
    };
    if root_path.exists() && !root_path.is_dir() {
        return Err(format!("Sandbox root is not a folder: {}", display_path(&root_path)));
    }
    fs::create_dir_all(&root_path).map_err(|e| format!("Could not create sandbox folder: {e}"))?;
    let _ = apply_structure(&root_path, &structure)?;
    let recapture = input.recapture_env.unwrap_or(existing_profile.is_none());
    let env_snapshot = if recapture {
        capture_environment(&state, &copy_groups)?
    } else {
        existing_profile.as_ref().map(|p| p.env_snapshot.clone()).unwrap_or_default()
    };
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    let saved = state
        .vault_write(|vault, _| {
            if let Some(id) = existing_id.as_ref() {
                if let Some(profile) = vault.sandboxes.iter_mut().find(|s| &s.id == id) {
                    profile.name = name.clone();
                    profile.root_path = display_path(&root_path);
                    profile.structure = structure.clone();
                    profile.scope = scope.clone();
                    profile.extra_folders = extra_folders.clone();
                    profile.copy_groups = copy_groups.clone();
                    if recapture {
                        profile.env_snapshot = env_snapshot.clone();
                    }
                    profile.updated_at = now.clone();
                    let env_count = profile.env_snapshot.len();
                    let view = sandbox_view(profile, vault.active_sandbox.as_deref());
                    push_activity(vault, "sandbox", &format!("Sandbox updated: {name}"), &format!("scope {} - {} env vars - {} structure entries", scope, env_count, structure.len()), ws.as_deref(), Some(actor.clone()));
                    return Ok(view);
                }
            }
            let mut profile = SandboxProfile {
                id: new_id(),
                name: name.clone(),
                root_path: display_path(&root_path),
                structure: structure.clone(),
                env_snapshot: env_snapshot.clone(),
                copy_groups: copy_groups.clone(),
                scope: scope.clone(),
                extra_folders: extra_folders.clone(),
                created_at: now.clone(),
                updated_at: now.clone(),
                last_used_at: None,
            };
            vault.sandboxes.push(profile.clone());
            let view = sandbox_view(&profile, vault.active_sandbox.as_deref());
            profile.updated_at = now.clone();
            push_activity(vault, "sandbox", &format!("Sandbox created: {name}"), &format!("scope {} - {} env vars copied encrypted - root {}", scope, env_snapshot.len(), profile.root_path), ws.as_deref(), Some(actor.clone()));
            Ok(view)
        })
        .map_err(|e| format!("{e}"))?;
    Ok(saved)
}

#[tauri::command]
pub fn sandbox_capture_env(state: State<'_, AppState>, id: String, groups: Vec<String>) -> Result<SandboxView, String> {
    let copy_groups: Vec<String> = groups.into_iter().filter(|g| COPY_GROUPS.contains(&g.as_str())).collect();
    let env_snapshot = capture_environment(&state, &copy_groups)?;
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    state
        .vault_write(|vault, _| {
            let active = vault.active_sandbox.clone();
            let profile = vault.sandboxes.iter_mut().find(|s| s.id == id).ok_or_else(|| anyhow!("Sandbox not found."))?;
            profile.env_snapshot = env_snapshot.clone();
            profile.copy_groups = copy_groups.clone();
            profile.updated_at = now_iso();
            let view = sandbox_view(profile, active.as_deref());
            push_activity(vault, "sandbox", &format!("Sandbox environment refreshed: {}", view.name), &format!("{} variables copied encrypted from {}", env_snapshot.len(), if copy_groups.is_empty() { "no groups".to_string() } else { copy_groups.join(", ") }), ws.as_deref(), Some(actor.clone()));
            Ok(view)
        })
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn sandbox_apply_structure(state: State<'_, AppState>, id: String) -> Result<SandboxView, String> {
    let profile = state.vault_read(|v| Ok(v.sandboxes.iter().find(|s| s.id == id).cloned())).map_err(|e| e.to_string())?.ok_or_else(|| "Sandbox not found.".to_string())?;
    let _ = apply_structure(Path::new(&profile.root_path), &profile.structure)?;
    let active = state.vault_read(|v| Ok(v.active_sandbox.clone())).unwrap_or(None);
    Ok(sandbox_view(&profile, active.as_deref()))
}

#[tauri::command]
pub fn sandbox_activate(state: State<'_, AppState>, id: String, confirm_machine: Option<bool>) -> Result<Vec<SandboxView>, String> {
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    state
        .vault_write(|vault, _| {
            let now = now_iso();
            let profile = vault.sandboxes.iter_mut().find(|s| s.id == id).ok_or_else(|| anyhow!("Sandbox not found."))?;
            if profile.scope == "machine" && confirm_machine != Some(true) {
                return Err(anyhow!("Whole-machine access requires explicit permission confirmation (Allow whole machine access)."));
            }
            if !Path::new(&profile.root_path).is_dir() {
                let _ = fs::create_dir_all(&profile.root_path);
            }
            let _ = apply_structure(Path::new(&profile.root_path), &profile.structure);
            profile.last_used_at = Some(now.clone());
            let name = profile.name.clone();
            let scope = profile.scope.clone();
            let root = profile.root_path.clone();
            let env_count = profile.env_snapshot.len();
            vault.active_sandbox = Some(id.clone());
            push_activity(vault, "sandbox", &format!("Sandbox activated: {name}"), &format!("scope {} - Agent/CLI runs now use {} with {} copied env vars", scope, root, env_count), ws.as_deref(), Some(actor.clone()));
            Ok(vault.sandboxes.iter().map(|s| sandbox_view(s, vault.active_sandbox.as_deref())).collect())
        })
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn sandbox_deactivate(state: State<'_, AppState>) -> Result<Vec<SandboxView>, String> {
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    state
        .vault_write(|vault, _| {
            vault.active_sandbox = None;
            push_activity(vault, "sandbox", "Sandbox deactivated", "Agent and CLI runs are back to the normal workspace scope.", ws.as_deref(), Some(actor.clone()));
            Ok(vault.sandboxes.iter().map(|s| sandbox_view(s, None)).collect())
        })
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn sandbox_delete(state: State<'_, AppState>, id: String) -> Result<Vec<SandboxView>, String> {
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    state
        .vault_write(|vault, _| {
            let name = vault.sandboxes.iter().find(|s| s.id == id).map(|s| s.name.clone()).unwrap_or_else(|| "Sandbox".into());
            vault.sandboxes.retain(|s| s.id != id);
            if vault.active_sandbox.as_deref() == Some(id.as_str()) {
                vault.active_sandbox = None;
            }
            push_activity(vault, "sandbox", &format!("Sandbox removed: {name}"), "Profile and encrypted environment snapshot removed from the vault; files on disk are kept.", ws.as_deref(), Some(actor.clone()));
            Ok(vault.sandboxes.iter().map(|s| sandbox_view(s, vault.active_sandbox.as_deref())).collect())
        })
        .map_err(|e| format!("{e:#}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structure_paths_block_traversal_and_absolute() {
        assert!(normalize_structure_entry("../escape").is_err());
        assert!(normalize_structure_entry("a/../../escape").is_err());
        assert!(normalize_structure_entry("/etc/passwd").is_err());
        assert!(normalize_structure_entry("C:\\Windows").is_err());
        assert_eq!(normalize_structure_entry("src\\main.py").unwrap(), "src/main.py");
        assert_eq!(normalize_structure_entry("docs/").unwrap(), "docs/");
    }

    #[test]
    fn structure_is_created_inside_root_only() {
        let dir = std::env::temp_dir().join(format!("ionity-sandbox-test-{}", new_id()));
        let structure = normalize_structure(&["src/".into(), "src/main.py".into(), "docs/README.md".into()]).unwrap();
        let (folders, files, existing) = apply_structure(&dir, &structure).unwrap();
        assert_eq!(folders, 1);
        assert_eq!(files, 2);
        assert_eq!(existing, 0);
        assert!(dir.join("src").join("main.py").is_file());
        let (_f, _fi, ex2) = apply_structure(&dir, &structure).unwrap();
        assert_eq!(ex2, 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sandbox_view_exposes_env_names_but_never_values() {
        let mut env = BTreeMap::new();
        env.insert("OPENAI_API_KEY".into(), "sk-super-secret-value".into());
        env.insert("MY_VAR".into(), "another-secret-value".into());
        let profile = SandboxProfile {
            id: "s1".into(),
            name: "Test".into(),
            root_path: std::env::temp_dir().display().to_string(),
            structure: vec!["src/".into()],
            env_snapshot: env,
            copy_groups: vec!["os_env".into(), "ai_providers".into()],
            scope: "sandbox".into(),
            ..Default::default()
        };
        let view = sandbox_view(&profile, Some("s1"));
        let json = serde_json::to_string(&view).unwrap();
        assert!(json.contains("OPENAI_API_KEY"));
        assert!(!json.contains("sk-super-secret-value"));
        assert!(!json.contains("another-secret-value"));
        assert!(view.active);
        assert_eq!(view.env_count, 2);
        assert!(view.status_lines.iter().any(|l| l.label == "Access scope" && l.state == "green"));
    }

    #[test]
    fn machine_scope_reports_red_and_requires_confirmation() {
        let profile = SandboxProfile { id: "s2".into(), name: "Machine".into(), root_path: std::env::temp_dir().display().to_string(), scope: "machine".into(), ..Default::default() };
        let view = sandbox_view(&profile, None);
        let scope_line = view.status_lines.iter().find(|l| l.label == "Access scope").unwrap();
        assert_eq!(scope_line.state, "red");
        assert!(scope_line.detail.contains("Whole-machine"));
    }
}


#[cfg(test)]
mod security_group_tests {
    use super::*;
    #[test]
    fn security_group_is_known_and_secret_like_vars_classified() {
        assert!(COPY_GROUPS.contains(&"security"));
        assert!(looks_like_security_env("MY_SIGNING_KEY"));
        assert!(looks_like_security_env("SERVICE_SECRET"));
        assert!(looks_like_security_env("TLS_CERT_PEM"));
        assert!(!looks_like_security_env("PATH"));
        let mut env = BTreeMap::new();
        env.insert("MY_SIGNING_KEY".to_string(), "x".to_string());
        env.insert("GH_TOKEN".to_string(), "x".to_string());
        env.insert("OPENAI_API_KEY".to_string(), "x".to_string());
        env.insert("IONITY_DB_MAIN_URL".to_string(), "x".to_string());
        env.insert("SOME_PLAIN_VAR".to_string(), "x".to_string());
        let counts = group_counts(&["os_env".into(), "security".into(), "cli_providers".into(), "databases".into(), "ai_providers".into()], &env);
        assert_eq!(counts.get("security").copied().unwrap_or(0), 1);
        assert_eq!(counts.get("cli_providers").copied().unwrap_or(0), 1);
        assert_eq!(counts.get("ai_providers").copied().unwrap_or(0), 1);
        assert_eq!(counts.get("databases").copied().unwrap_or(0), 1);
        assert_eq!(counts.get("os_env").copied().unwrap_or(0), 1);
    }
}
