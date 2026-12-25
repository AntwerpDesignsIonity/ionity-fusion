use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

use regex::Regex;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::models::ChatMessage;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, now_iso, truncate_chars, write_atomic};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReportEvent {
    pub timestamp: String,
    pub kind: String,
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatReport {
    pub session_id: String,
    pub title: String,
    pub created_at: String,
    pub message_count: usize,
    pub user_messages: usize,
    pub assistant_messages: usize,
    pub file_links: Vec<String>,
    pub web_urls: Vec<String>,
    pub shared_items: Vec<String>,
    pub stripped_for_ml: Vec<String>,
    pub enhanced_items: Vec<String>,
    pub index_notes_count: usize,
    pub aed_cost: f64,
    pub events: Vec<ReportEvent>,
}

fn strip_for_ml(text: &str) -> String {
    let email_re = Regex::new(r"\b[A-Za-z0-9._%+-]{2,48}@[A-Za-z0-9.-]{2,64}\.[A-Za-z]{2,12}\b").unwrap();
    let token_re = Regex::new(r"(?i)(?:sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{12,}|Bearer\s+[A-Za-z0-9._-]{16,})").unwrap();
    let phone_re = Regex::new(r"\+?\b\d[\d\s-]{8,14}\d\b").unwrap();
    let mut out = email_re.replace_all(text, "[EMAIL_REDACTED]").to_string();
    out = token_re.replace_all(&out, "[TOKEN_REDACTED]").to_string();
    out = phone_re.replace_all(&out, "[PHONE_REDACTED]").to_string();
    out
}

fn enrich_metadata(text: &str, session_title: &str, mode: &str) -> String {
    let clean = text.split_whitespace().take(24).collect::<Vec<_>>().join(" ");
    format!("#{} · mode:{} · signals: {} words · {}", session_title, mode, text.split_whitespace().count(), truncate_chars(&clean, 120))
}

pub fn build_chat_report(state: &AppState, session_id: &str) -> Result<ChatReport, String> {
    let (session, activities, files_indexed_for_ws, policy_aed) = state.vault_read(|vault| {
        let sess = vault
            .chats
            .iter()
            .find(|c| c.id == session_id)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("Conversation not found."))?;
        let since = sess.created_at.clone();
        let events: Vec<ReportEvent> = vault
            .activity
            .iter()
            .filter(|a| a.timestamp >= since)
            .map(|a| ReportEvent { timestamp: a.timestamp.clone(), kind: a.kind.clone(), detail: a.detail.clone() })
            .collect();
        let files_n = vault.files.len();
        let aed = vault.activity.len() as f64 * 0.014;
        Ok((sess, events, files_n, aed))
    })?;

    let url_re = Regex::new(r#"https?://[^\s)\]"'<>]+"#).unwrap();
    let path_re = Regex::new(r"(?:^|[\s(])((?:[A-Za-z]:\\|\.?/)?[A-Za-z0-9_.-]+(?:[/\\][A-Za-z0-9_.-]+)+\.[A-Za-z0-9]{1,8})").unwrap();

    let mut file_links = BTreeSet::new();
    let mut web_urls = BTreeSet::new();
    let mut shared = BTreeSet::new();
    let mut stripped = BTreeSet::new();
    let mut enhanced = BTreeSet::new();
    let mut user_messages = 0usize;
    let mut assistant_messages = 0usize;

    for (idx, msg) in session.messages.iter().enumerate() {
        if msg.role == "user" { user_messages += 1; } else if msg.role == "assistant" { assistant_messages += 1; }
        for a in &msg.attachments {
            shared.insert(a.clone());
        }
        for t in &msg.tools {
            if let Some(p) = &t.path { file_links.insert(p.clone()); }
            if let Some(cmd) = &t.command { enhanced.insert(format!("command: {}", truncate_chars(cmd, 90))); }
        }
        for m in url_re.find_iter(&msg.content) {
            web_urls.insert(m.as_str().trim_end_matches(['.', ',', ')']).to_string());
        }
        for cap in path_re.captures_iter(&msg.content) {
            if let Some(m) = cap.get(1) {
                let p = m.as_str().replace('\\', "/");
                if p.len() > 3 && !p.starts_with("http") {
                    file_links.insert(p);
                }
            }
        }
        let stripped_text = strip_for_ml(&msg.content);
        if stripped_text != msg.content {
            if stripped_text.contains("[EMAIL_REDACTED]") { stripped.insert("PII emails redacted".into()); }
            if stripped_text.contains("[TOKEN_REDACTED]") { stripped.insert("API tokens/secrets masked".into()); }
            if stripped_text.contains("[PHONE_REDACTED]") { stripped.insert("Phone numbers stripped".into()); }
        }
        if !session.title.trim().is_empty() {
            enhanced.insert(enrich_metadata(&msg.content, &session.title, &msg.mode));
        }
        if idx == 0 && msg.role == "user" {
            enhanced.insert(format!("opening intent classified · {} chars", msg.content.len()));
        }
    }

    let index_notes = state
        .load_settings()
        .active_workspace
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .map(|root| walk_count_notes(&root))
        .unwrap_or(0);

    Ok(ChatReport {
        session_id: session_id.to_string(),
        title: session.title.clone(),
        created_at: session.created_at.clone(),
        message_count: session.messages.len(),
        user_messages,
        assistant_messages,
        file_links: file_links.into_iter().collect(),
        web_urls: web_urls.into_iter().collect(),
        shared_items: shared.into_iter().collect(),
        stripped_for_ml: stripped.into_iter().collect(),
        enhanced_items: enhanced.into_iter().collect(),
        index_notes_count: index_notes,
        aed_cost: (policy_aed * 100.0).round() / 100.0,
        events: activities.into_iter().rev().take(40).collect(),
    })
}

fn walk_count_notes(root: &std::path::Path) -> usize {
    walkdir::WalkDir::new(root)
        .max_depth(5)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 { return true; }
            if e.file_type().is_dir() { return !crate::util::is_ignored_dir(&e.file_name().to_string_lossy()); }
            true
        })
        .flatten()
        .filter(|e| e.file_type().is_file() && (e.file_name() == ".ionity.ai" || e.file_name().to_string_lossy().ends_with(".ionity.ai")))
        .count()
}

#[tauri::command]
pub fn chat_report_get(state: State<'_, AppState>, session_id: String) -> Result<ChatReport, String> {
    build_chat_report(&state, &session_id)
}

pub fn report_to_markdown(r: &ChatReport) -> String {
    let mut md = String::new();
    md.push_str(&format!("# Ionity Fusion — Chat Reality Report: {}\n\n", r.title));
    md.push_str(&format!("- **Generated:** {}\n- **Session:** `{}`\n- **Messages:** {} ({} user, {} assistant)\n- **Indexed notes / folders:** {}\n- **Policy cost estimate:** {} AED (POL 986 AED)\n\n", now_iso(), r.session_id, r.message_count, r.user_messages, r.assistant_messages, r.index_notes_count, r.aed_cost));
    md.push_str(&format!("## Live File Links ({})\n{}\n\n", r.file_links.len(), if r.file_links.is_empty() { "None".into() } else { r.file_links.iter().map(|f| format!("- `{f}`")).collect::<Vec<_>>().join("\n") }));
    md.push_str(&format!("## Web Content Touched ({})\n{}\n\n", r.web_urls.len(), if r.web_urls.is_empty() { "None".into() } else { r.web_urls.iter().map(|u| format!("- {u}")).collect::<Vec<_>>().join("\n") }));
    md.push_str(&format!("## Shared in Chat ({})\n{}\n\n", r.shared_items.len(), if r.shared_items.is_empty() { "None".into() } else { r.shared_items.iter().map(|s| format!("- `{s}`")).collect::<Vec<_>>().join("\n") }));
    md.push_str(&format!("## Stripped / Redacted for ML ({})\n{}\n\n", r.stripped_for_ml.len(), if r.stripped_for_ml.is_empty() { "- No sensitive patterns detected".into() } else { r.stripped_for_ml.iter().map(|s| format!("- {s}")).collect::<Vec<_>>().join("\n") }));
    md.push_str(&format!("## Enhanced / Enriched Metadata ({})\n{}\n\n", r.enhanced_items.len(), if r.enhanced_items.is_empty() { "None".into() } else { r.enhanced_items.iter().map(|s| format!("- {s}")).collect::<Vec<_>>().join("\n") }));
    md.push_str(&format!("## Event Log ({})\n{}", r.events.len(), r.events.iter().map(|e| format!("- `{}` [{}] {}", e.timestamp, e.kind, e.detail)).collect::<Vec<_>>().join("\n")));
    md
}

#[tauri::command]
pub fn chat_report_save_file(state: State<'_, AppState>, session_id: String) -> Result<String, String> {
    let report = build_chat_report(&state, &session_id)?;
    let md = report_to_markdown(&report);
    let root = state
        .load_settings()
        .active_workspace
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(|| state.download_dir());
    let dir = root.join("reports");
    let _ = fs::create_dir_all(&dir);
    let safe = report.title.replace(|c: char| !c.is_ascii_alphanumeric(), "-").trim_matches('-').to_string();
    let path = dir.join(format!("report-{}.md", if safe.is_empty() { "chat".into() } else { safe.chars().take(32).collect::<String>() }));
    write_atomic(&path, md.as_bytes()).map_err(|e| e.to_string())?;
    let shown = display_path(&path);
    let _ = state.vault_write(|v, _| {
        push_activity(v, "export", "Chat reality report saved", &shown, None, None);
        Ok(())
    });
    Ok(shown)
}

#[allow(dead_code)]
fn _msg_kind(_: &ChatMessage) -> &'static str { "" }
