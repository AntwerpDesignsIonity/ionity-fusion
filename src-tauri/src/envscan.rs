//! Environment, CLI, API-key and database discovery.
//!
//! The Environment panel and the OpenCode engine both read from this module. Secrets are never
//! returned to the frontend raw: only masked hints and environment variable names are listed.

use crate::models::{DbProfile, DbProfileInput, DbProfileView, DbTestResult, EnvCliInfo, EnvScanResult, EnvVarInfo, LocalAiInfo};
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso};
use anyhow::{anyhow, Result};
use std::fs;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::State;

const AI_ENV: &[(&str, &str, &str)] = &[
    ("OPENAI_API_KEY", "openai", "https://api.openai.com/v1"),
    ("ANTHROPIC_API_KEY", "anthropic", "https://api.anthropic.com"),
    ("GEMINI_API_KEY", "google", "https://generativelanguage.googleapis.com"),
    ("GOOGLE_API_KEY", "google", "https://generativelanguage.googleapis.com"),
    ("OPENROUTER_API_KEY", "openrouter", "https://openrouter.ai/api/v1"),
    ("DEEPSEEK_API_KEY", "deepseek", "https://api.deepseek.com/v1"),
    ("GROQ_API_KEY", "groq", "https://api.groq.com/openai/v1"),
    ("MISTRAL_API_KEY", "mistral", "https://api.mistral.ai/v1"),
    ("XAI_API_KEY", "xai", "https://api.x.ai/v1"),
    ("TOGETHER_API_KEY", "together", "https://api.together.xyz/v1"),
];

const DB_ENV: &[(&str, &str)] = &[
    ("DATABASE_URL", ""),
    ("POSTGRES_URL", "postgres"),
    ("POSTGRESQL_URL", "postgres"),
    ("SUPABASE_DB_URL", "supabase"),
    ("MYSQL_URL", "mysql"),
    ("MYSQL_DSN", "mysql"),
    ("MONGODB_URI", "mongodb"),
    ("MONGO_URL", "mongodb"),
    ("REDIS_URL", "redis"),
    ("SQLSERVER_URL", "mssql"),
    ("MSSQL_URL", "mssql"),
    ("SQLITE_PATH", "sqlite"),
    ("SQLITE_DB", "sqlite"),
];

pub fn env_slug(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_uppercase());
        } else if !out.ends_with('_') {
            out.push('_');
        }
    }
    out.trim_matches('_').to_string()
}

fn mask_secret(value: &str) -> String {
    let trimmed = value.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".into();
    }
    let head: String = chars.iter().take(4).collect();
    let tail: String = chars.iter().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
    format!("{head}…{tail}")
}

fn dsn_hint(dsn: &str) -> String {
    let trimmed = dsn.trim();
    if trimmed.is_empty() {
        return "(not set)".into();
    }
    if let Some((scheme, rest)) = trimmed.split_once("://") {
        let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
        let after_at = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
        if scheme.eq_ignore_ascii_case("sqlite") || scheme.eq_ignore_ascii_case("file") {
            return format!("{scheme}://{}", rest.split('?').next().unwrap_or(rest));
        }
        let user = authority.rsplit_once('@').and_then(|(u, _)| u.split_once(':').map(|(name, _)| name)).unwrap_or("");
        if user.is_empty() {
            format!("{scheme}://{after_at}/…")
        } else {
            format!("{scheme}://{user}:***@{after_at}/…")
        }
    } else {
        mask_secret(trimmed)
    }
}

fn infer_db_kind(var: &str, value: &str) -> String {
    if let Some((_, kind)) = DB_ENV.iter().find(|(name, _)| *name == var) {
        if !kind.is_empty() {
            return (*kind).to_string();
        }
    }
    let lower = value.trim().to_ascii_lowercase();
    if lower.starts_with("postgres") || lower.starts_with("postgresql") {
        "postgres".into()
    } else if lower.starts_with("mysql") || lower.starts_with("mariadb") {
        "mysql".into()
    } else if lower.starts_with("mongodb") {
        "mongodb".into()
    } else if lower.starts_with("redis") || lower.starts_with("rediss") {
        "redis".into()
    } else if lower.starts_with("sqlserver") || lower.starts_with("mssql") || lower.starts_with("jdbc:sqlserver") {
        "mssql".into()
    } else if lower.starts_with("sqlite") || lower.starts_with("file:") || lower.ends_with(".db") || lower.ends_with(".sqlite") || lower.ends_with(".sqlite3") {
        "sqlite".into()
    } else {
        "other".into()
    }
}

fn home_dir() -> Option<PathBuf> {
    std::env::var("USERPROFILE").ok().filter(|s| !s.is_empty()).map(PathBuf::from)
        .or_else(|| std::env::var("HOME").ok().filter(|s| !s.is_empty()).map(PathBuf::from))
}

fn find_in_path(names: &[&str]) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&paths) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

fn has_env(name: &str) -> bool {
    std::env::var(name).map(|v| !v.trim().is_empty()).unwrap_or(false)
}

fn any_file(paths: &[PathBuf]) -> bool {
    paths.iter().any(|p| p.is_file())
}

fn cli_info(name: &str, label: &str, binary_names: &[&str], authenticated: bool, detail: &str) -> EnvCliInfo {
    let found = find_in_path(binary_names);
    let is_found = found.is_some();
    let path = found.map(|p| display_path(&p)).unwrap_or_default();
    EnvCliInfo {
        name: name.into(),
        label: label.into(),
        found: is_found,
        authenticated: is_found && authenticated,
        path,
        detail: if is_found { detail.to_string() } else { format!("{label} CLI not found on PATH") },
    }
}

fn probe_openai_models(agent: &ureq::Agent, base: &str) -> Option<Vec<String>> {
    let resp = agent.get(&format!("{}/models", base.trim_end_matches('/'))).call().ok()?;
    let value = resp.into_json::<serde_json::Value>().ok()?;
    let arr = value.get("data")?.as_array()?;
    Some(arr.iter().filter_map(|m| m.get("id").and_then(|v| v.as_str()).map(String::from)).collect())
}

fn probe_ollama_models(agent: &ureq::Agent) -> Option<Vec<String>> {
    let resp = agent.get("http://127.0.0.1:11434/api/tags").call().ok()?;
    let value = resp.into_json::<serde_json::Value>().ok()?;
    let arr = value.get("models")?.as_array()?;
    Some(arr.iter().filter_map(|m| m.get("name").and_then(|v| v.as_str()).map(String::from)).collect())
}

fn scan_local_ai() -> Vec<LocalAiInfo> {
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_millis(900)).timeout(Duration::from_millis(1800)).build();
    let mut out = Vec::new();
    let ollama = probe_ollama_models(&agent);
    out.push(LocalAiInfo {
        id: "ollama".into(),
        name: "Ollama".into(),
        base_url: "http://127.0.0.1:11434".into(),
        provider_id: "ollama".into(),
        online: ollama.is_some(),
        models: ollama.clone().unwrap_or_default(),
        detail: match &ollama {
            Some(models) if !models.is_empty() => format!("{} local model(s) ready — including smaller models for fast local answers", models.len()),
            Some(_) => "Ollama is running — pull a small model below to get started".into(),
            None => "Not running — install Ollama from ollama.com, then Scan again".into(),
        },
    });
    let local_openai: &[(&str, &str, &str, &str)] = &[
        ("lmstudio", "LM Studio", "http://127.0.0.1:1234/v1", "Load a model in LM Studio's local server"),
        ("llamacpp", "llama.cpp server", "http://127.0.0.1:8080/v1", "Run llama-server with a small GGUF model"),
        ("vllm", "vLLM server", "http://127.0.0.1:8000/v1", "Run vLLM with a small instruct model"),
        ("jan", "Jan", "http://127.0.0.1:1337/v1", "Start Jan's local API server"),
    ];
    for (provider_id, name, base_url, hint) in local_openai {
        let models = probe_openai_models(&agent, base_url);
        out.push(LocalAiInfo {
            id: (*provider_id).into(),
            name: (*name).into(),
            base_url: (*base_url).into(),
            provider_id: (*provider_id).into(),
            online: models.is_some(),
            models: models.clone().unwrap_or_default(),
            detail: match &models {
                Some(list) if !list.is_empty() => format!("{} model(s) available locally", list.len()),
                Some(_) => format!("Server is running — {hint}"),
                None => format!("Not detected on {base_url} — {hint}"),
            },
        });
    }
    out
}

fn scan_clis(state: &AppState) -> Vec<EnvCliInfo> {
    let home = home_dir().unwrap_or_default();
    let opencode_accounts = crate::opencode::list_accounts(state).len();
    let mut out = Vec::new();
    out.push(cli_info(
        "opencode",
        "OpenCode engine",
        &["opencode.exe", "opencode"],
        opencode_accounts > 0,
        &if opencode_accounts > 0 { format!("{opencode_accounts} connected account(s) available to Fusion") } else { "Engine found — connect an account in Connections".into() },
    ));
    out.push(cli_info(
        "gh",
        "GitHub CLI",
        &["gh.exe", "gh"],
        has_env("GH_TOKEN") || has_env("GITHUB_TOKEN") || any_file(&[home.join(".config").join("gh").join("hosts.yml")]),
        "Authenticated GitHub CLI — repos, issues, PRs and tokens can be used by agents",
    ));
    out.push(cli_info(
        "aws",
        "AWS CLI",
        &["aws.exe", "aws"],
        has_env("AWS_ACCESS_KEY_ID") || has_env("AWS_PROFILE") || any_file(&[home.join(".aws").join("credentials")]),
        if has_env("AWS_PROFILE") { "AWS credentials/profile detected in environment" } else { "AWS CLI configuration detected" },
    ));
    out.push(cli_info(
        "az",
        "Azure CLI",
        &["az.exe", "az", "az.cmd"],
        has_env("AZURE_CLIENT_ID") || has_env("AZURE_TENANT_ID") || any_file(&[home.join(".azure").join("azureProfile.json")]),
        "Azure CLI context detected — subscriptions and resource groups can be queried by agents",
    ));
    out.push(cli_info(
        "gcloud",
        "Google Cloud CLI",
        &["gcloud.exe", "gcloud", "gcloud.cmd"],
        has_env("GOOGLE_APPLICATION_CREDENTIALS") || any_file(&[home.join(".config").join("gcloud").join("application_default_credentials.json"), home.join(".config").join("gcloud").join("credentials.db")]),
        "Google Cloud credentials detected",
    ));
    out.push(cli_info(
        "supabase",
        "Supabase CLI",
        &["supabase.exe", "supabase"],
        has_env("SUPABASE_ACCESS_TOKEN") || has_env("SUPABASE_URL"),
        "Supabase CLI/credentials available for project and database work",
    ));
    out.push(cli_info(
        "vercel",
        "Vercel CLI",
        &["vercel.exe", "vercel"],
        has_env("VERCEL_TOKEN") || any_file(&[home.join(".local").join("share").join("com.vercel.cli").join("auth.json")]),
        "Vercel CLI/credentials detected",
    ));
    out.push(cli_info(
        "wrangler",
        "Cloudflare Wrangler",
        &["wrangler.exe", "wrangler", "wrangler.cmd"],
        has_env("CLOUDFLARE_API_TOKEN") || has_env("CF_API_TOKEN"),
        "Cloudflare CLI/token detected",
    ));
    out.push(cli_info("docker", "Docker CLI", &["docker.exe", "docker"], true, "Container CLI available for local stacks and builds"));
    out.push(cli_info("psql", "PostgreSQL client", &["psql.exe", "psql"], true, "Use with PostgreSQL/Supabase database profiles"));
    out.push(cli_info("mysql", "MySQL client", &["mysql.exe", "mysql"], true, "Use with MySQL/MariaDB database profiles"));
    out.push(cli_info("sqlite3", "SQLite CLI", &["sqlite3.exe", "sqlite3"], true, "Use with SQLite database profiles"));
    out.push(cli_info("mongosh", "MongoDB Shell", &["mongosh.exe", "mongosh", "mongosh.cmd"], true, "Use with MongoDB database profiles"));
    out.push(cli_info("node", "Node.js", &["node.exe", "node"], true, "Available to agents for scripts and API calls"));
    out.push(cli_info("python", "Python", &["python.exe", "python", "python3"], true, "Available to agents for scripts and API calls"));
    out
}

fn find_env_files(dirs: &[PathBuf]) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for dir in dirs {
        if !dir.is_dir() {
            continue;
        }
        let walker = walkdir::WalkDir::new(dir).max_depth(2).sort_by_file_name().into_iter().filter_entry(|e| {
            if e.depth() == 0 { return true; }
            if e.file_type().is_dir() {
                let n = e.file_name().to_string_lossy();
                return !crate::util::is_ignored_dir(&n) && !matches!(n.as_ref(), "npm-cache" | "uv-cache" | "mcp-auth" | "pasted");
            }
            true
        });
        for entry in walker.flatten() {
            if !entry.file_type().is_file() { continue; }
            let name = entry.file_name().to_string_lossy();
            if name == ".env" || name.starts_with(".env.") {
                found.push(display_path(entry.path()));
                if found.len() >= 12 { return found; }
            }
        }
    }
    found
}

pub fn db_view(profile: &DbProfile) -> DbProfileView {
    DbProfileView {
        id: profile.id.clone(),
        name: profile.name.clone(),
        kind: profile.kind.clone(),
        dsn_hint: dsn_hint(&profile.dsn),
        read_only: profile.read_only,
        enabled: profile.enabled,
        created_at: profile.created_at.clone(),
    }
}

fn list_views(state: &AppState) -> Vec<DbProfileView> {
    state.vault_read(|v| Ok(v.db_profiles.iter().map(db_view).collect())).unwrap_or_default()
}

pub fn scan_environment(state: &AppState) -> EnvScanResult {
    let mut env_keys = Vec::new();
    for (var, provider_id, base_url) in AI_ENV {
        if let Ok(value) = std::env::var(var) {
            if !value.trim().is_empty() {
                env_keys.push(EnvVarInfo {
                    name: (*var).into(),
                    masked: mask_secret(&value),
                    source: "process environment".into(),
                    kind: "ai_key".into(),
                    provider_id: Some((*provider_id).into()),
                    base_url: Some((*base_url).into()),
                    source_ref: Some(format!("env:{var}:{provider_id}")),
                });
            }
        }
    }
    let mut databases = Vec::new();
    for (var, _kind) in DB_ENV {
        if let Ok(value) = std::env::var(var) {
            if !value.trim().is_empty() {
                let kind = infer_db_kind(var, &value);
                databases.push(EnvVarInfo {
                    name: (*var).into(),
                    masked: dsn_hint(&value),
                    source: "process environment".into(),
                    kind,
                    provider_id: None,
                    base_url: None,
                    source_ref: None,
                });
            }
        }
    }
    let active = state.active_workspace();
    let mut dirs = vec![state.download_dir()];
    if let Some(ws) = &active {
        dirs.insert(0, ws.clone());
    }
    let env_files = find_env_files(&dirs);
    let mut notes = Vec::new();
    if env_keys.is_empty() {
        notes.push("No AI provider API keys found in this process environment. Keys set in your Windows user environment are inherited when Fusion is launched from Explorer or a new terminal.".into());
    }
    if env_files.is_empty() {
        notes.push("No .env files found in the active folder or downloads folder. Attach or open a folder to detect .env files.".into());
    } else {
        notes.push(format!("Detected {} .env file(s). Variable values stay masked; import the ones you need into Connections or Database profiles.", env_files.len()));
    }
    EnvScanResult {
        scanned_at: now_iso(),
        cli: scan_clis(state),
        env_keys,
        databases,
        env_files,
        db_profiles: list_views(state),
        local_ai: scan_local_ai(),
        notes,
    }
}

fn normalize_kind(kind: &str) -> String {
    match kind.trim().to_ascii_lowercase().as_str() {
        "postgres" | "postgresql" | "pg" => "postgres".into(),
        "supabase" => "supabase".into(),
        "mysql" | "mariadb" => "mysql".into(),
        "sqlite" | "sqlite3" => "sqlite".into(),
        "mongodb" | "mongo" => "mongodb".into(),
        "redis" => "redis".into(),
        "mssql" | "sqlserver" | "sql-server" => "mssql".into(),
        _ => "other".into(),
    }
}

fn save_db_profile_inner(state: &AppState, input: DbProfileInput) -> Result<DbProfileView, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("Give the database connection a name.".into());
    }
    let kind = normalize_kind(&input.kind);
    let now = now_iso();
    let actor = state.actor();
    state.vault_write(|vault, _| {
        if let Some(id) = input.id.as_ref().filter(|s| !s.trim().is_empty()) {
            let profile = vault.db_profiles.iter_mut().find(|p| &p.id == id).ok_or_else(|| anyhow!("Database profile not found."))?;
            profile.name = name.clone();
            profile.kind = kind.clone();
            if let Some(dsn) = input.dsn.as_ref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
                profile.dsn = dsn.to_string();
            }
            if let Some(ro) = input.read_only { profile.read_only = ro; }
            if let Some(en) = input.enabled { profile.enabled = en; }
            let view = db_view(profile);
            push_activity(vault, "database", &format!("Database profile updated: {name}"), &format!("{} · {} · {}", view.kind, view.dsn_hint, if view.read_only { "read-only" } else { "read/write" }), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(view)
        } else {
            let dsn = input.dsn.as_ref().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).ok_or_else(|| anyhow!("Paste the database connection string (DSN)."))?;
            let profile = DbProfile {
                id: new_id(),
                name: name.clone(),
                kind: kind.clone(),
                dsn,
                read_only: input.read_only.unwrap_or(true),
                enabled: input.enabled.unwrap_or(true),
                created_at: now.clone(),
            };
            let view = db_view(&profile);
            vault.db_profiles.push(profile);
            push_activity(vault, "database", &format!("Database profile connected: {name}"), &format!("{} · {} · {}", view.kind, view.dsn_hint, if view.read_only { "read-only" } else { "read/write" }), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(view)
        }
    })
}

#[tauri::command]
pub fn env_scan(state: State<'_, AppState>) -> EnvScanResult {
    scan_environment(&state)
}

/// Pull a (small) model into local Ollama so it can be connected as a local AI provider.
#[tauri::command]
pub fn pull_ollama_model(model: String) -> Result<String, String> {
    let model = model.trim().to_string();
    if model.is_empty() || model.len() > 80 || !model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-' | '/')) {
        return Err("Enter a valid Ollama model tag (for example llama3.2:1b or qwen2.5:1.5b).".into());
    }
    let exe = find_in_path(&["ollama.exe", "ollama"]).ok_or_else(|| "Ollama is not installed or not on PATH. Install it from https://ollama.com/download, then try again.".to_string())?;
    let args = vec!["pull".to_string(), model.clone()];
    let envs: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    let (code, stdout, stderr) = crate::opencode::run_capture(&exe, &args, &std::env::temp_dir(), &envs, Duration::from_secs(900)).map_err(|e| format!("{e:#}"))?;
    if code != 0 {
        return Err(format!("Ollama pull failed (exit {code}): {}", crate::util::truncate_chars(stderr.trim(), 400)));
    }
    let detail: String = stdout.lines().rev().take(3).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join(" · ");
    Ok(format!("Pulled {model} into Ollama. {detail}"))
}

#[tauri::command]
pub fn list_db_profiles(state: State<'_, AppState>) -> Result<Vec<DbProfileView>, String> {
    state.vault_read(|v| Ok(v.db_profiles.iter().map(db_view).collect()))
}

#[tauri::command]
pub fn save_db_profile(state: State<'_, AppState>, input: DbProfileInput) -> Result<DbProfileView, String> {
    save_db_profile_inner(&state, input)
}

#[tauri::command]
pub fn delete_db_profile(state: State<'_, AppState>, id: String) -> Result<Vec<DbProfileView>, String> {
    state.vault_write(|vault, _| {
        vault.db_profiles.retain(|p| p.id != id);
        Ok(vault.db_profiles.iter().map(db_view).collect())
    })
}

#[tauri::command]
pub fn toggle_db_profile(state: State<'_, AppState>, id: String, enabled: bool) -> Result<DbProfileView, String> {
    state.vault_write(|vault, _| {
        let profile = vault.db_profiles.iter_mut().find(|p| p.id == id).ok_or_else(|| anyhow!("Database profile not found."))?;
        profile.enabled = enabled;
        Ok(db_view(profile))
    })
}

#[tauri::command]
pub fn import_env_db(state: State<'_, AppState>, env_var: String, name: String, kind: String) -> Result<DbProfileView, String> {
    let value = std::env::var(env_var.trim()).map_err(|_| format!("Environment variable {} is not set.", env_var.trim()))?;
    if value.trim().is_empty() {
        return Err(format!("Environment variable {} is empty.", env_var.trim()));
    }
    save_db_profile_inner(&state, DbProfileInput {
        id: None,
        name: if name.trim().is_empty() { env_var.clone() } else { name },
        kind,
        dsn: Some(value),
        read_only: Some(true),
        enabled: Some(true),
    })
}

fn parse_host_port(dsn: &str, default_port: u16) -> Option<(String, u16)> {
    let after = dsn.split_once("://")?.1;
    let authority = after.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    if host_port.is_empty() { return None; }
    if let Some(stripped) = host_port.strip_prefix('[') {
        let (host, rest) = stripped.split_once(']')?;
        let port = rest.strip_prefix(':').and_then(|p| p.parse::<u16>().ok()).unwrap_or(default_port);
        return Some((host.to_string(), port));
    }
    if let Some((host, port)) = host_port.rsplit_once(':') {
        if let Ok(p) = port.parse::<u16>() {
            return Some((host.to_string(), p));
        }
    }
    Some((host_port.to_string(), default_port))
}

#[tauri::command]
pub fn test_db_profile(state: State<'_, AppState>, id: String) -> DbTestResult {
    let profile = state.vault_read(|v| v.db_profiles.iter().find(|p| p.id == id).cloned().ok_or_else(|| anyhow!("Database profile not found.")));
    let profile = match profile {
        Ok(p) => p,
        Err(err) => return DbTestResult { ok: false, message: err, latency_ms: 0 },
    };
    let started = Instant::now();
    if profile.kind == "sqlite" {
        let raw = profile.dsn.trim().trim_start_matches("sqlite://").trim_start_matches("sqlite:").trim_start_matches("file:").split('?').next().unwrap_or("").trim();
        let path = Path::new(raw);
        let exists = path.is_file();
        return DbTestResult {
            ok: exists,
            message: if exists { format!("SQLite file found: {}", display_path(path)) } else { format!("SQLite file not found: {raw}") },
            latency_ms: started.elapsed().as_millis() as u64,
        };
    }
    let default_port = match profile.kind.as_str() {
        "postgres" | "supabase" => 5432,
        "mysql" => 3306,
        "mongodb" => 27017,
        "redis" => 6379,
        "mssql" => 1433,
        _ => 0,
    };
    if default_port == 0 {
        return DbTestResult { ok: false, message: "No built-in connectivity probe for this database kind — use the CLI tools or a driver directly.".into(), latency_ms: 0 };
    }
    let Some((host, port)) = parse_host_port(&profile.dsn, default_port) else {
        return DbTestResult { ok: false, message: "Could not parse host and port from this DSN. Expected scheme://user:pass@host:port/database.".into(), latency_ms: 0 };
    };
    let addr = match (host.as_str(), port).to_socket_addrs().ok().and_then(|mut it| it.next()) {
        Some(a) => a,
        None => return DbTestResult { ok: false, message: format!("Could not resolve {host}:{port}."), latency_ms: started.elapsed().as_millis() as u64 },
    };
    match TcpStream::connect_timeout(&addr, Duration::from_secs(3)) {
        Ok(_) => DbTestResult { ok: true, message: format!("Reachable at {host}:{port}. Credentials are stored encrypted in the vault and passed only to agent runs."), latency_ms: started.elapsed().as_millis() as u64 },
        Err(err) => DbTestResult { ok: false, message: format!("Could not reach {host}:{port} — {err}"), latency_ms: started.elapsed().as_millis() as u64 },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dsn_hints_never_expose_passwords() {
        let hint = dsn_hint("postgres://admin:supersecret@db.example.com:5432/app?sslmode=require");
        assert!(hint.contains("admin:***@db.example.com:5432"));
        assert!(!hint.contains("supersecret"));
        let hint2 = dsn_hint("postgresql://user:pw@localhost/mydb");
        assert!(!hint2.contains("pw@"));
        assert_eq!(dsn_hint("sqlite:///tmp/test.db"), "sqlite:///tmp/test.db");
    }

    #[test]
    fn parses_hosts_and_ports() {
        assert_eq!(parse_host_port("postgres://u:p@db.example.com:6543/app", 5432), Some(("db.example.com".into(), 6543)));
        assert_eq!(parse_host_port("postgres://u:p@db.example.com/app", 5432), Some(("db.example.com".into(), 5432)));
        assert_eq!(parse_host_port("postgres://u:p@[::1]:5433/app", 5432), Some(("::1".into(), 5433)));
    }

    #[test]
    fn env_slug_is_safe_for_env_names() {
        assert_eq!(env_slug("Client DB (prod)"), "CLIENT_DB_PROD");
        assert_eq!(env_slug("  "), "");
    }
}
