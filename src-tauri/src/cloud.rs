//! Optional Google OAuth 2.0 Sign-In + Firebase (free Spark plan) encrypted cloud backup.
//!
//! Flow: Google OAuth 2.0 Authorization Code + PKCE in the system browser with a loopback redirect →
//! Google ID token exchanged with Firebase Identity Toolkit (`signInWithIdp`) → Firebase ID token
//! authorises Firestore REST calls. The backup payload is an Ionity Fusion encrypted export
//! (`.ionityvault` format, AES-256-GCM + Argon2id); Firebase only ever stores ciphertext.
use crate::crypto;
use crate::models::*;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, write_atomic};
use anyhow::{anyhow, Context, Result};
use base64::engine::general_purpose::STANDARD as B64;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::rngs::OsRng;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};
use tauri::State;

fn url_encode(input: &str) -> String {
    let mut out = String::new();
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn base64_url(input: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(input)
}

fn pkce_pair() -> (String, String) {
    let mut bytes = [0u8; 48];
    OsRng.fill_bytes(&mut bytes);
    let verifier = base64_url(&bytes);
    let challenge = base64_url(&Sha256::digest(verifier.as_bytes()));
    (verifier, challenge)
}

fn random_state() -> String {
    let mut bytes = [0u8; 16];
    OsRng.fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn auth_url(client_id: &str, redirect_uri: &str, state: &str, challenge: &str) -> String {
    format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent&include_granted_scopes=true&state={}&code_challenge={}&code_challenge_method=S256",
        url_encode(client_id),
        url_encode(redirect_uri),
        url_encode("openid email profile"),
        url_encode(state),
        url_encode(challenge),
    )
}

fn open_browser(url: &str) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .context("Could not open the system browser for Google sign-in")?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open").arg(url).spawn().context("Could not open the browser")?;
        Ok(())
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open").arg(url).spawn().context("Could not open the browser")?;
        Ok(())
    }
}

#[derive(Debug, Default, PartialEq)]
struct CallbackParams {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

fn parse_query(query: &str) -> CallbackParams {
    let mut out = CallbackParams::default();
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let key = it.next().unwrap_or("");
        let value = it.next().unwrap_or("");
        let decoded = value.replace('+', " ").replace("%20", " ");
        match key {
            "code" => out.code = Some(decoded),
            "state" => out.state = Some(decoded),
            "error" => out.error = Some(decoded),
            "error_description" => out.error_description = Some(decoded),
            _ => {}
        }
    }
    out
}

fn parse_callback_request(request: &str) -> CallbackParams {
    let first_line = request.lines().next().unwrap_or("");
    let target = first_line.split_whitespace().nth(1).unwrap_or("");
    let query = target.split_once('?').map(|(_, q)| q).unwrap_or("");
    parse_query(query)
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(15)).timeout(Duration::from_secs(40)).build()
}

fn error_from_response(resp: ureq::Response) -> String {
    let status = resp.status();
    let text = resp.into_string().unwrap_or_default();
    if let Ok(v) = serde_json::from_str::<Value>(&text) {
        if let Some(msg) = v.pointer("/error/message").and_then(|m| m.as_str()).or_else(|| v.get("error_description").and_then(|m| m.as_str())).or_else(|| v.get("error").and_then(|m| m.as_str())) {
            return format!("HTTP {status}: {msg}");
        }
    }
    format!("HTTP {status}: {}", text.chars().take(240).collect::<String>())
}

fn post_form(url: &str, body: &str) -> Result<Value> {
    let resp = agent()
        .post(url)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(body)
        .map_err(|e| match e {
            ureq::Error::Status(_, r) => anyhow!(error_from_response(r)),
            other => anyhow!("Could not reach {url}: {other}"),
        })?;
    resp.into_json().context("Provider returned invalid JSON")
}

fn cloud_status_from(cloud: &CloudState) -> CloudStatus {
    let account = cloud.account.as_ref();
    CloudStatus {
        configured: !cloud.client_id.trim().is_empty() && !cloud.client_secret.trim().is_empty() && !cloud.firebase_api_key.trim().is_empty() && !cloud.project_id.trim().is_empty(),
        signed_in: account.is_some(),
        email: account.map(|a| a.email.clone()).unwrap_or_default(),
        name: account.map(|a| a.name.clone()).unwrap_or_default(),
        picture: account.map(|a| a.picture.clone()).unwrap_or_default(),
        uid: account.map(|a| a.uid.clone()).unwrap_or_default(),
        project_id: cloud.project_id.clone(),
        client_id: cloud.client_id.clone(),
        has_client_secret: !cloud.client_secret.trim().is_empty(),
        has_firebase_api_key: !cloud.firebase_api_key.trim().is_empty(),
    }
}

pub fn status(state: &AppState) -> Result<CloudStatus> {
    state.vault_read(|v| Ok(cloud_status_from(&v.cloud))).map_err(|e| anyhow!(e))
}

#[tauri::command]
pub async fn get_cloud_status(state: State<'_, AppState>) -> Result<CloudStatus, String> {
    status(&state).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn save_cloud_config(state: State<'_, AppState>, input: CloudConfigInput) -> Result<CloudStatus, String> {
    let client_id = input.client_id.trim().to_string();
    let project_id = input.project_id.trim().to_string();
    let firebase_api_key = input.firebase_api_key.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let client_secret = input.client_secret.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if client_id.is_empty() || project_id.is_empty() {
        return Err("Google OAuth Client ID, Firebase Web API key and Firebase Project ID are required.".into());
    }
    state
        .vault_write(|vault, _| {
            let cloud = &mut vault.cloud;
            if cloud.client_id != client_id || firebase_api_key.as_ref().map(|k| *k != cloud.firebase_api_key).unwrap_or(false) {
                cloud.account = None;
            }
            cloud.client_id = client_id.clone();
            cloud.project_id = project_id.clone();
            if let Some(secret) = client_secret.clone() {
                cloud.client_secret = secret;
            }
            if let Some(key) = firebase_api_key.clone() {
                cloud.firebase_api_key = key;
            }
            if cloud.client_secret.is_empty() || cloud.firebase_api_key.is_empty() {
                return Err(anyhow!("Client secret and Firebase Web API key are required the first time you configure cloud backup."));
            }
            let status = cloud_status_from(cloud);
            Ok(status)
        })
        .map_err(|e| e)
}

#[tauri::command]
pub async fn google_sign_in(state: State<'_, AppState>) -> Result<CloudStatus, String> {
    let (client_id, client_secret, firebase_api_key) = state
        .vault_read(|v| {
            let c = &v.cloud;
            if c.client_id.trim().is_empty() || c.client_secret.trim().is_empty() || c.firebase_api_key.trim().is_empty() {
                return Err(anyhow!("Configure Google OAuth and Firebase settings first."));
            }
            Ok((c.client_id.clone(), c.client_secret.clone(), c.firebase_api_key.clone()))
        })
        .map_err(|e| e)?;

    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Could not start local sign-in listener: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let redirect_uri = format!("http://127.0.0.1:{port}/");
    let (verifier, challenge) = pkce_pair();
    let oauth_state = random_state();
    let url = auth_url(&client_id, &redirect_uri, &oauth_state, &challenge);
    open_browser(&url).map_err(|e| format!("{e:#}"))?;

    let deadline = Instant::now() + Duration::from_secs(180);
    let mut code: Option<String> = None;
    let mut oauth_error: Option<String> = None;
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                let mut buf = [0u8; 8192];
                let n = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]).to_string();
                let params = parse_callback_request(&request);
                if params.code.is_some() || params.error.is_some() {
                    let body = if let Some(err) = &params.error {
                        format!("<!doctype html><html><body style=\"font-family:Segoe UI,sans-serif;background:#07142d;color:#fff;padding:40px\"><h2>Google sign-in was cancelled</h2><p>{}</p><p>You can close this window and return to Ionity Fusion.</p></body></html>", crate::util::escape_html(err))
                    } else {
                        "<!doctype html><html><body style=\"font-family:Segoe UI,sans-serif;background:#07142d;color:#fff;padding:40px\"><h2>Google sign-in complete</h2><p>You can close this window and return to Ionity Fusion.</p></body></html>".to_string()
                    };
                    let response = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
                    let _ = stream.write_all(response.as_bytes());
                    let _ = stream.flush();
                    if let Some(err) = params.error {
                        oauth_error = Some(if let Some(desc) = params.error_description { format!("{err}: {desc}") } else { err });
                        break;
                    }
                    if params.state.as_deref() != Some(oauth_state.as_str()) {
                        oauth_error = Some("Google sign-in state mismatch. Please try again.".into());
                        break;
                    }
                    code = params.code;
                    break;
                }
                let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(120)),
            Err(err) => return Err(format!("Sign-in listener failed: {err}")),
        }
    }
    if let Some(err) = oauth_error {
        return Err(format!("Google sign-in failed: {err}"));
    }
    let code = code.ok_or_else(|| "Google sign-in timed out after 3 minutes. Please try again.".to_string())?;

    // 1. Exchange authorization code (with PKCE verifier) for Google tokens.
    let token_body = format!(
        "code={}&client_id={}&client_secret={}&redirect_uri={}&grant_type=authorization_code&code_verifier={}",
        url_encode(&code),
        url_encode(&client_id),
        url_encode(&client_secret),
        url_encode(&redirect_uri),
        url_encode(&verifier),
    );
    let token: Value = post_form("https://oauth2.googleapis.com/token", &token_body).map_err(|e| format!("Google token exchange failed: {e:#}"))?;
    let id_token = token.get("id_token").and_then(|v| v.as_str()).ok_or_else(|| "Google did not return an ID token. Check that the OAuth client is a Desktop app client and the openid/email/profile scopes are enabled.".to_string())?.to_string();

    // 2. Exchange the Google ID token with Firebase Identity Toolkit (works on the free Spark plan).
    let fb_url = format!("https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key={}", url_encode(&firebase_api_key));
    let fb_body = json!({
        "postBody": format!("id_token={}&providerId=google.com", id_token),
        "requestUri": "http://localhost",
        "returnSecureToken": true,
        "returnIdpCredential": true,
    });
    let fb_resp = agent().post(&fb_url).send_json(fb_body).map_err(|e| match e {
        ureq::Error::Status(_, r) => format!("Firebase sign-in failed: {}", error_from_response(r)),
        other => format!("Could not reach Firebase: {other}"),
    })?;
    let fb: Value = fb_resp.into_json().map_err(|e| format!("Firebase returned invalid JSON: {e}"))?;
    let uid = fb.get("localId").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if uid.is_empty() {
        return Err("Firebase did not return a user id. Enable Google sign-in in Firebase Authentication and verify the Web API key.".into());
    }
    let refresh = fb.get("refreshToken").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let fb_id = fb.get("idToken").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let email = fb.get("email").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let name = fb.get("displayName").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let picture = fb.get("photoUrl").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let account = CloudAccount { uid, email, name, picture, firebase_refresh_token: refresh, firebase_id_token: fb_id, signed_in_at: now_iso() };
    let actor = state.actor();
    let status_view = state
        .vault_write(|vault, _| {
            vault.cloud.account = Some(account.clone());
            let label = if !account.email.is_empty() { account.email.clone() } else { account.uid.clone() };
            push_activity(vault, "cloud", "Google account connected", &format!("Signed in with Google via Firebase Auth · {}", label), None, Some(actor.clone()));
            Ok(cloud_status_from(&vault.cloud))
        })
        .map_err(|e| format!("{e}"))?;
    Ok(status_view)
}

#[tauri::command]
pub async fn cloud_sign_out(state: State<'_, AppState>) -> Result<CloudStatus, String> {
    let actor = state.actor();
    state
        .vault_write(|vault, _| {
            vault.cloud.account = None;
            push_activity(vault, "cloud", "Google account disconnected", "Cloud backup session cleared from the encrypted vault.", None, Some(actor.clone()));
            Ok(cloud_status_from(&vault.cloud))
        })
        .map_err(|e| e)
}

fn firebase_access(state: &AppState) -> Result<(CloudState, CloudAccount, String)> {
    let cloud = state.vault_read(|v| Ok(v.cloud.clone())).map_err(|e| anyhow!(e))?;
    let account = cloud.account.clone().ok_or_else(|| anyhow!("Sign in with Google first."))?;
    if cloud.firebase_api_key.trim().is_empty() || cloud.project_id.trim().is_empty() {
        return Err(anyhow!("Firebase Web API key and Project ID are required."));
    }
    let url = format!("https://securetoken.googleapis.com/v1/token?key={}", url_encode(&cloud.firebase_api_key));
    let body = format!("grant_type=refresh_token&refresh_token={}", url_encode(&account.firebase_refresh_token));
    let value = post_form(&url, &body).map_err(|e| anyhow!("Firebase session refresh failed ({}). Sign in with Google again.", e))?;
    let token = value.get("id_token").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).ok_or_else(|| anyhow!("Firebase returned no access token. Sign in with Google again."))?.to_string();
    Ok((cloud, account, token))
}

fn firestore_base(project_id: &str, uid: &str) -> String {
    format!("https://firestore.googleapis.com/v1/projects/{project_id}/databases/(default)/documents/users/{uid}/backups")
}

fn upload_bytes(state: &AppState, bytes: &[u8], label: &str) -> Result<CloudUploadResult> {
    let encoded = B64.encode(bytes);
    if encoded.len() > 900_000 {
        return Err(anyhow!("This encrypted backup is too large for one Firestore document ({} KB encoded; limit ~900 KB on the free plan). Use Connections → Memory export for very large vaults.", encoded.len() / 1024));
    }
    let (cloud, account, token) = firebase_access(state)?;
    let created_at = now_iso();
    let doc_id = format!("backup-{}", new_id().chars().take(8).collect::<String>());
    let url = format!("{}?documentId={}", firestore_base(&cloud.project_id, &account.uid), url_encode(&doc_id));
    let body = json!({
        "fields": {
            "createdAt": { "stringValue": created_at },
            "appVersion": { "stringValue": crate::models::APP_VERSION },
            "label": { "stringValue": if label.trim().is_empty() { "Ionity Fusion encrypted backup" } else { label.trim() } },
            "bytes": { "integerValue": bytes.len().to_string() },
            "payload": { "stringValue": encoded },
        }
    });
    let resp = agent().post(&url).set("Authorization", &format!("Bearer {token}")).send_json(body).map_err(|e| match e {
        ureq::Error::Status(_, r) => anyhow!("Firestore upload failed: {}", error_from_response(r)),
        other => anyhow!("Could not reach Firestore: {other}"),
    })?;
    let _ = resp.into_json::<Value>();
    let actor = state.actor();
    let label_owned = if label.trim().is_empty() { "Ionity Fusion encrypted backup".to_string() } else { label.trim().to_string() };
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "cloud", "Encrypted backup uploaded to Firebase", &format!("{} · {} KB · Firestore users/{}/backups/{} · ciphertext only", label_owned, bytes.len() / 1024, account.uid, doc_id), None, Some(actor.clone()));
        Ok(())
    });
    Ok(CloudUploadResult { id: doc_id, created_at, bytes: bytes.len() as u64, label: label_owned })
}

/// Build a portable encrypted bundle (no secrets, providers, connectors or cloud session) and upload it.
#[tauri::command]
pub async fn cloud_backup(state: State<'_, AppState>, passphrase: String, label: Option<String>) -> Result<CloudUploadResult, String> {
    if passphrase.chars().count() < 8 {
        return Err("Use a backup passphrase of at least 8 characters. You will need it to restore the backup.".into());
    }
    // Ensure Google session is valid before doing the crypto work.
    firebase_access(&state).map_err(|e| format!("{e:#}"))?;
    let skills_dir = state.skills_dir();
    let exported_at = now_iso();
    let bundle = state
        .vault_write(|vault, _| {
            let mut portable = vault.clone();
            portable.secrets = Secrets::default();
            portable.mcp_instances = Vec::new();
            portable.providers = Vec::new();
            portable.roles = RoleAssignments::default();
            portable.cloud = CloudState::default();
            let skills = crate::skills::export_skills(&skills_dir, vault);
            Ok(ExportBundle { format: "ionity-export/1".into(), app_version: APP_VERSION.into(), exported_at: exported_at.clone(), vault: portable, skills })
        })
        .map_err(|e| e)?;
    let bytes = crypto::seal_portable(&bundle, &passphrase).map_err(|e| format!("{e:#}"))?;
    let result = upload_bytes(&state, &bytes, label.as_deref().unwrap_or("")).map_err(|e| format!("{e:#}"))?;
    let _ = crate::log_to_active_note(
        &state,
        "export",
        "Encrypted cloud backup uploaded",
        &format!("{} · {} KB · AES-256-GCM export stored in Firebase Firestore (ciphertext only)", result.label, result.bytes / 1024),
        &format!("Backup id: {}\nCreated: {}\nFirebase project: {}\nRestore with the backup passphrase; API keys, providers and connectors are never exported.", result.id, result.created_at, state.vault_read(|v| Ok(v.cloud.project_id.clone())).unwrap_or_default()),
        vec!["cloud".into(), "backup".into(), "security".into()],
    );
    Ok(result)
}

fn field_str(doc: &Value, key: &str) -> String {
    doc.pointer(&format!("/fields/{key}/stringValue")).and_then(|v| v.as_str()).unwrap_or("").to_string()
}

#[tauri::command]
pub async fn cloud_list_backups(state: State<'_, AppState>) -> Result<Vec<CloudBackup>, String> {
    let (cloud, account, token) = firebase_access(&state).map_err(|e| format!("{e:#}"))?;
    let url = format!("{}?pageSize=20", firestore_base(&cloud.project_id, &account.uid));
    let resp = agent().get(&url).set("Authorization", &format!("Bearer {token}")).call().map_err(|e| match e {
        ureq::Error::Status(_, r) => format!("Firestore list failed: {}", error_from_response(r)),
        other => format!("Could not reach Firestore: {other}"),
    })?;
    let value: Value = resp.into_json().map_err(|e| format!("Firestore returned invalid JSON: {e}"))?;
    let mut out: Vec<CloudBackup> = value
        .get("documents")
        .and_then(|d| d.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|doc| {
                    let name = doc.get("name").and_then(|v| v.as_str())?;
                    let id = name.rsplit('/').next().unwrap_or("").to_string();
                    if !id.starts_with("backup-") {
                        return None;
                    }
                    let bytes = doc.pointer("/fields/bytes/integerValue").and_then(|v| v.as_str()).and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
                    Some(CloudBackup { id, label: field_str(doc, "label"), created_at: field_str(doc, "createdAt"), bytes, app_version: field_str(doc, "appVersion") })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(out)
}

#[tauri::command]
pub async fn cloud_download_backup(state: State<'_, AppState>, id: String, save_path: Option<String>) -> Result<String, String> {
    if id.is_empty() || id.contains('/') || id.contains("..") {
        return Err("Invalid backup id.".into());
    }
    let (cloud, account, token) = firebase_access(&state).map_err(|e| format!("{e:#}"))?;
    let url = format!("{}/{}", firestore_base(&cloud.project_id, &account.uid), url_encode(&id));
    let resp = agent().get(&url).set("Authorization", &format!("Bearer {token}")).call().map_err(|e| match e {
        ureq::Error::Status(_, r) => format!("Firestore download failed: {}", error_from_response(r)),
        other => format!("Could not reach Firestore: {other}"),
    })?;
    let value: Value = resp.into_json().map_err(|e| format!("Firestore returned invalid JSON: {e}"))?;
    let payload = value.pointer("/fields/payload/stringValue").and_then(|v| v.as_str()).ok_or_else(|| "Backup document has no payload.".to_string())?;
    let bytes = B64.decode(payload).map_err(|e| format!("Backup payload is not valid base64: {e}"))?;
    let target = match save_path.filter(|p| !p.trim().is_empty()) {
        Some(p) => std::path::PathBuf::from(p),
        None => state.download_dir().join(format!("ionity-cloud-{id}.ionityvault")),
    };
    write_atomic(&target, &bytes).map_err(|e| format!("Could not save backup: {e:#}"))?;
    let actor = state.actor();
    let _ = state.vault_write(|vault, _| {
        push_activity(vault, "cloud", "Encrypted cloud backup downloaded", &format!("{} · saved to {} · import it from Workspace → Memory & RAG → Import", id, display_path(&target)), None, Some(actor.clone()));
        Ok(())
    });
    Ok(display_path(&target))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_and_callback_parsing() {
        let (verifier, challenge) = pkce_pair();
        assert!(verifier.len() >= 43);
        assert!(!verifier.contains('+') && !verifier.contains('/') && !verifier.contains('='));
        assert_eq!(challenge, base64_url(&Sha256::digest(verifier.as_bytes())));
        let p = parse_callback_request("GET /?code=abc123&state=xyz&scope=openid HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert_eq!(p.code.as_deref(), Some("abc123"));
        assert_eq!(p.state.as_deref(), Some("xyz"));
        let e = parse_callback_request("GET /?error=access_denied&error_description=User+denied HTTP/1.1\r\n");
        assert_eq!(e.error.as_deref(), Some("access_denied"));
        assert_eq!(e.error_description.as_deref(), Some("User denied"));
    }

    #[test]
    fn auth_url_contains_pkce_and_redirect() {
        let url = auth_url("client-123.apps.googleusercontent.com", "http://127.0.0.1:51234/", "state123", "challenge456");
        assert!(url.starts_with("https://accounts.google.com/o/oauth2/v2/auth?"));
        assert!(url.contains("code_challenge=challenge456"));
        assert!(url.contains("code_challenge_method=S256"));
        assert!(url.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A51234%2F"));
        assert!(url.contains("prompt=consent"));
        assert!(url.contains("access_type=offline"));
    }

    #[test]
    fn status_redacts_secrets() {
        let mut cloud = CloudState::default();
        cloud.client_id = "cid".into();
        cloud.client_secret = "supersecret".into();
        cloud.firebase_api_key = "AIza-test".into();
        cloud.project_id = "proj".into();
        let s = cloud_status_from(&cloud);
        assert!(s.configured);
        assert!(s.has_client_secret && s.has_firebase_api_key);
        let json = serde_json::to_string(&s).unwrap();
        assert!(!json.contains("supersecret") && !json.contains("AIza-test"));
    }
}
