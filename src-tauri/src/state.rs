use crate::crypto::{open_vault, VaultCipher};
use crate::device_key;
use crate::models::*;
use crate::util::{display_path, new_id, now_iso, write_atomic};
use anyhow::{anyhow, Context, Result};
use rand::RngCore;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/// Random 256-bit secret used to encrypt the vault when passphrase login is OFF (device mode).
pub fn generate_device_secret() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub struct Session {
    pub cipher: Option<VaultCipher>,
    pub vault: Option<VaultData>,
    pub unlocked_at: Option<String>,
}

pub struct AppState {
    pub dir: PathBuf,
    pub resources_dir: PathBuf,
    pub settings: Mutex<Settings>,
    pub session: Mutex<Session>,
    pub mcp: Mutex<HashMap<String, crate::mcp::McpClient>>,
    /// Serialises workspace scans so a double click cannot index the same files twice.
    pub scan: Mutex<()>,
    /// Set at startup from command-line arguments (folder or .ai file opened from Explorer).
    pub pending_open: Mutex<Option<PendingOpen>>,
    /// True after an explicit Lock vault, so the next bootstrap does not immediately auto-unlock.
    pub device_unlock_blocked: AtomicBool,
    /// Dedicated persistent OpenCode engine server (speeds up repeated Chat turns).
    pub engine_server: Mutex<Option<crate::opencode::EngineServer>>,
    /// Running CLI Provider login processes (CLI-managed OAuth/device flows).
    pub cli_logins: Mutex<HashMap<String, crate::cliproviders::PendingCliLogin>>,
}

impl AppState {
    pub fn new(dir: PathBuf, resource_dir: PathBuf) -> Result<Self> {
        fs::create_dir_all(&dir).with_context(|| format!("create app data dir {}", dir.display()))?;
        fs::create_dir_all(dir.join("skills"))?;
        let resources_dir = find_resources(&resource_dir);
        let settings_path = dir.join("settings.json");
        let mut settings: Settings = if settings_path.exists() {
            fs::read_to_string(&settings_path)
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or_default()
        } else {
            Settings::default()
        };
        ensure_device_metadata(&mut settings);
        if let Err(err) = crate::skills::ensure_builtin_files(&resources_dir.join("skills"), &dir.join("skills")) {
            eprintln!("[ionity-fusion] builtin skills seed warning: {err:#}");
        }
        let state = Self {
            dir,
            resources_dir,
            settings: Mutex::new(settings.clone()),
            session: Mutex::new(Session { cipher: None, vault: None, unlocked_at: None }),
            mcp: Mutex::new(HashMap::new()),
            scan: Mutex::new(()),
            pending_open: Mutex::new(None),
            device_unlock_blocked: AtomicBool::new(false),
            engine_server: Mutex::new(None),
            cli_logins: Mutex::new(HashMap::new()),
        };
        state.save_settings(&settings)?;
        Ok(state)
    }

    pub fn settings_path(&self) -> PathBuf {
        self.dir.join("settings.json")
    }

    pub fn vault_path(&self) -> PathBuf {
        self.dir.join("fusion.vault")
    }

    pub fn skills_dir(&self) -> PathBuf {
        self.dir.join("skills")
    }

    /// Folder for Fusion-managed downloads/caches/exports. Defaults to <app data>/downloads.
    pub fn download_dir(&self) -> PathBuf {
        let configured = self.load_settings().download_dir.filter(|p| !p.trim().is_empty());
        let path = configured.map(PathBuf::from).unwrap_or_else(|| self.dir.join("downloads"));
        let _ = fs::create_dir_all(&path);
        path
    }

    /// Nested AI folder (RAG, ML, vectors, relations, telemetry, presets, documents).
    pub fn nest_root(&self) -> PathBuf {
        crate::nest::resolve_ai_dir(self)
    }

    /// Environment overrides for connector child processes so npm/npx and uv caches live in the chosen folder.
    pub fn connector_cache_env(&self) -> Vec<(String, String)> {
        let base = self.download_dir();
        let npm = base.join("npm-cache");
        let uv = base.join("uv-cache");
        let mcp_auth = base.join("mcp-auth");
        let _ = fs::create_dir_all(&npm);
        let _ = fs::create_dir_all(&uv);
        let _ = fs::create_dir_all(&mcp_auth);
        vec![
            ("npm_config_cache".into(), display_path(&npm)),
            ("NPM_CONFIG_CACHE".into(), display_path(&npm)),
            ("UV_CACHE_DIR".into(), display_path(&uv)),
            ("MCP_REMOTE_CONFIG_DIR".into(), display_path(&mcp_auth)),
        ]
    }

    pub fn load_settings(&self) -> Settings {
        self.settings.lock().map(|s| s.clone()).unwrap_or_default()
    }

    pub fn save_settings(&self, settings: &Settings) -> Result<()> {
        let bytes = serde_json::to_vec_pretty(settings)?;
        write_atomic(&self.settings_path(), &bytes)
    }

    /// Update settings in place and persist.
    pub fn update_settings(&self, f: impl FnOnce(&mut Settings)) -> Result<Settings> {
        let mut guard = self.settings.lock().map_err(|_| anyhow!("Settings lock poisoned"))?;
        f(&mut guard);
        let snapshot = guard.clone();
        self.save_settings(&snapshot)?;
        Ok(snapshot)
    }

    pub fn bootstrap(&self) -> Bootstrap {
        // One-time, best-effort: seed Ionity subdomain tooling connectors once the vault is unlocked
        // and keep the top-level roadmap.ionity file present in the active workspace.
        let _ = crate::mcp::ensure_ionity_tooling(self);
        let _ = crate::roadmap::ensure_active(self);
        let settings = self.load_settings();
        let vault_path = self.vault_path();
        let first_run = !vault_path.exists();
        let session = self.session.lock().ok();
        let unlocked = session.as_ref().and_then(|s| s.vault.as_ref());
        let has_api_key = unlocked.map(|v| !v.secrets.llm_api_key.is_empty()).unwrap_or(false);
        let skills_count = unlocked.map(|v| v.skills.len()).unwrap_or(0);
        let mcp_instances = unlocked.map(|v| v.mcp_instances.len()).unwrap_or(0);
        let memories = unlocked.map(|v| v.memories.len()).unwrap_or(0);
        let chunks = unlocked.map(|v| v.chunks.len()).unwrap_or(0);
        Bootstrap {
            first_run,
            locked: unlocked.is_none(),
            app_version: APP_VERSION.into(),
            legal_version: LEGAL_VERSION.into(),
            data_dir: display_path(&self.dir),
            vault_path: display_path(&vault_path),
            settings,
            has_api_key,
            skills_count,
            mcp_instances,
            memories,
            chunks,
        }
    }

    pub fn active_workspace(&self) -> Option<PathBuf> {
        self.load_settings().active_workspace.and_then(|p| if Path::new(&p).is_dir() { Some(PathBuf::from(p)) } else { None })
    }

    pub fn actor(&self) -> Actor {
        crate::notes::actor_from_settings(&self.load_settings())
    }

    pub fn vault_read<T>(&self, f: impl FnOnce(&VaultData) -> Result<T>) -> std::result::Result<T, String> {
        let guard = self.session.lock().map_err(|_| "Vault lock unavailable.".to_string())?;
        let vault = guard.vault.as_ref().ok_or_else(|| "Vault is locked. Unlock Ionity Fusion to continue.".to_string())?;
        f(vault).map_err(|e| format!("{e:#}"))
    }

    /// Mutate the unlocked vault and persist it atomically if the closure succeeds.
    pub fn vault_write<T>(&self, f: impl FnOnce(&mut VaultData, &VaultCipher) -> Result<T>) -> std::result::Result<T, String> {
        let mut guard = self.session.lock().map_err(|_| "Vault lock unavailable.".to_string())?;
        let Session { cipher, vault, .. } = &mut *guard;
        let cipher = cipher.as_ref().ok_or_else(|| "Vault is locked. Unlock Ionity Fusion to continue.".to_string())?;
        let vault = vault.as_mut().ok_or_else(|| "Vault is locked. Unlock Ionity Fusion to continue.".to_string())?;
        let result = f(vault, cipher).map_err(|e| format!("{e:#}"))?;
        let bytes = cipher.seal(&*vault).map_err(|e| format!("Could not encrypt vault: {e:#}"))?;
        write_atomic(&self.vault_path(), &bytes).map_err(|e| format!("Could not save vault: {e:#}"))?;
        Ok(result)
    }

    pub fn unlock_with_password(&self, password: &str) -> Result<()> {
        self.unlock_with_secret(password, true)
    }

    /// Unlock the vault with `password`. When `explicit` is true and passphrase login is OFF, the
    /// secret is wrapped with the OS device key so future launches auto-unlock. Device-mode startup
    /// calls this with `explicit = false`.
    fn unlock_with_secret(&self, password: &str, explicit: bool) -> Result<()> {
        let path = self.vault_path();
        let bytes = fs::read(&path).with_context(|| format!("Vault file not found: {}", path.display()))?;
        let (cipher, mut vault): (VaultCipher, VaultData) = open_vault(&bytes, password)?;
        // Built-in skills are always available, even after upgrades or a fresh resources bundle.
        let _ = crate::skills::sync_builtin_records(&self.resources_dir.join("skills"), &self.skills_dir(), &mut vault);
        crate::aedi::ensure_builtin_subagents(&mut vault);
        let settings = self.load_settings();
        let actor = crate::notes::actor_from_settings(&settings);
        let mode_label = if settings.require_passphrase { "passphrase" } else { "device key" };
        push_activity(&mut vault, "security", "Vault unlocked", &format!("Unlocked on {} by {} ({mode_label})", actor.hostname, actor.username), None, Some(actor));
        let sealed = cipher.seal(&vault)?;
        write_atomic(&path, &sealed)?;
        let mut guard = self.session.lock().map_err(|_| anyhow!("Vault lock unavailable"))?;
        guard.cipher = Some(cipher);
        guard.vault = Some(vault);
        guard.unlocked_at = Some(now_iso());
        drop(guard);
        if explicit {
            self.device_unlock_blocked.store(false, Ordering::SeqCst);
            if settings.require_passphrase {
                device_key::clear(&self.dir);
            } else if let Err(err) = device_key::save(&self.dir, password) {
                eprintln!("[ionity-fusion] could not store device key: {err:#}");
            }
        }
        Ok(())
    }

    /// Auto-unlock using the stored OS-protected device key when passphrase login is OFF.
    /// Returns true when the vault was unlocked.
    pub fn try_device_unlock(&self) -> bool {
        if self.device_unlock_blocked.load(Ordering::SeqCst) || !self.vault_path().exists() {
            return false;
        }
        let settings = self.load_settings();
        if settings.require_passphrase {
            return false;
        }
        let Some(secret) = device_key::load(&self.dir) else { return false; };
        self.unlock_with_secret(&secret, false).is_ok()
    }

    /// Explicit unlock from the lock screen using this PC's OS-protected device key (passphrase login off).
    pub fn unlock_with_device_key(&self) -> Result<()> {
        if !self.vault_path().exists() {
            return Err(anyhow!("No vault found on this PC."));
        }
        let settings = self.load_settings();
        if settings.require_passphrase {
            return Err(anyhow!("Passphrase login is enabled for this vault. Enter your passphrase to unlock."));
        }
        let Some(secret) = device_key::load(&self.dir) else {
            return Err(anyhow!("The OS device key for this vault is not available on this PC (it may have been moved from another device). Import an encrypted backup or enter the passphrase."));
        };
        self.unlock_with_secret(&secret, false)?;
        self.device_unlock_blocked.store(false, Ordering::SeqCst);
        Ok(())
    }

    pub fn lock(&self) {
        if let Ok(mut logins) = self.cli_logins.lock() {
            for (_, mut pending) in logins.drain() {
                let _ = pending.child.kill();
                let _ = pending.child.wait();
            }
        }
        crate::mcp::disconnect_all(self);
        crate::opencode::stop_engine_server(self);
        self.device_unlock_blocked.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.session.lock() {
            guard.cipher = None;
            guard.vault = None;
            guard.unlocked_at = None;
        }
    }
}

impl Drop for AppState {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.engine_server.lock() {
            if let Some(mut server) = guard.take() {
                let _ = server.child.kill();
                let _ = server.child.wait();
            }
        }
    }
}

pub fn push_activity(
    vault: &mut VaultData,
    kind: &str,
    title: &str,
    detail: &str,
    workspace_path: Option<&str>,
    actor: Option<Actor>,
) {
    vault.activity.push(Activity {
        id: new_id(),
        timestamp: now_iso(),
        kind: kind.into(),
        title: title.into(),
        detail: detail.into(),
        workspace_path: workspace_path.map(|s| s.to_string()),
        actor,
    });
    let len = vault.activity.len();
    if len > 400 {
        let drain = len - 400;
        vault.activity.drain(0..drain);
    }
}

fn find_resources(resource_dir: &Path) -> PathBuf {
    let manifest_resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
    let candidates = [
        resource_dir.to_path_buf(),
        resource_dir.join("resources"),
        resource_dir.join("_up_").join("resources"),
        manifest_resources.clone(),
    ];
    for candidate in &candidates {
        if candidate.join("legal").is_dir() && candidate.join("skills").is_dir() {
            return candidate.clone();
        }
    }
    // Partial bundles (e.g. only legal docs) still resolve to the first candidate that exists.
    for candidate in &candidates {
        if candidate.join("legal").is_dir() || candidate.join("opencode").is_dir() {
            return candidate.clone();
        }
    }
    manifest_resources
}

pub fn ensure_device_metadata(settings: &mut Settings) {
    let now = now_iso();
    if settings.device.client_id.is_empty() {
        settings.device.client_id = new_id();
    }
    if settings.device.device_id.is_empty() {
        settings.device.device_id = new_id();
    }
    settings.device.hostname = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown-host".into());
    settings.device.username = std::env::var("USERNAME")
        .or_else(|_| std::env::var("USER"))
        .unwrap_or_else(|_| "unknown-user".into());
    settings.device.os = format!("{} {}", std::env::consts::OS, std::env::consts::ARCH);
    settings.device.locale = sys_locale::get_locale().unwrap_or_else(|| "en-ZA".into());
    settings.device.timezone = iana_time_zone::get_timezone().unwrap_or_else(|_| "UTC".into());
    if settings.device.first_seen.is_empty() {
        settings.device.first_seen = now.clone();
    }
    settings.device.last_seen = now;
}

/// Best-effort coarse IP geolocation. Only called when the user has given explicit consent.
pub fn lookup_geolocation() -> GeoInfo {
    let now = now_iso();
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(8)).build();
    let result: Result<Value> = agent
        .get("https://ipwho.is/")
        .set("User-Agent", "IonityFusion/1.0 (location metadata; consent-based)")
        .call()
        .context("Geolocation service unreachable")
        .and_then(|r| r.into_json::<Value>().context("Invalid geolocation response"));
    match result {
        Ok(value) => {
            let success = value.get("success").and_then(|v| v.as_bool()).unwrap_or(true);
            if !success {
                let msg = value.get("message").and_then(|v| v.as_str()).unwrap_or("Geolocation lookup was refused");
                return GeoInfo { status: "error".into(), updated_at: now, source: "ipwho.is".into(), message: msg.into(), ..Default::default() };
            }
            let text = |key: &str| value.get(key).and_then(|v| v.as_str()).unwrap_or("").to_string();
            let tz = value
                .get("timezone")
                .and_then(|t| t.get("id"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            GeoInfo {
                status: "ok".into(),
                city: text("city"),
                region: text("region"),
                country: text("country"),
                country_code: text("country_code"),
                latitude: value.get("latitude").and_then(|v| v.as_f64()),
                longitude: value.get("longitude").and_then(|v| v.as_f64()),
                timezone: tz,
                source: "ipwho.is (IP-based, coarse)".into(),
                updated_at: now,
                message: String::new(),
            }
        }
        Err(err) => GeoInfo {
            status: "error".into(),
            updated_at: now,
            source: "ipwho.is".into(),
            message: format!("{err:#}"),
            ..Default::default()
        },
    }
}
