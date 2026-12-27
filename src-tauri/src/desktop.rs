//! Desktop integrations: Windows notifications and self-update from Ionity GitHub releases.
//!
//! Update resolution order:
//! 1. Private repo (`IONITY_UPDATE_REPO`, default `AntwerpDesignsIonity/ionity-fusion-private`) using a
//!    token from `IONITY_UPDATE_TOKEN`, `GITHUB_TOKEN`, `GH_TOKEN` or `<app-data>/update-token.txt`.
//! 2. Public fallback repo (`IONITY_UPDATE_PUBLIC_REPO`, default `AntwerpDesignsIonity/ionity-fusion`).
//! Tokens are never logged or sent anywhere except GitHub's own API/download host.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::Serialize;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::State;

use crate::state::AppState;

#[derive(Serialize, Clone, Debug)]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub repo: String,
    pub source: String,
    pub release_url: String,
    pub notes: String,
    pub published_at: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub token_configured: bool,
}

fn parse_version(value: &str) -> Vec<u32> {
    value
        .trim()
        .trim_start_matches('v')
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty())
        .filter_map(|s| s.parse::<u32>().ok())
        .collect()
}

fn version_greater(latest: &str, current: &str) -> bool {
    let mut a = parse_version(latest);
    let mut b = parse_version(current);
    let len = a.len().max(b.len());
    a.resize(len, 0);
    b.resize(len, 0);
    a > b
}

fn read_update_token(state: &AppState) -> Option<String> {
    for key in ["IONITY_UPDATE_TOKEN", "GITHUB_TOKEN", "GH_TOKEN"] {
        if let Ok(value) = env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    let token_file = state.dir.join("update-token.txt");
    fs::read_to_string(token_file)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn github_agent(timeout_secs: u64) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("IonityFusion-Updater/1.0")
        .build()
}

fn github_get_json(url: &str, token: Option<&str>) -> Result<serde_json::Value, String> {
    let agent = github_agent(20);
    let mut req = agent
        .get(url)
        .set("Accept", "application/vnd.github+json")
        .set("X-GitHub-Api-Version", "2022-11-28");
    if let Some(t) = token {
        req = req.set("Authorization", &format!("Bearer {t}"));
    }
    match req.call() {
        Ok(resp) => resp
            .into_json::<serde_json::Value>()
            .map_err(|e| format!("GitHub returned invalid JSON: {e}")),
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            let short: String = body.chars().take(180).collect();
            Err(format!("GitHub HTTP {code}: {short}"))
        }
        Err(err) => Err(format!("GitHub request failed: {err}")),
    }
}

fn build_update_info(
    release: &serde_json::Value,
    current: &str,
    repo: &str,
    source: &str,
    token_configured: bool,
) -> UpdateInfo {
    let latest = release
        .get("tag_name")
        .or_else(|| release.get("name"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let latest_version = latest.trim_start_matches('v').to_string();
    let notes_full = release.get("body").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let notes: String = notes_full.chars().take(1800).collect();
    let release_url = release.get("html_url").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let published_at = release.get("published_at").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let assets = release.get("assets").and_then(|v| v.as_array()).cloned().unwrap_or_default();

    let mut chosen: Option<(String, String, u64)> = None;
    // Prefer the Windows NSIS setup installer, then the portable exe.
    for want_setup in [true, false] {
        for asset in &assets {
            let name = asset.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let lower = name.to_ascii_lowercase();
            let is_exe = lower.ends_with(".exe");
            let is_setup = lower.contains("setup");
            let matches = if want_setup { is_exe && is_setup } else { is_exe && !is_setup && lower.contains("ionityfusion") };
            if matches {
                let url = asset.get("browser_download_url").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let size = asset.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
                if !url.is_empty() {
                    chosen = Some((name.to_string(), url, size));
                    break;
                }
            }
        }
        if chosen.is_some() {
            break;
        }
    }

    UpdateInfo {
        current_version: current.to_string(),
        update_available: !latest_version.is_empty() && version_greater(&latest_version, current),
        latest_version: if latest_version.is_empty() { latest.clone() } else { latest_version },
        repo: repo.to_string(),
        source: source.to_string(),
        release_url,
        notes,
        published_at,
        asset_name: chosen.as_ref().map(|c| c.0.clone()),
        asset_url: chosen.as_ref().map(|c| c.1.clone()),
        asset_size: chosen.as_ref().map(|c| c.2),
        token_configured,
    }
}

#[tauri::command]
pub fn set_update_token(state: State<'_, AppState>, token: String) -> Result<(), String> {
    let path = state.dir.join("update-token.txt");
    let clean = token.trim();
    if clean.is_empty() {
        let _ = fs::remove_file(&path);
        return Ok(());
    }
    fs::write(&path, clean).map_err(|e| format!("Could not save update token: {e}"))?;
    Ok(())
}

#[tauri::command]
pub fn check_for_updates(state: State<'_, AppState>, force: Option<bool>) -> Result<UpdateInfo, String> {
    let _ = force;
    let current = env!("CARGO_PKG_VERSION");
    let private_repo = env::var("IONITY_UPDATE_REPO")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "AntwerpDesignsIonity/ionity-fusion-private".to_string());
    let public_repo = env::var("IONITY_UPDATE_PUBLIC_REPO")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "AntwerpDesignsIonity/ionity-fusion".to_string());
    let token = read_update_token(&state);
    let token_configured = token.is_some();

    let private_url = format!("https://api.github.com/repos/{private_repo}/releases/latest");
    let private_err = match github_get_json(&private_url, token.as_deref()) {
        Ok(release) => {
            return Ok(build_update_info(&release, current, &private_repo, "private", token_configured));
        }
        Err(err) => err,
    };

    let public_url = format!("https://api.github.com/repos/{public_repo}/releases/latest");
    match github_get_json(&public_url, token.as_deref()) {
        Ok(release) => Ok(build_update_info(&release, current, &public_repo, "public", token_configured)),
        Err(public_err) => {
            if token_configured {
                Err(format!("Private repo failed ({private_err}); public fallback failed ({public_err})."))
            } else {
                Err(format!(
                    "Private repo needs a GitHub read token (set IONITY_UPDATE_TOKEN or save <app-data>/update-token.txt): {private_err}. Public fallback failed: {public_err}."
                ))
            }
        }
    }
}

fn safe_asset_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') { c } else { '_' })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() || !trimmed.to_ascii_lowercase().ends_with(".exe") {
        "IonityFusion-update.exe".to_string()
    } else {
        trimmed
    }
}

#[tauri::command]
pub fn download_update(
    state: State<'_, AppState>,
    asset_url: String,
    asset_name: String,
) -> Result<String, String> {
    let url = asset_url.trim();
    let allowed = ["https://github.com/", "https://api.github.com/", "https://objects.githubusercontent.com/", "https://release-assets.githubusercontent.com/"];
    if !allowed.iter().any(|prefix| url.starts_with(prefix)) {
        return Err("Update download URL is not an approved GitHub release URL.".into());
    }
    let dir = state.dir.join("updates");
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create updates folder: {e}"))?;
    let file_name = safe_asset_name(&asset_name);
    let dest = dir.join(&file_name);

    let token = read_update_token(&state);
    let agent = github_agent(300);
    let mut req = agent.get(url);
    if let Some(t) = token.as_deref() {
        req = req.set("Authorization", &format!("Bearer {t}"));
    }
    let resp = req.call().map_err(|e| match e {
        ureq::Error::Status(code, _) => format!("GitHub download failed with HTTP {code}. Check your update token or release asset."),
        other => format!("Update download failed: {other}"),
    })?;
    let mut reader = resp.into_reader();
    let mut file = fs::File::create(&dest).map_err(|e| format!("Could not create update file: {e}"))?;
    std::io::copy(&mut reader, &mut file).map_err(|e| format!("Could not save update file: {e}"))?;
    Ok(crate::util::display_path(&dest))
}

#[tauri::command]
pub fn install_update(state: State<'_, AppState>, path: String) -> Result<String, String> {
    let updates_dir = state.dir.join("updates");
    let canonical_dir = fs::canonicalize(&updates_dir).unwrap_or(updates_dir);
    let target = PathBuf::from(path.trim());
    let canonical_target = fs::canonicalize(&target).map_err(|e| format!("Update file not found: {e}"))?;
    if !canonical_target.starts_with(&canonical_dir) {
        return Err("Only files downloaded into Fusion's updates folder can be launched.".into());
    }
    if canonical_target.extension().and_then(|e| e.to_str()).map(|e| !e.eq_ignore_ascii_case("exe")).unwrap_or(true) {
        return Err("The downloaded update is not a Windows executable.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new(&canonical_target)
            .creation_flags(0x00000008) // DETACHED_PROCESS so the installer survives this window
            .spawn()
            .map_err(|e| format!("Could not launch the update installer: {e}"))?;
        Ok(format!(
            "Update installer launched ({}). Follow its prompts to finish; Fusion will reopen with the new version.",
            canonical_target.file_name().and_then(|n| n.to_str()).unwrap_or("installer")
        ))
    }
    #[cfg(not(windows))]
    {
        let _ = (&canonical_target, &updates_dir);
        Err("Automatic installer launch is only supported on Windows.".into())
    }
}

fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn utf16le_base64(script: &str) -> String {
    let bytes: Vec<u8> = script.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
    B64.encode(bytes)
}

/// Show a native Windows toast notification (best-effort; never fails the caller).
#[tauri::command]
pub fn notify_desktop(title: String, body: String) -> Result<(), String> {
    let title: String = title.chars().take(80).collect();
    let body: String = body.chars().take(320).collect();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let xml = format!(
            "<toast><visual><binding template=\"ToastGeneric\"><text>{}</text><text>{}</text></binding></visual><audio silent=\"true\"/></toast>",
            xml_escape(&title),
            xml_escape(&body)
        );
        let script = format!(
            "$ErrorActionPreference='SilentlyContinue'; [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null; [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null; $xml = New-Object Windows.Data.Xml.Dom.XmlDocument; $xml.LoadXml('{}'); $toast = New-Object Windows.UI.Notifications.ToastNotification $xml; $appId = '{{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}}\\WindowsPowerShell\\v1.0\\powershell.exe'; [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)",
            xml.replace('\'', "''")
        );
        let encoded = utf16le_base64(&script);
        std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-EncodedCommand", &encoded])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .spawn()
            .map_err(|e| format!("Could not start Windows notification helper: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (title, body);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_numerically() {
        assert!(version_greater("1.0.1", "1.0.0"));
        assert!(version_greater("v1.2.0", "1.1.9"));
        assert!(!version_greater("1.0.0", "1.0.0"));
        assert!(!version_greater("0.9.9", "1.0.0"));
    }

    #[test]
    fn asset_names_are_sanitised() {
        assert_eq!(safe_asset_name("Ionity Fusion_1.0.0_x64-setup.exe"), "Ionity Fusion_1.0.0_x64-setup.exe");
        assert!(safe_asset_name("../../evil.bat").ends_with(".exe"));
    }
}
