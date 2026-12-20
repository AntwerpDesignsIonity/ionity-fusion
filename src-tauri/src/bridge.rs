//! Chrome/Edge Native Messaging bridge for Ionity Fusion Capture.
//!
//! The extension launches `ionity-fusion --native-bridge` and exchanges 4-byte length-prefixed JSON
//! on stdin/stdout (no listening port). Captures are written as Markdown (+ optional screenshot) into
//! `<active workspace>/inbox/`, logged to the folder's `.ionity.ai`, and immediately visible to the
//! indexer and Chat Canvas.

use crate::models::Settings;
use crate::notes::{self, NoteInput};
use crate::util::{display_path, slugify, truncate_chars};
use anyhow::{anyhow, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde_json::{json, Value};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

pub const HOST_NAME: &str = "com.ionity.fusion.bridge";
const MAX_MESSAGE_BYTES: usize = 64 * 1024 * 1024;

fn read_message<R: Read>(reader: &mut R) -> io::Result<Option<Value>> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(err) => return Err(err),
    }
    let len = u32::from_ne_bytes(len_buf) as usize;
    if len == 0 || len > MAX_MESSAGE_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, format!("Native message size {len} is outside the allowed range.")));
    }
    let mut buf = vec![0u8; len];
    reader.read_exact(&mut buf)?;
    let value = serde_json::from_slice::<Value>(&buf).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, format!("Invalid native message JSON: {e}")))?;
    Ok(Some(value))
}

fn write_message<W: Write>(writer: &mut W, value: &Value) -> io::Result<()> {
    let bytes = serde_json::to_vec(value).map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    if bytes.len() > MAX_MESSAGE_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "Response is too large."));
    }
    writer.write_all(&(bytes.len() as u32).to_ne_bytes())?;
    writer.write_all(&bytes)?;
    writer.flush()
}

fn app_data_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        if let Ok(v) = std::env::var("APPDATA") {
            if !v.trim().is_empty() {
                return Some(PathBuf::from(v).join("com.ionity.fusion"));
            }
        }
    }
    if let Ok(v) = std::env::var("XDG_DATA_HOME") {
        if !v.trim().is_empty() {
            return Some(PathBuf::from(v).join("com.ionity.fusion"));
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return Some(PathBuf::from(home).join(".local").join("share").join("com.ionity.fusion"));
        }
    }
    None
}

fn load_settings() -> Settings {
    app_data_dir()
        .map(|d| d.join("settings.json"))
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Settings>(&s).ok())
        .unwrap_or_default()
}

fn fallback_downloads(settings: &Settings) -> PathBuf {
    if let Some(custom) = settings.download_dir.as_ref().filter(|p| !p.trim().is_empty()) {
        return PathBuf::from(custom);
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        if !profile.trim().is_empty() {
            return PathBuf::from(profile).join("Downloads").join("Ionity Fusion Inbox");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return PathBuf::from(home).join("Inbox").join("Ionity Fusion Inbox");
        }
    }
    std::env::temp_dir().join("Ionity Fusion Inbox")
}

fn decode_image(raw: &str) -> Option<Vec<u8>> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let payload = trimmed.split_once(";base64,").map(|(_, b)| b).unwrap_or(trimmed);
    let bytes = B64.decode(payload.trim()).ok()?;
    if bytes.is_empty() || bytes.len() > 25 * 1024 * 1024 {
        return None;
    }
    Some(bytes)
}

fn image_extension(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "png"
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        "jpg"
    } else if bytes.starts_with(b"GIF8") {
        "gif"
    } else if bytes.starts_with(b"RIFF") {
        "webp"
    } else {
        "png"
    }
}

fn write_capture(payload: &Value, settings: &Settings, inbox: &Path, workspace: Option<&Path>) -> Result<Value> {
    fs::create_dir_all(inbox).map_err(|e| anyhow!("Could not create capture inbox {}: {e}", inbox.display()))?;
    let title_raw = payload.get("title").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()).unwrap_or("Web capture");
    let title = truncate_chars(title_raw, 160);
    let url = payload.get("url").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
    let kind_raw = payload.get("kind").and_then(|v| v.as_str()).unwrap_or("page").to_lowercase();
    let kind = if matches!(kind_raw.as_str(), "ocr" | "selection" | "page") { kind_raw } else { "page".to_string() };
    let text_raw = payload.get("text").and_then(|v| v.as_str()).unwrap_or("").replace('\0', "").trim().to_string();
    let text = truncate_chars(&text_raw, 200_000);
    let captured_at = payload
        .get("captured_at")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true));

    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
    let slug = slugify(&truncate_chars(&title, 48));
    let slug = if slug.is_empty() { "capture".to_string() } else { slug };
    let base = format!("{stamp}-{slug}");
    let mut rel_files: Vec<String> = Vec::new();
    let mut abs_files: Vec<PathBuf> = Vec::new();
    let mut image_name: Option<String> = None;

    if let Some(bytes) = payload.get("image").and_then(|v| v.as_str()).and_then(decode_image) {
        let image_file = format!("{base}.{}", image_extension(&bytes));
        let image_path = inbox.join(&image_file);
        fs::write(&image_path, &bytes).map_err(|e| anyhow!("Could not save screenshot: {e}"))?;
        image_name = Some(image_file.clone());
        rel_files.push(format!("inbox/{image_file}"));
        abs_files.push(image_path);
    }

    let mut md = String::new();
    md.push_str("---\n");
    md.push_str(&format!("title: \"{}\"\n", title.replace('"', "\\\"")));
    md.push_str(&format!("source: \"{}\"\n", url.replace('"', "\\\"")));
    md.push_str(&format!("captured_at: \"{captured_at}\"\n"));
    md.push_str(&format!("kind: \"{kind}\"\n"));
    md.push_str(&format!("image: \"{}\"\n", image_name.clone().unwrap_or_default()));
    md.push_str("---\n\n");
    md.push_str(&format!("# {title}\n\n"));
    if !url.is_empty() {
        md.push_str(&format!("> Source: {url}\n"));
    }
    md.push_str(&format!("> Captured: {captured_at}\n\n"));
    md.push_str(text.trim());
    md.push('\n');
    let md_name = format!("{base}.md");
    let md_path = inbox.join(&md_name);
    fs::write(&md_path, md.as_bytes()).map_err(|e| anyhow!("Could not save capture Markdown: {e}"))?;
    rel_files.insert(0, format!("inbox/{md_name}"));
    abs_files.insert(0, md_path);

    let mut note_appended = false;
    if let Some(ws) = workspace {
        let actor = notes::actor_from_settings(settings);
        let kind_label = match kind.as_str() {
            "ocr" => "OCR",
            "selection" => "Selection",
            _ => "Web",
        };
        let summary = format!(
            "{kind_label} capture · {} chars{}",
            text.chars().count(),
            if image_name.is_some() { " · screenshot" } else { "" }
        );
        let details = format!(
            "Source: {}\nSaved: {}\nCaptured at: {}\nKind: {}\nScreenshot: {}\n\nExcerpt:\n{}",
            if url.is_empty() { "(none)" } else { url.as_str() },
            rel_files.join(", "),
            captured_at,
            kind,
            if image_name.is_some() { "yes" } else { "no" },
            truncate_chars(&text, 1400)
        );
        let input = NoteInput::new("capture", &title, &summary, &details)
            .with_files(rel_files.clone())
            .with_tags(vec!["capture".into(), "browser".into(), kind.clone()]);
        match notes::append_entry(ws, ws, &actor, input) {
            Ok(_) => note_appended = true,
            Err(err) => eprintln!("[ionity-fusion] bridge could not append capture note: {err:#}"),
        }
    }

    let message = if workspace.is_some() && note_appended {
        format!("Saved to {} and logged to .ionity.ai.", display_path(inbox))
    } else if workspace.is_some() {
        format!("Saved to {}. Open Fusion to index the new capture.", display_path(inbox))
    } else {
        format!("Saved to {}. Open a workspace in Fusion and send again to file captures in its inbox and .ionity.ai.", display_path(inbox))
    };
    Ok(json!({
        "ok": true,
        "title": title,
        "kind": kind,
        "workspace": workspace.map(display_path),
        "inbox": display_path(inbox),
        "files": rel_files,
        "absolute_files": abs_files.iter().map(|p| display_path(p)).collect::<Vec<_>>(),
        "note_appended": note_appended,
        "message": message
    }))
}

fn save_capture(payload: &Value) -> Result<Value> {
    let settings = load_settings();
    let workspace = settings.active_workspace.as_ref().map(PathBuf::from).filter(|p| p.is_dir());
    let inbox = match &workspace {
        Some(ws) => ws.join("inbox"),
        None => fallback_downloads(&settings),
    };
    write_capture(payload, &settings, &inbox, workspace.as_deref())
}

fn handle_message(payload: &Value) -> Value {
    match payload.get("action").and_then(|v| v.as_str()).unwrap_or("capture") {
        "ping" => json!({
            "ok": true,
            "app": "Ionity Fusion",
            "version": env!("CARGO_PKG_VERSION"),
            "host": HOST_NAME
        }),
        "capture" => match save_capture(payload) {
            Ok(value) => value,
            Err(err) => json!({ "ok": false, "error": format!("{err:#}") }),
        },
        other => json!({ "ok": false, "error": format!("Unknown native bridge action '{other}'.") }),
    }
}

/// Entry point for `ionity-fusion --native-bridge`. Reads framed JSON messages from stdin and writes
/// framed JSON responses to stdout until the extension closes the pipe.
pub fn run() -> i32 {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut input = stdin.lock();
    let mut output = stdout.lock();
    loop {
        match read_message(&mut input) {
            Ok(Some(payload)) => {
                let response = handle_message(&payload);
                if let Err(err) = write_message(&mut output, &response) {
                    eprintln!("[ionity-fusion] native bridge write failed: {err}");
                    return 1;
                }
            }
            Ok(None) => return 0,
            Err(err) => {
                let _ = write_message(&mut output, &json!({ "ok": false, "error": err.to_string() }));
                return 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn native_message_framing_roundtrip() {
        let payload = json!({"action": "ping", "text": "héllo"});
        let mut buf: Vec<u8> = Vec::new();
        write_message(&mut buf, &payload).unwrap();
        assert_eq!(u32::from_ne_bytes(buf[..4].try_into().unwrap()) as usize, buf.len() - 4);
        let mut cursor = Cursor::new(buf);
        let decoded = read_message(&mut cursor).unwrap().unwrap();
        assert_eq!(decoded, payload);
        assert!(read_message(&mut cursor).unwrap().is_none());
    }

    #[test]
    fn capture_writes_markdown_image_and_folder_note() {
        let base = std::env::temp_dir().join(format!("ionity-bridge-test-{}", uuid::Uuid::new_v4()));
        let ws = base.join("workspace");
        let inbox = ws.join("inbox");
        fs::create_dir_all(&inbox).unwrap();
        let settings = Settings::default();
        // 1x1 transparent PNG
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z5ZkAAAAASUVORK5CYII=";
        let payload = json!({
            "action": "capture",
            "title": "Canva — Brand board",
            "url": "https://www.canva.com/design/example",
            "kind": "ocr",
            "text": "OCR line one\nOCR line two",
            "image": format!("data:image/png;base64,{png}")
        });
        let result = write_capture(&payload, &settings, &inbox, Some(&ws)).unwrap();
        assert_eq!(result["ok"], true);
        assert_eq!(result["note_appended"], true);
        let files = result["files"].as_array().unwrap();
        assert_eq!(files.len(), 2);
        let md_rel = files[0].as_str().unwrap();
        let img_rel = files[1].as_str().unwrap();
        let md = fs::read_to_string(ws.join(md_rel)).unwrap();
        assert!(md.contains("Canva — Brand board"));
        assert!(md.contains("https://www.canva.com/design/example"));
        assert!(md.contains("OCR line one"));
        let img = fs::read(ws.join(img_rel)).unwrap();
        assert!(img.starts_with(&[0x89, b'P', b'N', b'G']));
        let note = fs::read_to_string(ws.join(".ionity.ai")).unwrap();
        assert!(note.contains("Canva — Brand board"));
        assert!(note.contains("capture"));
        let _ = fs::remove_dir_all(&base);
    }
}
