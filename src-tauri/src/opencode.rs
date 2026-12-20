use crate::models::{McpInstance, Settings, VaultData};
use crate::state::AppState;
use crate::util::{display_path, strip_ansi, truncate_chars, write_atomic};
use anyhow::{anyhow, Context, Result};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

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
fn run_capture(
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
    let out_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        let mut reader = stdout;
        let _ = reader.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).to_string()
    });
    let err_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        let mut reader = stderr;
        let _ = reader.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).to_string()
    });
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
    let stdout_text = out_handle.join().unwrap_or_default();
    let stderr_text = err_handle.join().unwrap_or_default();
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
    for inst in instances.iter().filter(|i| i.enabled) {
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
    let servers = mcp_to_opencode(&vault.mcp_instances);
    if !servers.is_empty() {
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

    let mut envs: BTreeMap<String, String> = BTreeMap::new();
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
            command: vec!["npx".into(), "-y".into(), "@modelcontextprotocol/server-memory".into()],
            ..Default::default()
        };
        let disabled = McpInstance { name: "off".into(), enabled: false, ..inst.clone() };
        let map = mcp_to_opencode(&[inst, disabled]);
        assert!(map.contains_key("memory"));
        assert!(!map.contains_key("off"));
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
}
