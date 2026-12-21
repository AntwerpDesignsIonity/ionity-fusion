// SPDX-License-Identifier: LicenseRef-CP-ionity
//! CP-ionity CLI Providers: HTTPS-only authentication for major cloud, DevOps, DNS and
//! package-registry CLIs. Vendor CLIs handle their own OAuth/device login where available; for
//! providers without a usable CLI OAuth flow (for example GoDaddy) token credentials are validated
//! over HTTPS against an allowlisted endpoint and stored encrypted in the vault. Credentials are
//! exposed to Agent runs only as environment variables and are never printed, prompted or logged.
use crate::models::*;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, truncate_chars};
use anyhow::{anyhow, Result};
use regex::Regex;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;

pub struct PendingCliLogin {
    pub child: Child,
    pub output: Arc<Mutex<String>>,
    pub provider_id: String,
    pub started_at: Instant,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum AuthSupport {
    CliOnly,
    CliOrToken,
    TokenOnly,
}

#[derive(Clone)]
struct ProviderDef {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    logo: &'static str,
    cli: &'static [&'static str],
    status_args: &'static [&'static str],
    login_args: Option<&'static [&'static str]>,
    auth: AuthSupport,
    token_label: &'static str,
    token_placeholder: &'static str,
    token_help: &'static str,
    token_env_names: &'static [&'static str],
    docs_url: &'static str,
    notes: &'static str,
}

const PROVIDERS: &[ProviderDef] = &[
    ProviderDef {
        id: "github", name: "GitHub", category: "Code & DevOps", logo: "github",
        cli: &["gh.exe", "gh"], status_args: &["auth", "status"],
        login_args: Some(&["auth", "login", "--web", "--git-protocol", "https", "--hostname", "github.com"]),
        auth: AuthSupport::CliOrToken,
        token_label: "Personal access token", token_placeholder: "ghp_… or github_pat_…",
        token_help: "Validated over HTTPS against api.github.com/user, then injected as GH_TOKEN and GITHUB_TOKEN for Agent runs.",
        token_env_names: &["GH_TOKEN", "GITHUB_TOKEN"], docs_url: "https://cli.github.com/",
        notes: "Browser OAuth through the official GitHub CLI, or a fine-grained personal access token.",
    },
    ProviderDef {
        id: "google", name: "Google Cloud", category: "Cloud & hosting", logo: "googlecloud",
        cli: &["gcloud.exe", "gcloud.cmd", "gcloud"], status_args: &["auth", "list", "--filter=status:ACTIVE", "--format=value(account)"],
        login_args: Some(&["auth", "login", "--brief"]), auth: AuthSupport::CliOnly,
        token_label: "", token_placeholder: "", token_help: "", token_env_names: &[],
        docs_url: "https://cloud.google.com/sdk/docs/install",
        notes: "Opens Google's HTTPS OAuth consent in your browser via gcloud. For local ADC apps also run: gcloud auth application-default login.",
    },
    ProviderDef {
        id: "azure", name: "Microsoft Azure", category: "Cloud & hosting", logo: "microsoftazure",
        cli: &["az.cmd", "az.exe", "az", "az.bat"], status_args: &["account", "show", "--query", "user.name", "-o", "tsv"],
        login_args: Some(&["login", "--use-device-code"]), auth: AuthSupport::CliOnly,
        token_label: "", token_placeholder: "", token_help: "", token_env_names: &[],
        docs_url: "https://learn.microsoft.com/cli/azure/install-azure-cli",
        notes: "Device-code or browser sign-in over HTTPS through the official Azure CLI.",
    },
    ProviderDef {
        id: "cloudflare", name: "Cloudflare", category: "Cloud & hosting", logo: "cloudflare",
        cli: &["wrangler.cmd", "wrangler.exe", "wrangler"], status_args: &["whoami"],
        login_args: Some(&["login"]), auth: AuthSupport::CliOrToken,
        token_label: "API token", token_placeholder: "Cloudflare API token",
        token_help: "Validated over HTTPS against /user/tokens/verify, then injected as CLOUDFLARE_API_TOKEN for Agent runs.",
        token_env_names: &["CLOUDFLARE_API_TOKEN"], docs_url: "https://developers.cloudflare.com/workers/wrangler/",
        notes: "Wrangler OAuth in the browser, or an API token with the scopes you need.",
    },
    ProviderDef {
        id: "godaddy", name: "GoDaddy", category: "DNS & domains", logo: "godaddy",
        cli: &["godaddy.exe", "godaddy"], status_args: &[],
        login_args: None, auth: AuthSupport::TokenOnly,
        token_label: "API key : secret", token_placeholder: "KEY:SECRET",
        token_help: "GoDaddy has no official interactive CLI login: paste API key and secret as KEY:SECRET. Validated over HTTPS against api.godaddy.com and injected as GODADDY_API_KEY / GODADDY_API_SECRET.",
        token_env_names: &["GODADDY_API_KEY", "GODADDY_API_SECRET"], docs_url: "https://developer.godaddy.com/keys",
        notes: "HTTPS API-token provider (GoDaddy limits public API access by account allowlist).",
    },
    ProviderDef {
        id: "aws", name: "Amazon Web Services", category: "Cloud & hosting", logo: "amazonaws",
        cli: &["aws.exe", "aws"], status_args: &["sts", "get-caller-identity", "--query", "Arn", "--output", "text"],
        login_args: None, auth: AuthSupport::CliOrToken,
        token_label: "Access key : secret [: region]", token_placeholder: "AKIA…:SECRET:af-south-1",
        token_help: "Validated through the AWS CLI over HTTPS (aws sts get-caller-identity), then injected as AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / AWS_REGION.",
        token_env_names: &["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION"], docs_url: "https://docs.aws.amazon.com/cli/",
        notes: "Detects existing AWS CLI / SSO profiles; access keys can be added for Agent runs.",
    },
    ProviderDef {
        id: "gitlab", name: "GitLab", category: "Code & DevOps", logo: "gitlab",
        cli: &["glab.exe", "glab"], status_args: &["auth", "status"],
        login_args: None, auth: AuthSupport::CliOrToken,
        token_label: "Personal access token", token_placeholder: "glpat-…",
        token_help: "Validated over HTTPS against gitlab.com/api/v4/user, then injected as GITLAB_TOKEN.",
        token_env_names: &["GITLAB_TOKEN"], docs_url: "https://docs.gitlab.com/cli/",
        notes: "Detects glab login; API token enables Agent runs on this PC.",
    },
    ProviderDef {
        id: "digitalocean", name: "DigitalOcean", category: "Cloud & hosting", logo: "digitalocean",
        cli: &["doctl.exe", "doctl"], status_args: &["account", "get"],
        login_args: None, auth: AuthSupport::CliOrToken,
        token_label: "API token", token_placeholder: "dop_v1_…",
        token_help: "Validated over HTTPS against api.digitalocean.com/v2/account, then injected as DIGITALOCEAN_ACCESS_TOKEN.",
        token_env_names: &["DIGITALOCEAN_ACCESS_TOKEN"], docs_url: "https://docs.digitalocean.com/reference/doctl/",
        notes: "Detects doctl login or uses an API token.",
    },
    ProviderDef {
        id: "vercel", name: "Vercel", category: "Cloud & hosting", logo: "vercel",
        cli: &["vercel.cmd", "vercel.exe", "vercel"], status_args: &["whoami"],
        login_args: Some(&["login"]), auth: AuthSupport::CliOrToken,
        token_label: "Access token", token_placeholder: "Vercel token",
        token_help: "Validated over HTTPS against api.vercel.com/v2/user, then injected as VERCEL_TOKEN.",
        token_env_names: &["VERCEL_TOKEN"], docs_url: "https://vercel.com/docs/cli",
        notes: "Browser login through the Vercel CLI, or an access token.",
    },
    ProviderDef {
        id: "netlify", name: "Netlify", category: "Cloud & hosting", logo: "netlify",
        cli: &["netlify.cmd", "netlify.exe", "netlify"], status_args: &["status"],
        login_args: Some(&["login"]), auth: AuthSupport::CliOrToken,
        token_label: "Personal access token", token_placeholder: "nfp_…",
        token_help: "Validated over HTTPS against api.netlify.com/api/v1/user, then injected as NETLIFY_AUTH_TOKEN.",
        token_env_names: &["NETLIFY_AUTH_TOKEN"], docs_url: "https://docs.netlify.com/cli/get-started/",
        notes: "Browser login through the Netlify CLI, or a token.",
    },
    ProviderDef {
        id: "firebase", name: "Firebase", category: "Data & BaaS", logo: "firebase",
        cli: &["firebase.cmd", "firebase.exe", "firebase"], status_args: &["login:list"],
        login_args: Some(&["login"]), auth: AuthSupport::CliOnly,
        token_label: "", token_placeholder: "", token_help: "", token_env_names: &[],
        docs_url: "https://firebase.google.com/docs/cli",
        notes: "Opens Google OAuth in the browser through the Firebase CLI.",
    },
    ProviderDef {
        id: "supabase", name: "Supabase", category: "Data & BaaS", logo: "supabase",
        cli: &["supabase.cmd", "supabase.exe", "supabase"], status_args: &["projects", "list"],
        login_args: None, auth: AuthSupport::CliOrToken,
        token_label: "Access token", token_placeholder: "sbp_…",
        token_help: "Validated over HTTPS against api.supabase.com/v1/projects, then injected as SUPABASE_ACCESS_TOKEN.",
        token_env_names: &["SUPABASE_ACCESS_TOKEN"], docs_url: "https://supabase.com/docs/reference/cli",
        notes: "Detects Supabase CLI login or stores an access token.",
    },
    ProviderDef {
        id: "docker", name: "Docker", category: "Containers", logo: "docker",
        cli: &["docker.exe", "docker"], status_args: &["info", "--format", "{{.ServerVersion}}"],
        login_args: None, auth: AuthSupport::CliOnly,
        token_label: "", token_placeholder: "", token_help: "", token_env_names: &[],
        docs_url: "https://docs.docker.com/engine/security/",
        notes: "Green when the Docker daemon is reachable. Sign in with docker login in a terminal to use private registries.",
    },
    ProviderDef {
        id: "npm", name: "npm Registry", category: "Package registries", logo: "npm",
        cli: &["npm.cmd", "npm.exe", "npm"], status_args: &["whoami"],
        login_args: Some(&["login", "--auth-type=web"]), auth: AuthSupport::CliOrToken,
        token_label: "Access token", token_placeholder: "npm_…",
        token_help: "Validated over HTTPS against registry.npmjs.org/-/whoami, then injected as NPM_TOKEN and NODE_AUTH_TOKEN.",
        token_env_names: &["NPM_TOKEN", "NODE_AUTH_TOKEN"], docs_url: "https://docs.npmjs.com/cli/",
        notes: "Web login through npm, or a granular/classic access token.",
    },
];

fn def_for(provider_id: &str) -> Option<&'static ProviderDef> {
    PROVIDERS.iter().find(|p| p.id == provider_id)
}

pub fn is_safe_provider(provider_id: &str) -> bool {
    def_for(provider_id).is_some()
}

fn is_safe_https_url(url: &str) -> bool {
    let lower = url.trim().to_lowercase();
    if !lower.starts_with("https://") {
        return false;
    }
    let host = lower.trim_start_matches("https://").split(['/', '?', '#']).next().unwrap_or("");
    matches!(
        host,
        "api.github.com"
            | "api.cloudflare.com"
            | "api.godaddy.com"
            | "gitlab.com"
            | "api.digitalocean.com"
            | "api.vercel.com"
            | "api.netlify.com"
            | "api.supabase.com"
            | "registry.npmjs.org"
    )
}

fn mask_secret(value: &str) -> String {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.len() <= 8 {
        return "••••".into();
    }
    format!("{}…{}", &trimmed[..3], &trimmed[trimmed.len() - 3..])
}

/// Remove token-like values from CLI output before showing it in the UI.
pub fn redact_output(text: &str) -> String {
    let mut out = text.to_string();
    let patterns = [
        (r"(?i)gh[pousr]_[A-Za-z0-9_]{8,}", "[redacted-token]"),
        (r"(?i)github_pat_[A-Za-z0-9_]{10,}", "[redacted-token]"),
        (r"(?i)glpat-[A-Za-z0-9_\-]{8,}", "[redacted-token]"),
        (r"(?i)sk-[A-Za-z0-9_\-]{8,}", "[redacted-key]"),
        (r"(?i)AIza[0-9A-Za-z_\-]{16,}", "[redacted-key]"),
        (r"(?i)Bearer\s+[A-Za-z0-9._\-]{12,}", "Bearer [redacted-token]"),
    ];
    for (pattern, replacement) in patterns {
        if let Ok(re) = Regex::new(pattern) {
            out = re.replace_all(&out, replacement).to_string();
        }
    }
    out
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

fn is_cmd_script(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat")).unwrap_or(false)
}

fn run_program(program: &Path, args: &[&str], envs: &BTreeMap<String, String>, timeout: Duration) -> Option<(i32, String, String)> {
    let mut command = if cfg!(windows) && is_cmd_script(program) {
        let mut c = Command::new("cmd.exe");
        let mut line = format!("\"{}\"", program.display());
        for a in args {
            line.push(' ');
            if a.contains(' ') || a.contains('"') || a.contains('&') {
                line.push('"');
                line.push_str(&a.replace('"', "\\\""));
                line.push('"');
            } else {
                line.push_str(a);
            }
        }
        c.args(["/C", &line]);
        c
    } else {
        let mut c = Command::new(program);
        c.args(args);
        c
    };
    command.current_dir(std::env::temp_dir());
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for (k, v) in envs {
        command.env(k, v);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let mut stderr = child.stderr.take()?;
    let out_h = thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).to_string()
    });
    let err_h = thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).to_string()
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    break None;
                }
                thread::sleep(Duration::from_millis(60));
            }
            Err(_) => break None,
        }
    };
    let out = out_h.join().unwrap_or_default();
    let err = err_h.join().unwrap_or_default();
    status.map(|s| (s.code().unwrap_or(-1), out, err))
}

struct CliProbe {
    installed: bool,
    path: String,
    cli_authenticated: bool,
    account: String,
    detail: String,
}

fn probe_cli(def: &ProviderDef) -> CliProbe {
    let Some(program) = find_in_path(def.cli) else {
        return CliProbe { installed: false, path: String::new(), cli_authenticated: false, account: String::new(), detail: format!("{} CLI not found on PATH", def.name) };
    };
    let path = display_path(&program);
    if def.status_args.is_empty() {
        return CliProbe { installed: true, path, cli_authenticated: false, account: String::new(), detail: "CLI found — use HTTPS token to connect".into() };
    }
    match run_program(&program, def.status_args, &BTreeMap::new(), Duration::from_secs(6)) {
        Some((0, out, _err)) => {
            let account = redact_output(out.trim().lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim()).to_string();
            CliProbe { installed: true, path, cli_authenticated: true, account: truncate_chars(&account, 80), detail: "CLI session active".into() }
        }
        Some((code, out, err)) => {
            let detail = if !err.trim().is_empty() { err.trim() } else { out.trim() };
            CliProbe { installed: true, path, cli_authenticated: false, account: String::new(), detail: format!("CLI found — not signed in (exit {code}). {}", truncate_chars(&redact_output(detail), 120)) }
        }
        None => CliProbe { installed: true, path, cli_authenticated: false, account: String::new(), detail: "CLI found — sign-in status timed out; try CLI login or token".into() },
    }
}

fn view_connection(conn: &CliProviderConnection) -> CliProviderConnectionView {
    CliProviderConnectionView {
        id: conn.id.clone(),
        provider_id: conn.provider_id.clone(),
        auth_kind: conn.auth_kind.clone(),
        account: conn.account.clone(),
        token_hint: conn.token_hint.clone(),
        env_names: conn.env.keys().cloned().collect(),
        validated: conn.validated,
        updated_at: conn.updated_at.clone(),
        last_checked: conn.last_checked.clone(),
    }
}

pub fn env_for_runs(state: &AppState) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    if let Ok(vault) = state.vault_read(|v| Ok(v.cli_providers.clone())) {
        for conn in vault.iter().filter(|c| c.validated) {
            for (k, v) in &conn.env {
                if !k.trim().is_empty() && !v.trim().is_empty() {
                    out.insert(k.clone(), v.clone());
                }
            }
        }
    }
    out
}

fn validate_http(url: &str, headers: &[(&str, &str)]) -> Result<String, String> {
    if !is_safe_https_url(url) {
        return Err("Blocked non-HTTPS or non-allowlisted validation URL.".into());
    }
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(6)).timeout(Duration::from_secs(15)).build();
    let mut request = agent.get(url);
    for (k, v) in headers {
        request = request.set(k, v);
    }
    match request.call() {
        Ok(resp) => {
            let text = resp.into_string().unwrap_or_default();
            let account = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|v| {
                    v.get("login").or_else(|| v.get("email")).or_else(|| v.get("name")).or_else(|| v.pointer("/result/id")).or_else(|| v.pointer("/user/email")).or_else(|| v.pointer("/account/email"))
                        .and_then(|x| x.as_str().map(String::from))
                })
                .unwrap_or_else(|| "Verified over HTTPS".into());
            Ok(account)
        }
        Err(ureq::Error::Status(code, _)) => Err(format!("Provider rejected the credential (HTTP {code}). Check scopes or token validity.")),
        Err(err) => Err(format!("Could not reach provider over HTTPS: {err}")),
    }
}

/// Validate a token (or combined provider secret) over HTTPS / provider CLI and derive env vars.
fn validate_token(def: &ProviderDef, token: &str) -> Result<(String, BTreeMap<String, String>), String> {
    let token = token.trim();
    if token.is_empty() {
        return Err("Paste a token or key first.".into());
    }
    let mut env = BTreeMap::new();
    let account;
    match def.id {
        "github" => {
            let acc = validate_http("https://api.github.com/user", &[("Authorization", &format!("Bearer {token}")), ("User-Agent", "ionity-fusion"), ("Accept", "application/vnd.github+json")])?;
            env.insert("GH_TOKEN".into(), token.into());
            env.insert("GITHUB_TOKEN".into(), token.into());
            account = acc;
        }
        "cloudflare" => {
            let acc = validate_http("https://api.cloudflare.com/client/v4/user/tokens/verify", &[("Authorization", &format!("Bearer {token}"))])?;
            env.insert("CLOUDFLARE_API_TOKEN".into(), token.into());
            account = acc;
        }
        "godaddy" => {
            let (key, secret) = token.split_once(':').ok_or_else(|| "Paste GoDaddy credentials as KEY:SECRET.".to_string())?;
            let key = key.trim();
            let secret = secret.trim();
            if key.is_empty() || secret.is_empty() {
                return Err("Both GoDaddy API key and secret are required (KEY:SECRET).".into());
            }
            let auth = format!("sso-key {key}:{secret}");
            let acc = validate_http("https://api.godaddy.com/v1/domains?limit=1", &[("Authorization", &auth)])?;
            env.insert("GODADDY_API_KEY".into(), key.into());
            env.insert("GODADDY_API_SECRET".into(), secret.into());
            account = acc;
        }
        "gitlab" => {
            let acc = validate_http("https://gitlab.com/api/v4/user", &[("Authorization", &format!("Bearer {token}"))])?;
            env.insert("GITLAB_TOKEN".into(), token.into());
            account = acc;
        }
        "digitalocean" => {
            let acc = validate_http("https://api.digitalocean.com/v2/account", &[("Authorization", &format!("Bearer {token}"))])?;
            env.insert("DIGITALOCEAN_ACCESS_TOKEN".into(), token.into());
            account = acc;
        }
        "vercel" => {
            let acc = validate_http("https://api.vercel.com/v2/user", &[("Authorization", &format!("Bearer {token}"))])?;
            env.insert("VERCEL_TOKEN".into(), token.into());
            account = acc;
        }
        "netlify" => {
            let acc = validate_http("https://api.netlify.com/api/v1/user", &[("Authorization", &format!("Bearer {token}"))])?;
            env.insert("NETLIFY_AUTH_TOKEN".into(), token.into());
            account = acc;
        }
        "supabase" => {
            let acc = validate_http("https://api.supabase.com/v1/projects", &[("Authorization", &format!("Bearer {token}"))])?;
            env.insert("SUPABASE_ACCESS_TOKEN".into(), token.into());
            account = acc;
        }
        "npm" => {
            let acc = validate_http("https://registry.npmjs.org/-/whoami", &[("Authorization", &format!("Bearer {token}"))])?;
            env.insert("NPM_TOKEN".into(), token.into());
            env.insert("NODE_AUTH_TOKEN".into(), token.into());
            account = acc;
        }
        "aws" => {
            let parts: Vec<&str> = token.split(':').map(|s| s.trim()).collect();
            if parts.len() < 2 || parts[0].is_empty() || parts[1].is_empty() {
                return Err("Paste AWS credentials as ACCESS_KEY_ID:SECRET_ACCESS_KEY[:REGION].".into());
            }
            let program = find_in_path(def.cli).ok_or_else(|| "AWS CLI is not installed; install it to validate access keys over HTTPS.".to_string())?;
            env.insert("AWS_ACCESS_KEY_ID".into(), parts[0].into());
            env.insert("AWS_SECRET_ACCESS_KEY".into(), parts[1].into());
            if parts.len() >= 3 && !parts[2].is_empty() {
                env.insert("AWS_REGION".into(), parts[2].into());
            }
            match run_program(&program, &["sts", "get-caller-identity", "--query", "Arn", "--output", "text"], &env, Duration::from_secs(15)) {
                Some((0, out, _)) => account = redact_output(out.trim()).to_string(),
                Some((code, _out, err)) => return Err(format!("AWS rejected the credentials (exit {code}): {}", truncate_chars(&redact_output(err.trim()), 180))),
                None => return Err("AWS credential validation timed out.".into()),
            }
        }
        other => return Err(format!("Token authentication is not supported for {other}.")),
    }
    Ok((account, env))
}

pub fn list_statuses(state: &AppState) -> Vec<CliProviderStatusView> {
    let connections: Vec<CliProviderConnection> = state.vault_read(|v| Ok(v.cli_providers.clone())).unwrap_or_default();
    let pending_ids: Vec<String> = state.cli_logins.lock().map(|m| m.keys().cloned().collect()).unwrap_or_default();
    // Probe installed CLIs in parallel so the tab opens quickly even when several CLIs are slow.
    let handles: Vec<_> = PROVIDERS.iter().map(|def| thread::spawn(move || probe_cli(def))).collect();
    let probes: Vec<CliProbe> = handles.into_iter().map(|h| h.join().unwrap_or(CliProbe { installed: false, path: String::new(), cli_authenticated: false, account: String::new(), detail: "Probe failed".into() })).collect();
    let now = now_iso();
    let mut out = Vec::new();
    for (def, probe) in PROVIDERS.iter().zip(probes.into_iter()) {
        let conn = connections.iter().find(|c| c.provider_id == def.id);
        let token_connected = conn.map(|c| c.validated && !c.env.is_empty()).unwrap_or(false);
        let login_running = pending_ids.iter().any(|id| id == def.id);
        let can_token = !matches!(def.auth, AuthSupport::CliOnly);
        let can_cli = !matches!(def.auth, AuthSupport::TokenOnly);
        let (state_color, label, message) = if token_connected {
            ("green", "Connected (token)", format!("Secure token saved in the encrypted vault and injected only into Agent runs as {}.", conn.map(|c| c.env.keys().cloned().collect::<Vec<_>>().join(", ")).unwrap_or_default()))
        } else if login_running {
            ("orange", "Login in progress", "Complete the HTTPS sign-in in your browser (or with the device code shown).".into())
        } else if can_cli && probe.cli_authenticated {
            ("green", "Connected (CLI)", format!("{} is signed in{} and available to Agent runs.", def.name, if probe.account.is_empty() { String::new() } else { format!(" as {}", probe.account) }))
        } else if can_cli && probe.installed {
            ("orange", "Sign-in needed", format!("{} found at {}. Connect via HTTPS browser/device login{} or save a token.", def.name, probe.path, if can_token { "" } else { "" }))
        } else if !can_cli {
            ("red", "Not connected", format!("Add your {} credentials over HTTPS to connect this provider for Agent runs.", def.name))
        } else if can_token {
            ("red", "CLI not installed", format!("{} CLI was not found on PATH. Install it, or connect with an HTTPS token instead.", def.name))
        } else {
            ("red", "CLI not installed", format!("{} CLI was not found on PATH. Install it and press Refresh.", def.name))
        };
        out.push(CliProviderStatusView {
            id: def.id.into(),
            name: def.name.into(),
            category: def.category.into(),
            logo: def.logo.into(),
            cli_names: def.cli.iter().map(|s| s.to_string()).collect(),
            cli_installed: probe.installed,
            cli_path: probe.path,
            cli_authenticated: probe.cli_authenticated,
            account: conn.map(|c| c.account.clone()).filter(|s| !s.is_empty()).unwrap_or(probe.account),
            token_configured: conn.is_some(),
            token_hint: conn.map(|c| c.token_hint.clone()).unwrap_or_default(),
            env_names: conn.map(|c| c.env.keys().cloned().collect()).unwrap_or_default(),
            state: state_color.into(),
            status_label: label.into(),
            message,
            https_only: true,
            can_cli,
            can_login: def.login_args.is_some(),
            can_token,
            token_label: def.token_label.into(),
            token_placeholder: def.token_placeholder.into(),
            token_help: def.token_help.into(),
            token_env_names: def.token_env_names.iter().map(|s| s.to_string()).collect(),
            docs_url: def.docs_url.into(),
            notes: def.notes.into(),
            login_running,
            last_checked: conn.and_then(|c| c.last_checked.clone()).or_else(|| Some(now.clone())),
        });
    }
    out
}

#[tauri::command]
pub fn cli_providers_list(state: State<'_, AppState>) -> Vec<CliProviderStatusView> {
    list_statuses(&state)
}

#[tauri::command]
pub fn cli_provider_connections(state: State<'_, AppState>) -> Vec<CliProviderConnectionView> {
    state.vault_read(|v| Ok(v.cli_providers.iter().map(view_connection).collect())).unwrap_or_default()
}

#[tauri::command]
pub fn cli_provider_save_token(state: State<'_, AppState>, provider_id: String, token: String) -> Result<CliProviderStatusView, String> {
    let def = def_for(&provider_id).ok_or_else(|| "Unknown CLI provider.".to_string())?;
    if matches!(def.auth, AuthSupport::CliOnly) {
        return Err(format!("{} uses its own HTTPS CLI login; tokens are not supported for this provider.", def.name));
    }
    let (account, env) = validate_token(def, &token)?;
    let hint = if provider_id == "godaddy" {
        let key = token.split(':').next().unwrap_or("");
        mask_secret(key)
    } else {
        mask_secret(token.trim())
    };
    let now = now_iso();
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    state
        .vault_write(|vault, _| {
            if let Some(existing) = vault.cli_providers.iter_mut().find(|c| c.provider_id == provider_id) {
                existing.auth_kind = "token".into();
                existing.account = account.clone();
                existing.token_hint = hint.clone();
                existing.env = env.clone();
                existing.validated = true;
                existing.updated_at = now.clone();
                existing.last_checked = Some(now.clone());
            } else {
                vault.cli_providers.push(CliProviderConnection {
                    id: new_id(),
                    provider_id: provider_id.clone(),
                    auth_kind: "token".into(),
                    account: account.clone(),
                    token_hint: hint.clone(),
                    env: env.clone(),
                    validated: true,
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    last_checked: Some(now.clone()),
                });
            }
            push_activity(vault, "cli", &format!("CLI provider connected: {}", def.name), &format!("HTTPS token validated · env vars: {}", env.keys().cloned().collect::<Vec<_>>().join(", ")), ws.as_deref(), Some(actor.clone()));
            Ok(())
        })
        .map_err(|e| e.to_string())?;
    Ok(list_statuses(&state).into_iter().find(|p| p.id == provider_id).unwrap_or_else(|| CliProviderStatusView::default()))
}

#[tauri::command]
pub fn cli_provider_disconnect(state: State<'_, AppState>, provider_id: String) -> Result<Vec<CliProviderStatusView>, String> {
    let def = def_for(&provider_id).ok_or_else(|| "Unknown CLI provider.".to_string())?;
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    if let Ok(mut logins) = state.cli_logins.lock() {
        if let Some(mut pending) = logins.remove(&provider_id) {
            let _ = pending.child.kill();
            let _ = pending.child.wait();
        }
    }
    state
        .vault_write(|vault, _| {
            let before = vault.cli_providers.len();
            vault.cli_providers.retain(|c| c.provider_id != provider_id);
            if vault.cli_providers.len() != before {
                push_activity(vault, "cli", &format!("CLI provider disconnected: {}", def.name), "Saved token removed from the encrypted vault. Vendor CLI sessions are managed by the CLI itself.", ws.as_deref(), Some(actor.clone()));
            }
            Ok(())
        })
        .map_err(|e| e.to_string())?;
    Ok(list_statuses(&state))
}

fn extract_login_hints(text: &str) -> (Option<String>, Option<String>) {
    let url = Regex::new(r#"https://[^\s"'<>]+"#).ok().and_then(|re| re.find(text).map(|m| m.as_str().trim_end_matches(['.', ',', ')']).to_string()));
    let code = Regex::new(r"(?i)\bcode\b[^A-Za-z0-9]{0,12}([A-Z0-9]{4,12}(?:-[A-Z0-9]{3,8})?)")
        .ok()
        .and_then(|re| re.captures(text).and_then(|c| c.get(1).map(|m| m.as_str().to_string())))
        .or_else(|| Regex::new(r"\b[A-Z0-9]{4}-[A-Z0-9]{4}\b").ok().and_then(|re| re.find(text).map(|m| m.as_str().to_string())));
    (url, code)
}

#[tauri::command]
pub fn cli_provider_login_start(state: State<'_, AppState>, provider_id: String) -> Result<CliLoginView, String> {
    let def = def_for(&provider_id).ok_or_else(|| "Unknown CLI provider.".to_string())?;
    let Some(login_args) = def.login_args else {
        return Err(format!("{} uses HTTPS token authentication on this PC. Save a token instead.", def.name));
    };
    let program = find_in_path(def.cli).ok_or_else(|| format!("{} CLI is not installed on PATH. Install it or use an HTTPS token.", def.name))?;
    if let Ok(mut logins) = state.cli_logins.lock() {
        if let Some(mut old) = logins.remove(&provider_id) {
            let _ = old.child.kill();
            let _ = old.child.wait();
        }
    }
    let build = |program: &Path| -> Command {
        if cfg!(windows) && is_cmd_script(program) {
            let mut c = Command::new("cmd.exe");
            let mut line = format!("\"{}\"", program.display());
            for a in login_args {
                line.push(' ');
                line.push_str(a);
            }
            c.args(["/C", &line]);
            c
        } else {
            let mut c = Command::new(program);
            c.args(login_args);
            c
        }
    };
    let mut command = build(&program);
    command.current_dir(std::env::temp_dir());
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn().map_err(|e| format!("Could not start {} login: {e}", def.name))?;
    let output = Arc::new(Mutex::new(String::new()));
    if let Some(stdout) = child.stdout.take() {
        let buf = output.clone();
        thread::spawn(move || {
            let mut reader = stdout;
            let mut chunk = [0u8; 1024];
            while let Ok(n) = reader.read(&mut chunk) {
                if n == 0 { break; }
                if let Ok(mut guard) = buf.lock() {
                    guard.push_str(&String::from_utf8_lossy(&chunk[..n]));
                    if guard.len() > 12000 {
                        let cut = guard.len() - 12000;
                        *guard = guard[cut..].to_string();
                    }
                }
            }
        });
    }
    if let Some(stderr) = child.stderr.take() {
        let buf = output.clone();
        thread::spawn(move || {
            let mut reader = stderr;
            let mut chunk = [0u8; 1024];
            while let Ok(n) = reader.read(&mut chunk) {
                if n == 0 { break; }
                if let Ok(mut guard) = buf.lock() {
                    guard.push_str(&String::from_utf8_lossy(&chunk[..n]));
                    if guard.len() > 12000 {
                        let cut = guard.len() - 12000;
                        *guard = guard[cut..].to_string();
                    }
                }
            }
        });
    }
    let view = CliLoginView { provider_id: provider_id.clone(), running: true, url: None, code: None, output_tail: String::new(), message: format!("{} login started over HTTPS. Complete it in your browser.", def.name) };
    if let Ok(mut logins) = state.cli_logins.lock() {
        logins.insert(provider_id, PendingCliLogin { child, output, provider_id: def.id.into(), started_at: Instant::now() });
    }
    Ok(view)
}

#[tauri::command]
pub fn cli_provider_login_poll(state: State<'_, AppState>, provider_id: String) -> CliLoginView {
    let Some(def) = def_for(&provider_id) else {
        return CliLoginView { provider_id, running: false, url: None, code: None, output_tail: String::new(), message: "Unknown provider.".into() };
    };
    let mut finished = false;
    let mut tail = String::new();
    let mut running = false;
    if let Ok(mut logins) = state.cli_logins.lock() {
        if let Some(pending) = logins.get_mut(&provider_id) {
            match pending.child.try_wait() {
                Ok(Some(status)) => {
                    finished = true;
                    running = false;
                    tail = pending.output.lock().map(|s| s.clone()).unwrap_or_default();
                    let _ = status;
                }
                Ok(None) => {
                    running = true;
                    tail = pending.output.lock().map(|s| s.clone()).unwrap_or_default();
                    if pending.started_at.elapsed() > Duration::from_secs(300) {
                        let _ = pending.child.kill();
                        let _ = pending.child.wait();
                        finished = true;
                        running = false;
                    }
                }
                Err(_) => { finished = true; running = false; }
            }
            if finished {
                logins.remove(&provider_id);
            }
        }
    }
    let clean_tail = truncate_chars(&redact_output(&tail), 600);
    let (url, code) = extract_login_hints(&clean_tail);
    let message = if finished { format!("Login process for {} finished. Click Refresh to check the connection.", def.name) } else if running { format!("Waiting for {} HTTPS sign-in in the browser…", def.name) } else { "No login is currently running. Press Connect to start.".into() };
    CliLoginView { provider_id, running, url, code, output_tail: clean_tail, message }
}

#[tauri::command]
pub fn cli_provider_login_cancel(state: State<'_, AppState>, provider_id: String) -> CliLoginView {
    if let Ok(mut logins) = state.cli_logins.lock() {
        if let Some(mut pending) = logins.remove(&provider_id) {
            let _ = pending.child.kill();
            let _ = pending.child.wait();
        }
    }
    CliLoginView { provider_id, running: false, url: None, code: None, output_tail: String::new(), message: "Login cancelled.".into() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn https_allowlist_blocks_unknown_and_plain_http() {
        assert!(is_safe_https_url("https://api.github.com/user"));
        assert!(is_safe_https_url("https://api.cloudflare.com/client/v4/user/tokens/verify"));
        assert!(!is_safe_https_url("http://api.github.com/user"));
        assert!(!is_safe_https_url("https://evil.example.com/user"));
        assert!(!is_safe_https_url("https://api.github.com.evil.example/user"));
    }

    #[test]
    fn redact_output_hides_tokens() {
        let raw = "token ghp_abcdefghijklmnopqrstuvwxyz123456 and github_pat_1234567890abcdef and Bearer abcdefghijklmnop1234";
        let clean = redact_output(raw);
        assert!(!clean.contains("ghp_abcdefghijklmnopqrstuvwxyz123456"));
        assert!(!clean.contains("github_pat_1234567890abcdef"));
        assert!(clean.contains("[redacted-token]"));
    }

    #[test]
    fn catalog_contains_requested_providers() {
        for id in ["google", "azure", "cloudflare", "godaddy", "github", "aws", "gitlab", "docker"] {
            assert!(def_for(id).is_some(), "missing provider {id}");
            assert!(is_safe_provider(id));
        }
        assert_eq!(PROVIDERS.iter().filter(|p| matches!(p.auth, AuthSupport::TokenOnly)).map(|p| p.id).collect::<Vec<_>>(), vec!["godaddy"]);
    }

    #[test]
    fn login_hint_parser_extracts_url_and_code() {
        let text = "Open the page https://microsoft.com/devicelogin and enter the code ABCD-EFGH to continue";
        let (url, code) = extract_login_hints(text);
        assert_eq!(url.as_deref(), Some("https://microsoft.com/devicelogin"));
        assert_eq!(code.as_deref(), Some("ABCD-EFGH"));
    }
}
