use crate::models::{McpInstance, PathGrant, Settings, ToolActivity, VaultData};
use crate::providers::ResolvedModel;
use crate::state::AppState;
use crate::util::{display_path, strip_ansi, truncate_chars, write_atomic};
use anyhow::{anyhow, Context, Result};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader, Read};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// A dedicated, password-protected OpenCode server kept warm for the lifetime of the app (killed on
/// lock/exit). Starting OpenCode once removes ~5-7 s of engine boot from repeated Chat turns.
pub struct EngineServer {
    pub child: Child,
    pub port: u16,
    pub password: String,
    pub config_hash: String,
}

pub fn stop_engine_server(state: &AppState) {
    if let Ok(mut guard) = state.engine_server.lock() {
        if let Some(mut server) = guard.take() {
            let _ = server.child.kill();
            let _ = server.child.wait();
        }
    }
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct EngineInfo {
    pub available: bool,
    pub path: String,
    pub version: String,
    pub source: String,
    pub bundled_path: String,
    pub synced_config_path: String,
    pub note: String,
}

fn find_in_path(file_name: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&paths) {
        let candidate = dir.join(file_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Bundled engine file name differs per platform (`opencode.exe` on Windows, `opencode` on Linux/macOS).
pub fn engine_file_name() -> &'static str {
    if cfg!(windows) {
        "opencode.exe"
    } else {
        "opencode"
    }
}

#[cfg(unix)]
fn ensure_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = std::fs::metadata(path) {
        let mut perms = meta.permissions();
        if perms.mode() & 0o111 != 0o111 {
            perms.set_mode(perms.mode() | 0o755);
            let _ = std::fs::set_permissions(path, perms);
        }
    }
}

#[cfg(not(unix))]
fn ensure_executable(_path: &Path) {}

/// Locate the OpenCode engine: explicit user path, bundled resource, then PATH.
pub fn resolve_exe(state: &AppState) -> Option<(PathBuf, &'static str)> {
    let settings = state.load_settings();
    if let Some(custom) = settings.opencode_path.as_ref().filter(|p| !p.trim().is_empty()) {
        let path = PathBuf::from(custom);
        if path.is_file() {
            ensure_executable(&path);
            return Some((path, "configured"));
        }
    }
    let bundled = state.resources_dir.join("opencode").join(engine_file_name());
    if bundled.is_file() {
        ensure_executable(&bundled);
        return Some((bundled, "bundled"));
    }
    for name in ["opencode.exe", "opencode.cmd", "opencode"] {
        if let Some(found) = find_in_path(name) {
            ensure_executable(&found);
            return Some((found, "PATH"));
        }
    }
    None
}

pub fn bundled_exe(state: &AppState) -> String {
    display_path(&state.resources_dir.join("opencode").join(engine_file_name()))
}

pub fn synced_config_path(state: &AppState) -> String {
    display_path(&state.dir.join("opencode").join("fusion-config.json"))
}

fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
    }
}

/// Run a process with piped stdout/stderr, a hard timeout, and a hidden console window.
pub(crate) fn run_capture(
    program: &Path,
    args: &[String],
    cwd: &Path,
    envs: &BTreeMap<String, String>,
    timeout: Duration,
) -> Result<(i32, String, String)> {
    let mut command = Command::new(program);
    command.args(args);
    command.current_dir(cwd);
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in envs {
        command.env(k, v);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
        if program.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat")).unwrap_or(false) {
            // .cmd shims are executed through cmd.exe automatically by std, nothing else needed.
        }
    }
    let mut child = command.spawn().with_context(|| format!("Could not start {}", program.display()))?;
    let pid = child.id();
    let stdout = child.stdout.take().ok_or_else(|| anyhow!("stdout unavailable"))?;
    let stderr = child.stderr.take().ok_or_else(|| anyhow!("stderr unavailable"))?;
    // Read pipes into shared buffers incrementally. We never join the reader threads after the
    // direct child exits: a grandchild (for example an OpenCode tool process) can inherit the pipe
    // handle and keep it open, which would otherwise make `read_to_end().join()` hang forever even
    // though the agent already finished.
    let out_buf = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
    let err_buf = std::sync::Arc::new(std::sync::Mutex::new(Vec::<u8>::new()));
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let spawn_reader = |mut reader: Box<dyn Read + Send>, buf: std::sync::Arc<std::sync::Mutex<Vec<u8>>>| {
        let tx = done_tx.clone();
        thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            loop {
                match reader.read(&mut chunk) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if let Ok(mut guard) = buf.lock() {
                            guard.extend_from_slice(&chunk[..n]);
                        }
                    }
                }
            }
            let _ = tx.send(());
        });
    };
    spawn_reader(Box::new(stdout), out_buf.clone());
    spawn_reader(Box::new(stderr), err_buf.clone());
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                if Instant::now() >= deadline {
                    kill_tree(pid);
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                thread::sleep(Duration::from_millis(80));
            }
            Err(_) => break None,
        }
    };
    // Give the readers a short moment to drain the final bytes, then return what we captured even
    // if a grandchild is still holding the write end of a pipe open.
    let drain_until = Instant::now() + Duration::from_millis(600);
    let mut readers_done = 0;
    while readers_done < 2 {
        let remaining = drain_until.saturating_duration_since(Instant::now());
        if remaining.is_zero() || done_rx.recv_timeout(remaining).is_err() {
            break;
        }
        readers_done += 1;
    }
    let stdout_text = String::from_utf8_lossy(&out_buf.lock().map(|g| g.clone()).unwrap_or_default()).to_string();
    let stderr_text = String::from_utf8_lossy(&err_buf.lock().map(|g| g.clone()).unwrap_or_default()).to_string();
    match status {
        Some(status) => Ok((status.code().unwrap_or(-1), stdout_text, stderr_text)),
        None => Err(anyhow!("Process timed out after {}s. Output so far: {}", timeout.as_secs(), truncate_chars(&strip_ansi(&stderr_text), 500))),
    }
}

pub fn engine_info(state: &AppState) -> EngineInfo {
    let bundled = bundled_exe(state);
    let synced = synced_config_path(state);
    match resolve_exe(state) {
        Some((path, source)) => {
            let args = vec!["--version".to_string()];
            match run_capture(&path, &args, &state.dir, &BTreeMap::new(), Duration::from_secs(12)) {
                Ok((code, out, err)) => {
                    let version = if code == 0 { strip_ansi(out.trim()).to_string() } else { format!("exit {code}: {}", truncate_chars(err.trim(), 120)) };
                    EngineInfo {
                        available: code == 0,
                        path: display_path(&path),
                        version,
                        source: source.into(),
                        bundled_path: bundled,
                        synced_config_path: synced,
                        note: "OpenCode agent mode runs in the active workspace with Fusion skills and enabled MCP connectors injected.".into(),
                    }
                }
                Err(err) => EngineInfo {
                    available: false,
                    path: display_path(&path),
                    version: String::new(),
                    source: source.into(),
                    bundled_path: bundled,
                    synced_config_path: synced,
                    note: format!("Engine found but did not answer: {err:#}"),
                },
            }
        }
        None => EngineInfo {
            available: false,
            path: String::new(),
            version: String::new(),
            source: "missing".into(),
            bundled_path: bundled,
            synced_config_path: synced,
            note: "No OpenCode engine found. The bundled engine should be in the opencode resource folder; set a custom path in Settings → Agent.".into(),
        },
    }
}

/// List connected OpenCode accounts (id, display name) using the bundled engine's integration registry.
/// Only ids and labels are read; credentials never leave OpenCode's own store.
pub fn list_accounts(state: &AppState) -> Vec<(String, String)> {
    let Some((exe, _)) = resolve_exe(state) else { return Vec::new() };
    let args: Vec<String> = ["auth", "list", "--format", "json"].iter().map(|s| s.to_string()).collect();
    let Ok((code, out, _err)) = run_capture(&exe, &args, &state.dir, &BTreeMap::new(), Duration::from_secs(20)) else { return Vec::new() };
    if code != 0 {
        return Vec::new();
    }
    let cleaned = strip_ansi(&out);
    let Ok(value) = serde_json::from_str::<Value>(cleaned.trim()) else { return Vec::new() };
    let items = value.as_array().cloned().or_else(|| value.get("integrations").and_then(|v| v.as_array()).cloned()).unwrap_or_default();
    items
        .iter()
        .filter_map(|item| {
            let id = item.get("id").and_then(|v| v.as_str())?.to_string();
            let name = item.get("name").and_then(|v| v.as_str()).unwrap_or(&id).to_string();
            // Env-backed providers (for example Cloudflare AI Gateway with CLOUDFLARE_API_TOKEN)
            // are listed by the engine even when the env var is not set. Only surface accounts
            // that actually have a usable credential or a set environment connection.
            if let Some(conns) = item.get("connections").and_then(|v| v.as_array()) {
                if !conns.is_empty() {
                    let active = conns.iter().any(|conn| {
                        let kind = conn.get("type").and_then(|v| v.as_str()).unwrap_or("");
                        // Environment-driven providers (Cloudflare AI Gateway/Workers AI with
                        // CLOUDFLARE_API_TOKEN, etc.) are not signed-in OpenCode accounts; they are
                        // handled explicitly by Environment / CLI Providers instead of Quick Scan.
                        kind != "env"
                    });
                    if !active {
                        return None;
                    }
                }
            }
            Some((id, name))
        })
        .collect()
}

/// List all provider/model identifiers available to the bundled OpenCode engine (including connected accounts).
pub fn list_models(state: &AppState) -> Vec<String> {
    let Some((exe, _)) = resolve_exe(state) else { return Vec::new() };
    let args = vec!["models".to_string()];
    let Ok((code, out, _err)) = run_capture(&exe, &args, &state.dir, &BTreeMap::new(), Duration::from_secs(30)) else { return Vec::new() };
    if code != 0 {
        return Vec::new();
    }
    let mut models: Vec<String> = strip_ansi(&out)
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty() && l.contains('/') && !l.contains(' '))
        .collect();
    models.sort();
    models.dedup();
    models
}

/// Answer a prompt through a model connected to OpenCode (for example `deepseek/deepseek-flash`).
/// Runs in the app data folder, not the workspace, with a plain-answer instruction so it behaves like a chat completion.
pub fn run_model_prompt(state: &AppState, model: &str, prompt: &str) -> Result<String> {
    if state.load_settings().no_network_mode {
        return Err(anyhow!("No-network mode is ON. OpenCode account models are cloud routes and are blocked; use a local runtime or turn off no-network mode in Settings -> Vault & privacy."));
    }
    let (exe, _) = resolve_exe(state).ok_or_else(|| anyhow!("OpenCode engine not found."))?;
    // Plain answers only need the skills path; MCP tools are for workspace agent runs.
    let config = json!({ "skills": [display_path(&state.skills_dir())] });
    let args: Vec<String> = vec![
        "run".into(),
        "--standalone".into(),
        "--model".into(),
        model.to_string(),
        "--format".into(),
        "default".into(),
        "--".into(),
        prompt.to_string(),
    ];
    let mut envs: BTreeMap<String, String> = BTreeMap::new();
    envs.insert("OPENCODE_CONFIG_CONTENT".into(), config.to_string());
    envs.insert("OPENCODE_CLIENT".into(), "ionity-fusion".into());
    // Keep plain answers away from the vault/app-data and the user's workspace: run in an empty sandbox folder.
    let sandbox = state.dir.join("runtime").join("model-sandbox");
    let _ = std::fs::create_dir_all(&sandbox);
    let (code, stdout, stderr) = run_capture(&exe, &args, &sandbox, &envs, Duration::from_secs(150))?;
    let stdout = strip_ansi(&stdout);
    let stderr = strip_ansi(&stderr);
    if code != 0 {
        let detail = if !stderr.trim().is_empty() { stderr.trim() } else { stdout.trim() };
        return Err(anyhow!("OpenCode model `{model}` failed (exit {code}). {}", truncate_chars(detail, 700)));
    }
    let text = stdout.trim().to_string();
    if text.is_empty() {
        return Err(anyhow!("OpenCode model `{model}` returned no text. {}", truncate_chars(stderr.trim(), 400)));
    }
    Ok(text)
}

fn mcp_to_opencode(instances: &[McpInstance]) -> Map<String, Value> {
    let mut servers = Map::new();
    // Only attach connectors that are enabled AND currently online. Spawning every configured npx
    // connector on every chat turn made turns much slower (and could silently start servers the
    // user had not connected).
    for inst in instances.iter().filter(|i| i.enabled && i.status == "online") {
        let mut command = inst.command.clone();
        if let Some(first) = command.first_mut() {
            if first.eq_ignore_ascii_case("npx.cmd") {
                *first = "npx".into();
            }
        }
        let env: Map<String, Value> = inst.env.iter().map(|(k, v)| (k.clone(), Value::String(v.clone()))).collect();
        servers.insert(
            inst.name.clone(),
            json!({
                "type": "local",
                "command": command,
                "environment": env,
                "disabled": false
            }),
        );
    }
    servers
}

/// OpenCode v2 config injected through OPENCODE_CONFIG_CONTENT for each agent run.
pub fn build_config(state: &AppState, vault: &VaultData) -> Value {
    let mut config = Map::new();
    let mut servers = mcp_to_opencode(&vault.mcp_instances);
    if !servers.is_empty() {
        // Keep connector package caches and mcp-remote OAuth sessions in Fusion's download folder,
        // exactly as the Connectors page does when it tests a connector.
        let cache_env = state.connector_cache_env();
        for server in servers.values_mut() {
            if let Some(env) = server.get_mut("environment").and_then(|v| v.as_object_mut()) {
                for (key, value) in &cache_env {
                    env.entry(key.clone()).or_insert_with(|| json!(value));
                }
            }
        }
        config.insert("mcp".into(), json!({ "servers": servers }));
    }
    let skills_dir = display_path(&state.skills_dir());
    config.insert("skills".into(), json!([skills_dir]));
    Value::Object(config)
}

/// Write the generated OpenCode config to the app data folder for inspection and external CLI use.
pub fn sync_config(state: &AppState) -> Result<String> {
    let config = state.vault_read(|vault| Ok(build_config(state, vault))).map_err(|e| anyhow!(e))?;
    let path = PathBuf::from(synced_config_path(state));
    write_atomic(&path, serde_json::to_vec_pretty(&config)?.as_slice())?;
    Ok(display_path(&path))
}

fn default_openai_url(url: &str) -> bool {
    let lower = url.to_lowercase();
    lower.starts_with("https://api.openai.com")
}

/// Run the OpenCode agent non-interactively in the workspace and return its final text output.
pub fn run_agent(state: &AppState, prompt: &str, workspace: Option<&Path>, model_override: Option<&str>, auto_approve: bool) -> Result<String> {
    let (exe, _source) = resolve_exe(state).ok_or_else(|| anyhow!("OpenCode engine not found. Reinstall Ionity Fusion or set the engine path in Settings → Agent."))?;
    let settings = state.load_settings();
    if settings.no_network_mode {
        return Err(anyhow!("No-network mode is ON. Unattended model agent runs are blocked; turn off no-network mode in Settings -> Vault & privacy to use them."));
    }
    let (config, api_key) = state
        .vault_read(|vault| Ok((build_config(state, vault), vault.secrets.llm_api_key.clone())))
        .map_err(|e| anyhow!(e))?;
    let mut args: Vec<String> = vec!["run".into(), "--standalone".into()];
    if auto_approve {
        args.push("--auto".into());
    }
    let model = model_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| Some(settings.agent_model.trim().to_string()).filter(|s| !s.is_empty()));
    if let Some(model) = &model {
        args.push("--model".into());
        args.push(model.clone());
    }
    args.push("--format".into());
    args.push("default".into());
    args.push("--".into());
    args.push(prompt.to_string());

    let mut envs: BTreeMap<String, String> = crate::cliproviders::env_for_runs(state);
    for (k, v) in crate::sandbox::active_env(state) {
        envs.insert(k, v);
    }
    envs.insert("OPENCODE_CONFIG_CONTENT".into(), config.to_string());
    envs.insert("OPENCODE_CLIENT".into(), "ionity-fusion".into());
    if settings.agent_read_downloads {
        envs.insert("IONITY_DOWNLOAD_DIR".into(), display_path(&state.download_dir()));
        envs.insert("IONITY_CACHE_DIR".into(), display_path(&state.download_dir().join("npm-cache")));
    }
    if let Ok(grants) = state.vault_read(|v| Ok(v.path_grants.clone())) {
        if !grants.is_empty() {
            if let Ok(json) = serde_json::to_string(&grants) {
                envs.insert("IONITY_PATH_GRANTS".into(), json);
            }
        }
    }
    if settings.provider.style.eq_ignore_ascii_case("openai") {
        if !api_key.trim().is_empty() {
            envs.insert("OPENAI_API_KEY".into(), api_key.trim().to_string());
        }
        if !settings.provider.base_url.trim().is_empty() && !default_openai_url(&settings.provider.base_url) {
            envs.insert("OPENAI_BASE_URL".into(), settings.provider.base_url.trim().trim_end_matches('/').to_string());
        }
    }
    let cwd = workspace.filter(|p| p.is_dir()).map(|p| p.to_path_buf()).unwrap_or_else(|| state.dir.clone());
    let (code, stdout, stderr) = run_capture(&exe, &args, &cwd, &envs, Duration::from_secs(300))?;
    let stdout = strip_ansi(&stdout);
    let stderr = strip_ansi(&stderr);
    if code != 0 {
        let detail = if !stderr.trim().is_empty() { stderr.trim() } else { stdout.trim() };
        return Err(anyhow!(
            "OpenCode agent exited with code {code}. {}\n\nTip: set a model in Settings → Agent (for example openai/gpt-4o-mini) and make sure the matching provider key is configured.",
            truncate_chars(detail, 900)
        ));
    }
    let text = stdout.trim().to_string();
    if text.is_empty() {
        return Err(anyhow!("OpenCode agent finished without returning text. {}", truncate_chars(stderr.trim(), 600)));
    }
    Ok(text)
}

// ---------------------------------------------------------------------------
// Unified Chat on the OpenCode engine (all modes)
// ---------------------------------------------------------------------------

pub struct ChatRunOutput {
    pub text: String,
    pub tools: Vec<ToolActivity>,
}

fn model_capabilities(vision: bool) -> Value {
    json!({
        "tools": true,
        "input": if vision { json!(["text", "image"]) } else { json!(["text"]) },
        "output": ["text"]
    })
}

fn provider_model_entry(model: &str, vision: bool) -> Value {
    json!({ "name": model, "capabilities": model_capabilities(vision) })
}

/// Bridge a Fusion role (provider connection or legacy settings) onto an OpenCode model reference.
/// OpenCode-connected accounts are used natively. Every other provider is supplied to the bundled
/// engine as a provider definition in `OPENCODE_CONFIG_CONTENT`, so the whole chat still executes
/// inside the OpenCode engine and gains workspace tools, MCP connectors and CLI access.
fn bridge_model(resolved: &ResolvedModel) -> (String, Option<(String, Value)>) {
    let model = resolved.model.trim();
    if resolved.via_opencode || resolved.style.eq_ignore_ascii_case("opencode") {
        return (resolved.full_model.trim().to_string(), None);
    }
    if model.is_empty() {
        return (String::new(), None);
    }
    let label = if resolved.label.trim().is_empty() { "AI".to_string() } else { resolved.label.trim().to_string() };
    if resolved.style.eq_ignore_ascii_case("anthropic") || resolved.provider_id.eq_ignore_ascii_case("anthropic") {
        let pid = "fusion-anthropic".to_string();
        let mut settings = Map::new();
        settings.insert("apiKey".into(), json!(resolved.api_key));
        if !resolved.base_url.trim().is_empty() {
            settings.insert("baseURL".into(), json!(resolved.base_url.trim().trim_end_matches('/')));
        }
        let entry = json!({
            "name": format!("Fusion · {label}"),
            "package": "@opencode/ai/providers/anthropic",
            "settings": Value::Object(settings),
            "models": { model: provider_model_entry(model, true) }
        });
        return (format!("{pid}/{model}"), Some((pid, entry)));
    }
    if resolved.style.eq_ignore_ascii_case("gemini") || resolved.provider_id.eq_ignore_ascii_case("google") {
        let pid = "fusion-google".to_string();
        let mut settings = Map::new();
        settings.insert("apiKey".into(), json!(resolved.api_key));
        if !resolved.base_url.trim().is_empty() {
            settings.insert("baseURL".into(), json!(resolved.base_url.trim().trim_end_matches('/')));
        }
        let entry = json!({
            "name": format!("Fusion · {label}"),
            "package": "@opencode/ai/providers/google",
            "settings": Value::Object(settings),
            "models": { model: provider_model_entry(model, true) }
        });
        return (format!("{pid}/{model}"), Some((pid, entry)));
    }
    // OpenAI-compatible endpoints, local runtimes (Ollama / LM Studio) and everything else.
    let is_ollama = resolved.style.eq_ignore_ascii_case("ollama") || resolved.provider_id.eq_ignore_ascii_case("ollama");
    let model_id = if is_ollama { model.strip_prefix("ollama/").unwrap_or(model) } else { model };
    let raw_base = resolved.base_url.trim().trim_end_matches('/');
    let base_url = if is_ollama {
        if raw_base.is_empty() {
            "http://127.0.0.1:11434/v1".to_string()
        } else if raw_base.ends_with("/v1") {
            raw_base.to_string()
        } else {
            format!("{raw_base}/v1")
        }
    } else if raw_base.is_empty() {
        if resolved.provider_id.eq_ignore_ascii_case("openai") || resolved.provider_id.eq_ignore_ascii_case("legacy") {
            "https://api.openai.com/v1".to_string()
        } else {
            String::new()
        }
    } else {
        raw_base.to_string()
    };
    let api_key = if is_ollama && resolved.api_key.trim().is_empty() { "ollama".to_string() } else { resolved.api_key.clone() };
    let pid = "fusion".to_string();
    let entry = json!({
        "name": format!("Fusion · {label}"),
        "package": "@opencode/ai/providers/openai-compatible",
        "settings": { "baseURL": base_url, "apiKey": api_key },
        "models": { model_id: provider_model_entry(model_id, false) }
    });
    (format!("{pid}/{model_id}"), Some((pid, entry)))
}

/// Build the per-turn OpenCode config: Fusion skills + enabled MCP connectors, the read-only
/// `fusion-answer` agent for Answer mode, and the bridged provider/model when needed.
/// Returns the config JSON and the OpenCode model reference (None = let OpenCode pick its default).
pub fn build_turn_config(state: &AppState, vault: &VaultData, resolved: Option<&ResolvedModel>, mode: &str) -> (Value, Option<String>) {
    let mut config = build_config(state, vault);
    if let Value::Object(map) = &mut config {
        if mode == "answer" {
            map.insert(
                "agents".into(),
                json!({
                    "fusion-answer": {
                        "mode": "primary",
                        "description": "Ionity Fusion Main AI — grounded answers with read-only workspace tools",
                        "permissions": [
                            { "action": "*", "resource": "*", "effect": "deny" },
                            { "action": "read", "resource": "*", "effect": "allow" },
                            { "action": "glob", "resource": "*", "effect": "allow" },
                            { "action": "grep", "resource": "*", "effect": "allow" },
                            { "action": "list", "resource": "*", "effect": "allow" },
                            { "action": "webfetch", "resource": "*", "effect": "allow" }
                        ]
                    }
                }),
            );
        }
        if let Some(resolved) = resolved {
            let (model_ref, provider) = bridge_model(resolved);
            if let Some((pid, entry)) = provider {
                let mut providers = Map::new();
                providers.insert(pid, entry);
                map.insert("providers".into(), Value::Object(providers));
            }
            return (config, if model_ref.is_empty() { None } else { Some(model_ref) });
        }
    }
    (config, None)
}

fn tool_kind(tool: &str) -> &'static str {
    let lower = tool.to_ascii_lowercase();
    if lower == "read" || lower.starts_with("read_") { return "read"; }
    if matches!(lower.as_str(), "write" | "edit" | "patch" | "apply_patch" | "multiedit" | "notebook_edit") || lower.ends_with("_edit") { return "edit"; }
    if matches!(lower.as_str(), "bash" | "shell" | "terminal" | "execute") { return "command"; }
    if matches!(lower.as_str(), "glob" | "grep" | "list" | "search" | "find" | "ls") { return "search"; }
    if lower.contains("web") || lower.contains("fetch") || lower.contains("browse") { return "web"; }
    if lower.starts_with("mcp") || lower.contains("__") || lower.contains("connector") { return "mcp"; }
    "other"
}

fn canonical_root(path: &Path) -> Option<PathBuf> {
    std::fs::canonicalize(path).ok()
}

fn relative_if_inside(root: &Path, path: &Path) -> Option<String> {
    path.strip_prefix(root).ok().map(|p| p.to_string_lossy().replace('\\', "/"))
}

fn extract_paths_from_patch(text: &str) -> Vec<String> {
    let mut paths = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("*** Update File:").or_else(|| trimmed.strip_prefix("*** Add File:")).or_else(|| trimmed.strip_prefix("*** Delete File:")) {
            let p = rest.trim();
            if !p.is_empty() { paths.push(p.to_string()); }
        }
    }
    if !paths.is_empty() { return paths; }
    // Code Mode execute() wrappers can embed tool calls such as tools.read({ path: "src/app.ts" }).
    if let Ok(re) = regex::Regex::new(r#"(?:path|filePath|file_path)\s*:\s*["'`]([^"'`]+)["'`]"#) {
        for cap in re.captures_iter(text) {
            paths.push(cap[1].to_string());
        }
    }
    paths
}

fn candidate_paths_from_input(tool: &str, input: &Value) -> Vec<String> {
    let mut paths: Vec<String> = Vec::new();
    if let Value::Object(obj) = input {
        for key in ["path", "filePath", "file_path", "file", "filename", "target", "directory", "dir"] {
            if let Some(v) = obj.get(key).and_then(|v| v.as_str()) {
                let v = v.trim();
                if !v.is_empty() && v.len() < 600 && !v.contains('\n') {
                    paths.push(v.to_string());
                }
            }
        }
        for key in ["files", "paths", "edits"] {
            if let Some(arr) = obj.get(key).and_then(|v| v.as_array()) {
                for item in arr.iter().take(12) {
                    let candidate = item.as_str().or_else(|| item.get("path").and_then(|v| v.as_str())).or_else(|| item.get("filePath").and_then(|v| v.as_str()));
                    if let Some(p) = candidate {
                        let p = p.trim();
                        if !p.is_empty() && p.len() < 600 { paths.push(p.to_string()); }
                    }
                }
            }
        }
        if let Some(text) = obj.get("patchText").or_else(|| obj.get("patch")).or_else(|| obj.get("code")).and_then(|v| v.as_str()) {
            paths.extend(extract_paths_from_patch(text).into_iter().take(12));
        }
    }
    if tool.eq_ignore_ascii_case("apply_patch") {
        if let Some(text) = input.as_str() {
            paths.extend(extract_paths_from_patch(text).into_iter().take(12));
        }
    }
    paths
}

/// Resolve a tool's path candidates against the workspace and allowed roots (grants + downloads).
fn resolve_tool_path(raw: &str, workspace: Option<&Path>, allowed_roots: &[PathBuf], ws_root: Option<&Path>) -> (Option<String>, Option<String>, Option<String>) {
    let raw = raw.trim().trim_matches('"').trim_matches('\'');
    if raw.is_empty() { return (None, None, None); }
    let input_path = PathBuf::from(raw);
    let joined = if input_path.is_absolute() { input_path.clone() } else if let Some(ws) = workspace { ws.join(&input_path) } else { return (None, None, None) };
    let canonical = match std::fs::canonicalize(&joined) {
        Ok(p) => p,
        Err(_) => {
            // The file may have been proposed but not exist yet; still show a display path if it is inside the workspace.
            if let Some(ws_root) = ws_root {
                if !input_path.is_absolute() {
                    let candidate = ws_root.join(&input_path);
                    let rel = relative_if_inside(ws_root, &candidate);
                    return (rel, Some(display_path(&candidate)), None);
                }
            }
            return (None, None, None);
        }
    };
    let within = allowed_roots.iter().any(|root| canonical.starts_with(root));
    if !within {
        return (None, None, None);
    }
    if canonical.is_file() {
        let rel = ws_root.and_then(|root| relative_if_inside(root, &canonical));
        return (rel, Some(display_path(&canonical)), None);
    }
    if canonical.is_dir() {
        return (None, None, Some(display_path(&canonical)));
    }
    (None, None, None)
}

fn tool_activity_from_part(part: &Value, workspace: Option<&Path>, allowed_roots: &[PathBuf], ws_root: Option<&Path>) -> ToolActivity {
    let tool = part.get("tool").and_then(|v| v.as_str()).unwrap_or("tool").to_string();
    let state = part.get("state").cloned().unwrap_or(Value::Null);
    let status = state.get("status").and_then(|v| v.as_str()).unwrap_or("completed").to_string();
    let input = state.get("input").cloned().unwrap_or(Value::Null);
    let output = state.get("output").and_then(|v| v.as_str()).unwrap_or("");
    let title = state.get("title").and_then(|v| v.as_str()).unwrap_or(&tool).to_string();
    let command = input.get("command").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let mut rel_path: Option<String> = None;
    let mut abs_path: Option<String> = None;
    let mut dir_display: Option<String> = None;
    let raw_candidates = candidate_paths_from_input(&tool, &input);
    let requested_path = raw_candidates.first().cloned();
    for raw in raw_candidates {
        let (rel, abs, dir) = resolve_tool_path(&raw, workspace, allowed_roots, ws_root);
        if rel_path.is_none() { rel_path = rel; }
        if abs_path.is_none() { abs_path = abs; }
        if dir_display.is_none() { dir_display = dir; }
        if rel_path.is_some() || abs_path.is_some() || dir_display.is_some() { break; }
    }
    let summary = if let Some(rel) = &rel_path {
        rel.clone()
    } else if let Some(abs) = &abs_path {
        abs.clone()
    } else if let Some(dir) = &dir_display {
        dir.clone()
    } else if let Some(cmd) = &command {
        truncate_chars(&cmd.split_whitespace().collect::<Vec<_>>().join(" "), 160)
    } else if let Some(p) = input.get("pattern").and_then(|v| v.as_str()) {
        format!("\"{}\"", truncate_chars(p, 120))
    } else if let Some(u) = input.get("url").and_then(|v| v.as_str()) {
        truncate_chars(u, 160)
    } else {
        truncate_chars(&title, 140)
    };
    let mut output_preview = truncate_chars(strip_ansi(output).trim(), 600);
    if output_preview.is_empty() && status != "completed" {
        if let Some(err) = state.get("error").and_then(|v| v.as_str()) {
            output_preview = truncate_chars(err, 600);
        }
    }
    // Code Mode wraps calls in an `execute` tool; infer the underlying action for better icons/labels.
    let mut kind = tool_kind(&tool);
    if tool.eq_ignore_ascii_case("execute") {
        let code = input.get("code").and_then(|v| v.as_str()).unwrap_or("");
        kind = if code.contains("tools.edit") || code.contains("tools.write") || code.contains("tools.patch") { "edit" }
            else if code.contains("tools.read") || code.contains("tools.view") { "read" }
            else if code.contains("tools.glob") || code.contains("tools.grep") || code.contains("tools.list") { "search" }
            else if code.contains("tools.bash") || code.contains("tools.shell") { "command" }
            else { "other" };
    }
    ToolActivity {
        id: part.get("id").and_then(|v| v.as_str()).or_else(|| part.get("partID").and_then(|v| v.as_str())).unwrap_or("").to_string(),
        tool: tool.clone(),
        status,
        title,
        summary,
        path: rel_path,
        abs_path,
        requested_path,
        command,
        output_preview,
        kind: kind.to_string(),
    }
}

/// Parse `opencode run --format json` JSONL events into the final text and structured tool activity.
pub fn parse_chat_events(stdout: &str, workspace: Option<&Path>, allowed_roots: &[PathBuf]) -> ChatRunOutput {
    let ws_root = workspace.and_then(canonical_root).or_else(|| workspace.map(|p| p.to_path_buf()));
    let cleaned = strip_ansi(stdout);
    let mut texts: Vec<String> = Vec::new();
    let mut fallback = String::new();
    let mut tools: Vec<ToolActivity> = Vec::new();
    let mut tool_index: HashMap<String, usize> = HashMap::new();
    let mut error_text = String::new();
    let mut seq = 0usize;
    for raw_line in cleaned.lines() {
        let line = raw_line.trim();
        if line.is_empty() { continue; }
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            fallback.push_str(raw_line);
            fallback.push('\n');
            continue;
        };
        let kind = value.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let part = value.get("part").cloned().unwrap_or(Value::Null);
        match kind {
            "text" => {
                if let Some(text) = part.get("text").and_then(|v| v.as_str()) {
                    let text = text.trim();
                    if !text.is_empty() {
                        if texts.last().map(|last| last.trim() == text).unwrap_or(false) {
                            continue;
                        }
                        texts.push(text.to_string());
                    }
                }
            }
            "tool_use" => {
                seq += 1;
                let mut activity = tool_activity_from_part(&part, workspace, allowed_roots, ws_root.as_deref());
                if activity.id.is_empty() {
                    activity.id = format!("tool-{seq}");
                }
                if let Some(&idx) = tool_index.get(&activity.id) {
                    tools[idx] = activity;
                } else {
                    tool_index.insert(activity.id.clone(), tools.len());
                    tools.push(activity);
                }
            }
            "error" => {
                let msg = value.get("error").and_then(|v| v.as_str()).or_else(|| part.get("message").and_then(|v| v.as_str())).or_else(|| value.get("message").and_then(|v| v.as_str())).unwrap_or("OpenCode reported an error.");
                if error_text.is_empty() { error_text = msg.to_string(); }
            }
            _ => {}
        }
    }
    let mut text = texts.join("\n\n").trim().to_string();
    if text.is_empty() {
        let fb = fallback.trim().to_string();
        text = if fb.is_empty() { error_text } else { fb };
    }
    ChatRunOutput { text, tools }
}

fn path_roots(state: &AppState, workspace: Option<&Path>, grants: &[PathGrant]) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Some(ws) = workspace.and_then(canonical_root) { roots.push(ws); }
    for grant in grants {
        if let Some(root) = canonical_root(Path::new(&grant.path)) { roots.push(root); }
    }
    if let Some(dl) = canonical_root(&state.download_dir()) { roots.push(dl); }
    roots
}

fn perm_root_string(path: &Path) -> String {
    display_path(path).replace('\\', "/").trim_end_matches('/').to_string()
}

/// Add OpenCode permission rules for the active workspace, explicit path grants and Fusion's
/// download/chat folder. Without these, non-interactive runs auto-deny `external_directory` reads even
/// for folders the user explicitly granted. Arbitrary external paths still require a new grant.
fn append_permission_rules(config: &mut Value, roots: &[(String, bool)]) {
    let mut read_rules: Vec<Value> = Vec::new();
    let mut all_rules: Vec<Value> = Vec::new();
    for (root, writable) in roots {
        if root.trim().is_empty() { continue; }
        for pattern in [format!("{root}/*"), format!("{root}/**")] {
            let mut group = vec![
                json!({"action": "external_directory", "resource": pattern, "effect": "allow"}),
                json!({"action": "read", "resource": pattern, "effect": "allow"}),
                json!({"action": "glob", "resource": pattern, "effect": "allow"}),
                json!({"action": "grep", "resource": pattern, "effect": "allow"}),
                json!({"action": "list", "resource": pattern, "effect": "allow"}),
            ];
            all_rules.extend(group.iter().cloned());
            read_rules.append(&mut group);
            if *writable {
                all_rules.push(json!({"action": "edit", "resource": pattern, "effect": "allow"}));
            }
        }
    }
    if all_rules.is_empty() { return; }
    if let Some(arr) = config.get_mut("permissions").and_then(|v| v.as_array_mut()) {
        arr.extend(all_rules);
    } else if let Value::Object(map) = config {
        map.insert("permissions".into(), Value::Array(all_rules));
    }
    if let Some(arr) = config.pointer_mut("/agents/fusion-answer/permissions").and_then(|v| v.as_array_mut()) {
        arr.extend(read_rules);
    }
}

/// Allow the local shell/CLI tool for an approved Agent/AEDi turn, including process inspection
/// commands. The prompt still forbids printing secrets; Strict mode never receives these rules.
fn append_shell_rules(config: &mut Value) {
    let rules = vec![
        json!({"action": "bash", "resource": "*", "effect": "allow"}),
        json!({"action": "shell", "resource": "*", "effect": "allow"}),
    ];
    if let Some(arr) = config.get_mut("permissions").and_then(|v| v.as_array_mut()) {
        arr.extend(rules);
    } else if let Value::Object(map) = config {
        map.insert("permissions".into(), Value::Array(rules));
    }
}

/// Whole-machine scope (explicitly confirmed by the user): allow external directory access and
/// tool use anywhere the current OS user can reach. Still governed by the permission mode/--auto.
fn append_machine_rules(config: &mut Value) {
    let mut rules: Vec<Value> = Vec::new();
    for action in ["external_directory", "read", "glob", "grep", "list", "edit", "bash"] {
        rules.push(json!({"action": action, "resource": "*", "effect": "allow"}));
    }
    if let Some(arr) = config.get_mut("permissions").and_then(|v| v.as_array_mut()) {
        arr.extend(rules);
    } else if let Value::Object(map) = config {
        map.insert("permissions".into(), Value::Array(rules));
    }
}

fn ensure_engine_server(state: &AppState, exe: &Path, config: &Value, hash: &str) -> Option<(u16, String)> {
    let mut guard = state.engine_server.lock().ok()?;
    if let Some(server) = guard.as_mut() {
        if server.config_hash == hash && matches!(server.child.try_wait(), Ok(None)) {
            return Some((server.port, server.password.clone()));
        }
    }
    if let Some(mut old) = guard.take() {
        let _ = old.child.kill();
        let _ = old.child.wait();
    }
    let port = TcpListener::bind(("127.0.0.1", 0)).ok()?.local_addr().ok()?.port();
    let password = crate::state::generate_device_secret();
    let sandbox = state.dir.join("runtime").join("chat-sandbox");
    let _ = std::fs::create_dir_all(&sandbox);
    let mut command = Command::new(exe);
    command.args(["serve", "--hostname", "127.0.0.1", "--port", &port.to_string()]);
    command.current_dir(&sandbox);
    command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    command.env("OPENCODE_CONFIG_CONTENT", config.to_string());
    command.env("OPENCODE_PASSWORD", &password);
    command.env("OPENCODE_CLIENT", "ionity-fusion");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(err) => {
            eprintln!("[ionity-fusion] could not start OpenCode server: {err}");
            return None;
        }
    };
    let deadline = Instant::now() + Duration::from_secs(10);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut ready = false;
    while Instant::now() < deadline {
        if let Ok(Some(status)) = child.try_wait() {
            eprintln!("[ionity-fusion] OpenCode server exited early: {status}");
            break;
        }
        if TcpStream::connect_timeout(&addr, Duration::from_millis(120)).is_ok() {
            ready = true;
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    if !ready {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    *guard = Some(EngineServer { child, port, password: password.clone(), config_hash: hash.to_string() });
    Some((port, password))
}

/// Run a complete Chat turn (Answer, AEDi or Agent mode) through the bundled OpenCode engine.
/// Every mode uses `opencode run --format json`; tool events are returned so Chat and Canvas can
/// display opened/edited files, commands and local locations.
pub fn run_chat(
    state: &AppState,
    resolved: Option<&ResolvedModel>,
    mode: &str,
    prompt: &str,
    workspace: Option<&Path>,
    auto_approve: bool,
    attachments: &[PathBuf],
) -> Result<ChatRunOutput> {
    let (exe, _source) = resolve_exe(state).ok_or_else(|| anyhow!("OpenCode engine not found. Reinstall Ionity Fusion or set the engine path in Settings → Agent."))?;
    let settings = state.load_settings();
    if settings.no_network_mode {
        match resolved {
            Some(r) if r.is_local_only() => {}
            _ => return Err(anyhow!("No-network mode is ON. Only local model routes (Ollama, LM Studio, llama.cpp, vLLM, Jan) are allowed; choose one in Connections -> AI Providers or turn off no-network mode in Settings -> Vault & privacy.")),
        }
    }
    if let Some(r) = resolved {
        if !r.via_opencode && r.style != "opencode" && r.model.trim().is_empty() {
            return Err(anyhow!("No model is selected for this role. Open Connections → AI Providers to choose one."));
        }
    }
    let (mut config, model_ref, grants, db_profiles) = state
        .vault_read(|vault| {
            let (config, model_ref) = build_turn_config(state, vault, resolved, mode);
            Ok((config, model_ref, vault.path_grants.clone(), vault.db_profiles.clone()))
        })
        .map_err(|e| anyhow!(e))?;
    let read_only = mode == "answer" || (mode == "aedi" && workspace.is_none());
    let agent_override = if read_only { Some("fusion-answer") } else { None };
    if read_only {
        // The read-only agent cannot call MCP tools; don't make OpenCode start connector processes
        // for Answer turns (this was a major source of slow first tokens).
        if let Value::Object(map) = &mut config {
            map.remove("mcp");
        }
    }
    // Permission rules for workspace, explicit grants and the download/chat folder.
    let mut perm_roots: Vec<(String, bool)> = Vec::new();
    if let Some(ws) = workspace.and_then(canonical_root) {
        perm_roots.push((perm_root_string(&ws), !read_only));
    }
    for grant in &grants {
        if let Some(root) = canonical_root(Path::new(&grant.path)) {
            perm_roots.push((perm_root_string(&root), !read_only && grant.mode.eq_ignore_ascii_case("write")));
        }
    }
    if let Some(dl) = canonical_root(&state.download_dir()) {
        perm_roots.push((perm_root_string(&dl), !read_only));
    }
    append_permission_rules(&mut config, &perm_roots);
    if !read_only && auto_approve {
        // Approved Agent/AEDi turns (Balanced/Speedy or delegated workloads) may use the local
        // shell/CLI, git/build/test tools and process inspection (tasklist/ps). Strict turns keep
        // the default ask rules.
        append_shell_rules(&mut config);
    }
    if crate::sandbox::machine_scope_active(state) {
        append_machine_rules(&mut config);
    }
    let config_hash = crate::util::sha256_hex_str(&config.to_string());
    let server = ensure_engine_server(state, &exe, &config, &config_hash);

    let model = model_ref
        .or_else(|| Some(settings.agent_model.trim().to_string()).filter(|s| !s.is_empty()));

    let mut args: Vec<String> = vec!["run".into()];
    if let Some((port, _)) = &server {
        args.push("--server".into());
        args.push(format!("http://127.0.0.1:{port}"));
    } else {
        args.push("--standalone".into());
    }
    args.push("--format".into());
    args.push("json".into());
    if let Some(model) = &model {
        args.push("--model".into());
        args.push(model.clone());
    }
    if let Some(agent) = agent_override {
        args.push("--agent".into());
        args.push(agent.into());
    }
    if auto_approve {
        args.push("--auto".into());
    }
    // OpenCode's --file attaches local documents/images to the message (part of the native engine API).
    for file in attachments.iter().take(8) {
        args.push("--file".into());
        args.push(display_path(file));
    }
    args.push("--".into());
    args.push(prompt.to_string());

    let mut envs: BTreeMap<String, String> = crate::cliproviders::env_for_runs(state);
    for (k, v) in crate::sandbox::active_env(state) {
        envs.insert(k, v);
    }
    envs.insert("OPENCODE_CONFIG_CONTENT".into(), config.to_string());
    envs.insert("OPENCODE_CLIENT".into(), "ionity-fusion".into());
    if let Some((_, password)) = &server {
        envs.insert("OPENCODE_PASSWORD".into(), password.clone());
    }
    let downloads = state.download_dir();
    let cwd = match workspace.filter(|p| p.is_dir()) {
        Some(ws) => ws.to_path_buf(),
        None => {
            if read_only {
                let sandbox = state.dir.join("runtime").join("chat-sandbox");
                let _ = std::fs::create_dir_all(&sandbox);
                sandbox
            } else {
                // Folders are optional: agent/aedi runs without a workspace work in Fusion's
                // download/chat folder (a validated access root) instead of refusing to run.
                downloads.clone()
            }
        }
    };
    if let Some(ws) = workspace.filter(|p| p.is_dir()) {
        envs.insert("IONITY_WORKSPACE".into(), display_path(ws));
    } else if !read_only {
        envs.insert("IONITY_WORKSPACE".into(), display_path(&downloads));
    }
    if settings.agent_read_downloads || !read_only {
        envs.insert("IONITY_DOWNLOAD_DIR".into(), display_path(&downloads));
        envs.insert("IONITY_CACHE_DIR".into(), display_path(&downloads.join("npm-cache")));
    }
    if !grants.is_empty() {
        if let Ok(json) = serde_json::to_string(&grants) {
            envs.insert("IONITY_PATH_GRANTS".into(), json);
        }
    }
    // Database profiles are decrypted only inside the vault; their DSNs are exposed to the engine
    // process as private environment variables for this run and never written to logs or prompts.
    for (idx, profile) in db_profiles.iter().filter(|p| p.enabled).enumerate() {
        let slug = crate::envscan::env_slug(&profile.name);
        if !slug.is_empty() {
            envs.insert(format!("IONITY_DB_{slug}_URL"), profile.dsn.clone());
        }
        if idx == 0 {
            envs.insert("IONITY_DATABASE_URL".into(), profile.dsn.clone());
        }
    }
    let (code, stdout, stderr) = run_capture(&exe, &args, &cwd, &envs, Duration::from_secs(600))?;
    let stderr_clean = strip_ansi(&stderr);
    let allowed_roots = path_roots(state, workspace, &grants);
    let parsed = parse_chat_events(&stdout, workspace, &allowed_roots);
    if code != 0 {
        let detail = if !stderr_clean.trim().is_empty() { stderr_clean.trim().to_string() } else { truncate_chars(stdout.trim(), 1200) };
        return Err(anyhow!("OpenCode engine exited with code {code}. {}", truncate_chars(&detail, 1200)));
    }
    if parsed.text.trim().is_empty() {
        let detail = if !stderr_clean.trim().is_empty() { stderr_clean.trim() } else { "The engine returned no text." };
        return Err(anyhow!("OpenCode engine finished without a reply. {}", truncate_chars(detail, 600)));
    }
    Ok(parsed)
}

#[derive(Debug, Clone, Serialize)]
pub struct ChatStreamEvent {
    pub session_id: String,
    pub kind: String, // "status" | "text" | "tool" | "done" | "cancelled" | "error"
    pub text: Option<String>,
    pub tool: Option<ToolActivity>,
}

fn active_chat_pids() -> &'static Mutex<HashMap<String, u32>> {
    static PIDS: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();
    PIDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cancelled_chats() -> &'static Mutex<std::collections::HashSet<String>> {
    static SET: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

pub fn clear_chat_cancel(session_id: &str) {
    if let Ok(mut set) = cancelled_chats().lock() {
        set.remove(session_id);
    }
}

pub fn is_chat_cancelled(session_id: &str) -> bool {
    cancelled_chats().lock().map(|s| s.contains(session_id)).unwrap_or(false)
}

pub fn resolve_exe_path(state: &AppState) -> Option<PathBuf> {
    resolve_exe(state).map(|(p, _)| p)
}

pub fn kill_pid_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/F", "/T", "/PID", &pid.to_string()]);
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
        let _ = cmd.stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-TERM", &pid.to_string()]).status();
    }
}

pub fn cancel_active_chat(session_id: &str) -> bool {
    if let Ok(mut set) = cancelled_chats().lock() {
        set.insert(session_id.to_string());
    }
    if let Ok(mut map) = active_chat_pids().lock() {
        if let Some(pid) = map.remove(session_id) {
            kill_pid_tree(pid);
            return true;
        }
    }
    false
}

fn run_capture_streaming<F>(
    exe: &Path,
    args: &[String],
    cwd: &Path,
    envs: &BTreeMap<String, String>,
    timeout: Duration,
    pid_key: Option<(&Mutex<HashMap<String, u32>>, &str)>,
    mut on_line: F,
) -> Result<(i32, String, String)>
where
    F: FnMut(&str),
{
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in envs {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn().with_context(|| format!("Failed to start OpenCode engine at {}", display_path(exe)))?;
    let pid = child.id();
    if let Some((map, key)) = pid_key {
        if let Ok(mut g) = map.lock() {
            g.insert(key.to_string(), pid);
        }
    }

    let stderr_pipe = child.stderr.take();
    let stderr_handle = thread::spawn(move || {
        let mut s = String::new();
        if let Some(mut p) = stderr_pipe {
            let _ = p.read_to_string(&mut s);
        }
        s
    });

    let mut stdout_all = String::new();
    let started = Instant::now();
    if let Some(stdout_pipe) = child.stdout.take() {
        let mut reader = BufReader::new(stdout_pipe);
        let mut line = String::new();
        loop {
            line.clear();
            match reader.read_line(&mut line) {
                Ok(0) => break,
                Ok(_) => {
                    stdout_all.push_str(&line);
                    on_line(&line);
                }
                Err(_) => break,
            }
            if started.elapsed() > timeout {
                kill_pid_tree(pid);
                break;
            }
        }
    }

    let status = child.wait().ok();
    if let Some((map, key)) = pid_key {
        if let Ok(mut g) = map.lock() {
            g.remove(key);
        }
    }
    let stderr_all = stderr_handle.join().unwrap_or_default();
    let code = status.and_then(|s| s.code()).unwrap_or(-1);
    Ok((code, stdout_all, stderr_all))
}

#[allow(clippy::too_many_arguments)]
pub fn run_chat_streaming(
    app: &AppHandle,
    session_id: &str,
    state: &AppState,
    resolved: Option<&ResolvedModel>,
    mode: &str,
    prompt: &str,
    workspace: Option<&Path>,
    auto_approve: bool,
    attachments: &[PathBuf],
    timeout_secs: u64,
) -> Result<ChatRunOutput> {
    let (exe, _source) = resolve_exe(state).ok_or_else(|| anyhow!("OpenCode engine not found. Reinstall Ionity Fusion or set the engine path in Settings → Agent."))?;
    let settings = state.load_settings();
    if settings.no_network_mode {
        match resolved {
            Some(r) if r.is_local_only() => {}
            _ => return Err(anyhow!("No-network mode is ON. Only local model routes (Ollama, LM Studio, llama.cpp, vLLM, Jan) are allowed; choose one in Connections -> AI Providers or turn off no-network mode in Settings -> Vault & privacy.")),
        }
    }
    if let Some(r) = resolved {
        if !r.via_opencode && r.style != "opencode" && r.model.trim().is_empty() {
            return Err(anyhow!("No model is selected for this role. Open Connections → AI Providers to choose one."));
        }
    }
    let (mut config, model_ref, grants, db_profiles) = state
        .vault_read(|vault| {
            let (config, model_ref) = build_turn_config(state, vault, resolved, mode);
            Ok((config, model_ref, vault.path_grants.clone(), vault.db_profiles.clone()))
        })
        .map_err(|e| anyhow!(e))?;
    let read_only = mode == "answer" || (mode == "aedi" && workspace.is_none());
    let agent_override = if read_only { Some("fusion-answer") } else { None };
    if read_only {
        if let Value::Object(map) = &mut config {
            map.remove("mcp");
        }
    }
    let mut perm_roots: Vec<(String, bool)> = Vec::new();
    if let Some(ws) = workspace.and_then(canonical_root) {
        perm_roots.push((perm_root_string(&ws), !read_only));
    }
    for grant in &grants {
        if let Some(root) = canonical_root(Path::new(&grant.path)) {
            perm_roots.push((perm_root_string(&root), !read_only && grant.mode.eq_ignore_ascii_case("write")));
        }
    }
    if let Some(dl) = canonical_root(&state.download_dir()) {
        perm_roots.push((perm_root_string(&dl), !read_only));
    }
    append_permission_rules(&mut config, &perm_roots);
    if !read_only && auto_approve {
        append_shell_rules(&mut config);
    }
    if crate::sandbox::machine_scope_active(state) {
        append_machine_rules(&mut config);
    }
    let config_hash = crate::util::sha256_hex_str(&config.to_string());
    let server = ensure_engine_server(state, &exe, &config, &config_hash);
    let model = model_ref.or_else(|| Some(settings.agent_model.trim().to_string()).filter(|s| !s.is_empty()));

    let mut args: Vec<String> = vec!["run".into()];
    if let Some((port, _)) = &server {
        args.push("--server".into());
        args.push(format!("http://127.0.0.1:{port}"));
    } else {
        args.push("--standalone".into());
    }
    args.push("--format".into());
    args.push("json".into());
    if let Some(model) = &model {
        args.push("--model".into());
        args.push(model.clone());
    }
    if let Some(agent) = agent_override {
        args.push("--agent".into());
        args.push(agent.into());
    }
    if auto_approve {
        args.push("--auto".into());
    }
    for file in attachments.iter().take(8) {
        args.push("--file".into());
        args.push(display_path(file));
    }
    args.push("--".into());
    args.push(prompt.to_string());

    let mut envs: BTreeMap<String, String> = crate::cliproviders::env_for_runs(state);
    for (k, v) in crate::sandbox::active_env(state) {
        envs.insert(k, v);
    }
    envs.insert("OPENCODE_CONFIG_CONTENT".into(), config.to_string());
    envs.insert("OPENCODE_CLIENT".into(), "ionity-fusion".into());
    if let Some((_, password)) = &server {
        envs.insert("OPENCODE_PASSWORD".into(), password.clone());
    }
    let downloads = state.download_dir();
    let cwd = match workspace.filter(|p| p.is_dir()) {
        Some(ws) => ws.to_path_buf(),
        None => {
            if read_only {
                let sandbox = state.dir.join("runtime").join("chat-sandbox");
                let _ = std::fs::create_dir_all(&sandbox);
                sandbox
            } else {
                downloads.clone()
            }
        }
    };
    if let Some(ws) = workspace.filter(|p| p.is_dir()) {
        envs.insert("IONITY_WORKSPACE".into(), display_path(ws));
    } else if !read_only {
        envs.insert("IONITY_WORKSPACE".into(), display_path(&downloads));
    }
    if settings.agent_read_downloads || !read_only {
        envs.insert("IONITY_DOWNLOAD_DIR".into(), display_path(&downloads));
        envs.insert("IONITY_CACHE_DIR".into(), display_path(&downloads.join("npm-cache")));
    }
    if !grants.is_empty() {
        if let Ok(json) = serde_json::to_string(&grants) {
            envs.insert("IONITY_PATH_GRANTS".into(), json);
        }
    }
    for (idx, profile) in db_profiles.iter().filter(|p| p.enabled).enumerate() {
        let slug = crate::envscan::env_slug(&profile.name);
        if !slug.is_empty() {
            envs.insert(format!("IONITY_DB_{slug}_URL"), profile.dsn.clone());
        }
        if idx == 0 {
            envs.insert("IONITY_DATABASE_URL".into(), profile.dsn.clone());
        }
    }

    let allowed_roots = path_roots(state, workspace, &grants);
    let ws_root = workspace.and_then(canonical_root).or_else(|| workspace.map(|p| p.to_path_buf()));
    let _ = app.emit("chat-stream", ChatStreamEvent { session_id: session_id.into(), kind: "status".into(), text: Some("Engine started…".into()), tool: None });

    let mut seq = 0usize;
    let (code, stdout, stderr) = run_capture_streaming(
        &exe,
        &args,
        &cwd,
        &envs,
        Duration::from_secs(timeout_secs.clamp(120, 3600)),
        Some((active_chat_pids(), session_id)),
        |raw_line| {
            let line = strip_ansi(raw_line);
            let trimmed = line.trim();
            if trimmed.is_empty() { return; }
            if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
                let kind = value.get("type").and_then(|v| v.as_str()).unwrap_or("");
                let part = value.get("part").cloned().unwrap_or(Value::Null);
                match kind {
                    "text" => {
                        if let Some(t) = part.get("text").and_then(|v| v.as_str()) {
                            let _ = app.emit("chat-stream", ChatStreamEvent { session_id: session_id.into(), kind: "text".into(), text: Some(t.to_string()), tool: None });
                        }
                    }
                    "tool_use" => {
                        seq += 1;
                        let mut act = tool_activity_from_part(&part, workspace, &allowed_roots, ws_root.as_deref());
                        if act.id.is_empty() { act.id = format!("tool-{seq}"); }
                        let _ = app.emit("chat-stream", ChatStreamEvent { session_id: session_id.into(), kind: "tool".into(), text: None, tool: Some(act) });
                    }
                    _ => {}
                }
            }
        },
    )?;

    let stderr_clean = strip_ansi(&stderr);
    let parsed = parse_chat_events(&stdout, workspace, &allowed_roots);
    let _ = app.emit("chat-stream", ChatStreamEvent { session_id: session_id.into(), kind: "done".into(), text: None, tool: None });
    if code != 0 {
        let detail = if !stderr_clean.trim().is_empty() { stderr_clean.trim().to_string() } else { truncate_chars(stdout.trim(), 1200) };
        return Err(anyhow!("OpenCode engine exited with code {code}. {}", truncate_chars(&detail, 1200)));
    }
    if parsed.text.trim().is_empty() {
        let detail = if !stderr_clean.trim().is_empty() { stderr_clean.trim() } else { "The engine returned no text." };
        return Err(anyhow!("OpenCode engine finished without a reply. {}", truncate_chars(detail, 600)));
    }
    Ok(parsed)
}

#[allow(clippy::too_many_arguments)]
pub fn run_mission_process(
    app: &AppHandle,
    mission_id: &str,
    exe: &Path,
    config: &Value,
    model: Option<&str>,
    mode: &str,
    auto_approve: bool,
    workspace: &Path,
    downloads: &Path,
    grants: &[PathGrant],
    prompt: &str,
    pid_map: &Mutex<HashMap<String, u32>>,
) -> std::result::Result<ChatRunOutput, String> {
    let mut cfg = config.clone();
    let read_only = mode == "answer";
    let mut perm_roots = vec![(perm_root_string(workspace), !read_only), (perm_root_string(downloads), !read_only)];
    for g in grants {
        if let Some(root) = canonical_root(Path::new(&g.path)) {
            perm_roots.push((perm_root_string(&root), !read_only && g.mode.eq_ignore_ascii_case("write")));
        }
    }
    append_permission_rules(&mut cfg, &perm_roots);
    if !read_only && auto_approve {
        append_shell_rules(&mut cfg);
    }

    let mut args = vec!["run".into(), "--standalone".into(), "--format".into(), "json".into()];
    if let Some(m) = model.filter(|s| !s.trim().is_empty()) {
        args.push("--model".into());
        args.push(m.to_string());
    }
    if read_only {
        args.push("--agent".into());
        args.push("fusion-answer".into());
    }
    if auto_approve {
        args.push("--auto".into());
    }
    args.push("--".into());
    args.push(prompt.to_string());

    let mut envs = BTreeMap::new();
    envs.insert("OPENCODE_CONFIG_CONTENT".into(), cfg.to_string());
    envs.insert("OPENCODE_CLIENT".into(), "ionity-fusion-mission".into());
    envs.insert("IONITY_WORKSPACE".into(), display_path(workspace));

    let mut allowed = vec![workspace.to_path_buf(), downloads.to_path_buf()];
    for g in grants {
        if let Some(root) = canonical_root(Path::new(&g.path)) {
            allowed.push(root);
        }
    }
    let ws_root = canonical_root(workspace).or_else(|| Some(workspace.to_path_buf()));
    let mut seq = 0usize;
    let (code, stdout, stderr) = run_capture_streaming(
        exe,
        &args,
        workspace,
        &envs,
        Duration::from_secs(600),
        Some((pid_map, mission_id)),
        |raw_line| {
            let cleaned = strip_ansi(raw_line);
            let trimmed = cleaned.trim();
            if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
                let kind = v.get("type").and_then(|x| x.as_str()).unwrap_or("");
                let part = v.get("part").cloned().unwrap_or(Value::Null);
                if kind == "text" {
                    if let Some(t) = part.get("text").and_then(|x| x.as_str()) {
                        let _ = app.emit("mission-stream", json!({ "id": mission_id, "kind": "text", "text": t }));
                    }
                } else if kind == "tool_use" {
                    seq += 1;
                    let mut act = tool_activity_from_part(&part, Some(workspace), &allowed, ws_root.as_deref());
                    if act.id.is_empty() { act.id = format!("tool-{seq}"); }
                    let _ = app.emit("mission-stream", json!({ "id": mission_id, "kind": "tool", "tool": act }));
                }
            }
        },
    ).map_err(|e| format!("{e:#}"))?;
    let parsed = parse_chat_events(&stdout, Some(workspace), &allowed);
    if code != 0 && parsed.text.trim().is_empty() {
        return Err(truncate_chars(strip_ansi(&stderr).trim(), 800));
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opencode_mcp_mapping_uses_v2_shape() {
        let inst = McpInstance {
            id: "1".into(),
            template_id: "memory".into(),
            name: "memory".into(),
            enabled: true,
            status: "online".into(),
            command: vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-memory".into()],
            ..Default::default()
        };
        let disabled = McpInstance { name: "off".into(), enabled: false, ..inst.clone() };
        let offline = McpInstance { name: "sleepy".into(), status: "offline".into(), ..inst.clone() };
        let map = mcp_to_opencode(&[inst, disabled, offline]);
        assert!(map.contains_key("memory"));
        assert!(!map.contains_key("off"));
        assert!(!map.contains_key("sleepy"), "offline connectors must not be spawned by chat runs");
        assert_eq!(map["memory"]["type"], "local");
    }

    #[test]
    fn bundled_engine_is_present_in_resources() {
        let exe = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources").join("opencode").join(engine_file_name());
        if !exe.is_file() {
            // Source checkouts do not commit the ~273 MB engine binary; build it with scripts/build-opencode.ps1 (Windows) or scripts/build-opencode.sh (Linux).
            eprintln!("skipped: OpenCode engine not built yet at {}", exe.display());
            return;
        }
        let size = std::fs::metadata(&exe).map(|m| m.len()).unwrap_or(0);
        assert!(size > 100_000_000, "bundled OpenCode engine looks incomplete ({size} bytes)");
    }

    #[test]
    fn parse_chat_events_extracts_text_and_local_tools() {
        let ws = std::env::temp_dir().join(format!("ionity-oc-parse-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::write(ws.join("hello.txt"), "ZEBRA-42").unwrap();
        let canon = std::fs::canonicalize(&ws).unwrap();
        let abs = display_path(&canon.join("hello.txt"));
        let stdout = format!(
            "{}\n{}\n{}\n{}\n{}",
            r#"{"type":"step_start","part":{"type":"step-start"}}"#,
            format!(r#"{{"type":"tool_use","part":{{"id":"call_1","tool":"read","state":{{"status":"completed","title":"read","input":{{"path":"hello.txt"}},"output":"1: ZEBRA-42"}}}}}}"#),
            format!(r#"{{"type":"tool_use","part":{{"id":"call_2","tool":"edit","state":{{"status":"completed","title":"edit","input":{{"path":"{}"}},"output":"ok"}}}}}}"#, abs.replace('\\', "\\\\")),
            r#"{"type":"tool_use","part":{"id":"call_3","tool":"bash","state":{"status":"completed","title":"bash","input":{"command":"git status --short"},"output":" M hello.txt"}}}"#,
            r#"{"type":"text","part":{"type":"text","text":"Found ZEBRA-42 in hello.txt."}}"#
        );
        let parsed = parse_chat_events(&stdout, Some(&ws), std::slice::from_ref(&canon));
        assert_eq!(parsed.text, "Found ZEBRA-42 in hello.txt.");
        assert_eq!(parsed.tools.len(), 3);
        assert_eq!(parsed.tools[0].tool, "read");
        assert_eq!(parsed.tools[0].kind, "read");
        assert_eq!(parsed.tools[0].path.as_deref(), Some("hello.txt"));
        assert!(parsed.tools[0].abs_path.as_deref().unwrap_or("").ends_with("hello.txt"));
        assert_eq!(parsed.tools[1].kind, "edit");
        assert_eq!(parsed.tools[1].path.as_deref(), Some("hello.txt"));
        assert_eq!(parsed.tools[2].kind, "command");
        assert_eq!(parsed.tools[2].command.as_deref(), Some("git status --short"));
        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn parse_chat_events_rejects_paths_outside_allowed_roots() {
        let ws = std::env::temp_dir().join(format!("ionity-oc-parse-{}", uuid::Uuid::new_v4()));
        let outside = std::env::temp_dir().join(format!("ionity-oc-outside-{}.txt", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::write(&outside, "secret").unwrap();
        let canon = std::fs::canonicalize(&ws).unwrap();
        let stdout = format!(
            r#"{{"type":"tool_use","part":{{"id":"call_1","tool":"read","state":{{"status":"completed","input":{{"path":"{}"}},"output":"x"}}}}}}"#,
            display_path(&outside).replace('\\', "\\\\")
        );
        let parsed = parse_chat_events(&stdout, Some(&ws), std::slice::from_ref(&canon));
        assert_eq!(parsed.tools.len(), 1);
        assert!(parsed.tools[0].path.is_none());
        assert!(parsed.tools[0].abs_path.is_none(), "outside paths must not be linked from the Canvas");
        let _ = std::fs::remove_file(&outside);
        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn bridge_model_keeps_opencode_accounts_native_and_bridges_other_providers() {
        let native = ResolvedModel { via_opencode: true, style: "opencode".into(), full_model: "deepseek/deepseek-flash".into(), model: "deepseek/deepseek-flash".into(), ..Default::default() };
        let (model_ref, provider) = bridge_model(&native);
        assert_eq!(model_ref, "deepseek/deepseek-flash");
        assert!(provider.is_none());

        let openai = ResolvedModel { provider_id: "openai".into(), label: "OpenAI".into(), style: "openai".into(), base_url: "https://api.openai.com/v1".into(), api_key: "sk-test".into(), model: "gpt-4o-mini".into(), ..Default::default() };
        let (model_ref, provider) = bridge_model(&openai);
        assert_eq!(model_ref, "fusion/gpt-4o-mini");
        let (pid, entry) = provider.expect("OpenAI-compatible providers need a config bridge");
        assert_eq!(pid, "fusion");
        assert_eq!(entry["package"], "@opencode/ai/providers/openai-compatible");
        assert_eq!(entry["settings"]["baseURL"], "https://api.openai.com/v1");
        assert_eq!(entry["settings"]["apiKey"], "sk-test");

        let ollama = ResolvedModel { provider_id: "ollama".into(), label: "Ollama".into(), style: "ollama".into(), base_url: "http://127.0.0.1:11434".into(), model: "ollama/llama3.2:3b".into(), ..Default::default() };
        let (model_ref, provider) = bridge_model(&ollama);
        assert_eq!(model_ref, "fusion/llama3.2:3b");
        let (_, entry) = provider.unwrap();
        assert_eq!(entry["settings"]["baseURL"], "http://127.0.0.1:11434/v1");
        assert_eq!(entry["settings"]["apiKey"], "ollama");

        let anthropic = ResolvedModel { provider_id: "anthropic".into(), label: "Anthropic".into(), style: "anthropic".into(), api_key: "sk-ant".into(), model: "claude-sonnet-4-5".into(), ..Default::default() };
        let (model_ref, provider) = bridge_model(&anthropic);
        assert_eq!(model_ref, "fusion-anthropic/claude-sonnet-4-5");
        assert_eq!(provider.unwrap().1["package"], "@opencode/ai/providers/anthropic");
    }
}
