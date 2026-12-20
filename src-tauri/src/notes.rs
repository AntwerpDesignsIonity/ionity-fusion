use crate::models::{
    Actor, AliveSummary, GeoActor, IonityFileView, NoteView, Settings, NOTE_SCHEMA,
};
use crate::util::{
    display_path, escape_html, now_iso, now_utc_compact, sha256_hex_str, short_id, truncate_chars,
    write_atomic,
};
use anyhow::{anyhow, Context, Result};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const NOTE_FILE_NAME: &str = ".ionity.ai";
const GENESIS_HASH: &str = "GENESIS";
const MAX_VIEW_ENTRIES: usize = 250;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct NoteEntry {
    pub seq: u64,
    pub timestamp: String,
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub details: String,
    pub files: Vec<String>,
    pub tags: Vec<String>,
    pub actor: Option<Actor>,
    pub workspace: String,
    pub folder: String,
    pub prev_hash: String,
    pub hash: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct NoteState {
    pub schema: String,
    pub workspace: String,
    pub folder: String,
    pub created_at: String,
    pub updated_at: String,
    pub entries: Vec<NoteEntry>,
}

impl NoteState {
    fn new(workspace: &str, folder: &str) -> Self {
        let now = now_iso();
        Self {
            schema: NOTE_SCHEMA.into(),
            workspace: workspace.into(),
            folder: folder.into(),
            created_at: now.clone(),
            updated_at: now,
            entries: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct NoteInput {
    pub kind: String,
    pub title: String,
    pub summary: String,
    pub details: String,
    pub files: Vec<String>,
    pub tags: Vec<String>,
}

impl NoteInput {
    pub fn new(kind: &str, title: &str, summary: &str, details: &str) -> Self {
        Self {
            kind: kind.into(),
            title: title.into(),
            summary: summary.into(),
            details: details.into(),
            files: Vec::new(),
            tags: Vec::new(),
        }
    }

    pub fn with_files(mut self, files: Vec<String>) -> Self {
        self.files = files;
        self
    }

    pub fn with_tags(mut self, tags: Vec<String>) -> Self {
        self.tags = tags;
        self
    }
}

pub fn actor_from_settings(settings: &Settings) -> Actor {
    let geo = if settings.geo_consent {
        settings.device.geo.as_ref().and_then(|g| {
            if g.status == "ok" {
                Some(GeoActor {
                    city: g.city.clone(),
                    region: g.region.clone(),
                    country: g.country.clone(),
                    country_code: g.country_code.clone(),
                    latitude: g.latitude,
                    longitude: g.longitude,
                    source: g.source.clone(),
                })
            } else {
                None
            }
        })
    } else {
        None
    };
    Actor {
        client_id: settings.device.client_id.clone(),
        device_id: settings.device.device_id.clone(),
        hostname: settings.device.hostname.clone(),
        username: settings.device.username.clone(),
        locale: settings.device.locale.clone(),
        timezone: settings.device.timezone.clone(),
        geo,
    }
}

fn hash_payload(prev_hash: &str, entry: &NoteEntry) -> String {
    let payload = serde_json::json!({
        "seq": entry.seq,
        "timestamp": entry.timestamp,
        "kind": entry.kind,
        "title": entry.title,
        "summary": entry.summary,
        "details": entry.details,
        "files": entry.files,
        "tags": entry.tags,
        "actor": entry.actor,
        "workspace": entry.workspace,
        "folder": entry.folder,
    });
    // serde_json::Value maps use BTreeMap ordering, so this canonical form is stable.
    let canonical = serde_json::to_string(&payload).unwrap_or_default();
    sha256_hex_str(&format!("{prev_hash}\n{canonical}"))
}

pub fn entry_hash(entry: &NoteEntry) -> String {
    hash_payload(&entry.prev_hash, entry)
}

/// Verify ordering, previous-hash links and entry hashes. Returns a human-readable error at the first break.
pub fn verify_chain(entries: &[NoteEntry]) -> std::result::Result<(), String> {
    let mut prev = GENESIS_HASH.to_string();
    for (idx, entry) in entries.iter().enumerate() {
        let expected_seq = idx as u64 + 1;
        if entry.seq != expected_seq {
            return Err(format!("Entry {} has sequence {} instead of {}.", idx + 1, entry.seq, expected_seq));
        }
        if entry.prev_hash != prev {
            return Err(format!("Entry {} ({}) does not link to the previous hash.", entry.seq, entry.title));
        }
        let expected = hash_payload(&entry.prev_hash, entry);
        if expected != entry.hash {
            return Err(format!("Entry {} ({}) failed its SHA-256 integrity check.", entry.seq, entry.title));
        }
        prev = entry.hash.clone();
    }
    Ok(())
}

fn make_entry(state: &NoteState, actor: &Actor, input: &NoteInput) -> NoteEntry {
    let prev_hash = state
        .entries
        .last()
        .map(|e| e.hash.clone())
        .unwrap_or_else(|| GENESIS_HASH.to_string());
    let mut entry = NoteEntry {
        seq: state.entries.len() as u64 + 1,
        timestamp: now_iso(),
        kind: if input.kind.trim().is_empty() { "note".into() } else { input.kind.trim().to_lowercase() },
        title: truncate_chars(input.title.trim(), 160),
        summary: truncate_chars(input.summary.trim(), 600),
        details: input.details.trim().to_string(),
        files: input.files.iter().take(60).cloned().collect(),
        tags: input
            .tags
            .iter()
            .map(|t| t.trim().to_lowercase())
            .filter(|t| !t.is_empty())
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .take(16)
            .collect(),
        actor: Some(actor.clone()),
        workspace: state.workspace.clone(),
        folder: state.folder.clone(),
        prev_hash,
        hash: String::new(),
    };
    entry.hash = hash_payload(&entry.prev_hash, &entry);
    entry
}

fn state_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r#"(?s)<script[^>]*id=["']ionity-ai-state["'][^>]*>(.*?)</script>"#).expect("valid note regex")
    })
}

pub fn parse_native(html: &str) -> Option<NoteState> {
    let caps = state_regex().captures(html)?;
    let json = caps.get(1)?.as_str().trim();
    let state: NoteState = serde_json::from_str(json).ok()?;
    if state.schema != NOTE_SCHEMA {
        return None;
    }
    Some(state)
}

fn note_path_for(folder: &Path) -> PathBuf {
    folder.join(NOTE_FILE_NAME)
}

fn rel_folder(folder: &Path, workspace: &Path) -> String {
    match folder.strip_prefix(workspace) {
        Ok(rel) if !rel.as_os_str().is_empty() => rel.to_string_lossy().replace('\\', "/"),
        _ => ".".into(),
    }
}

fn genesis_input(workspace: &Path, folder: &Path, actor: &Actor, adopted: Option<(&str, &str)>) -> NoteInput {
    let rel = rel_folder(folder, workspace);
    match adopted {
        Some((backup_name, original)) => NoteInput::new(
            "adopted",
            "Existing .ionity.ai preserved and adopted",
            "A pre-existing .ionity.ai file was not in Ionity Fusion format. It was backed up intact and its contents recorded here.",
            &format!(
                "Backup file: {backup_name}\nFolder: {}\nWorkspace: {}\nClient: {} · Device: {}\n\nOriginal content (escaped excerpt, full copy remains in the backup):\n{}",
                display_path(folder),
                display_path(workspace),
                actor.client_id,
                actor.hostname,
                original
            ),
        )
        .with_tags(vec!["genesis".into(), "adopted".into()]),
        None => NoteInput::new(
            "genesis",
            "Folder joined the Ionity ecosystem",
            "Ionity Fusion created this append-only folder note. It records work, files and context so the AI can recall what happened here.",
            &format!(
                "Folder: {}\nFolder (workspace-relative): {rel}\nWorkspace: {}\nClient: {} · Device: {}\nCreated by Ionity Fusion. Entries are append-only and hash-chained.",
                display_path(folder),
                display_path(workspace),
                actor.client_id,
                actor.hostname,
            ),
        )
        .with_tags(vec!["genesis".into()]),
    }
}

fn backup_foreign(note_path: &Path, folder: &Path) -> Result<PathBuf> {
    let stamp = now_utc_compact();
    let mut backup = folder.join(format!("{NOTE_FILE_NAME}.bak-{stamp}"));
    if backup.exists() {
        backup = folder.join(format!("{NOTE_FILE_NAME}.bak-{stamp}-{}", short_id()));
    }
    let bytes = fs::read(note_path).with_context(|| format!("read {}", note_path.display()))?;
    write_atomic(&backup, &bytes)?;
    Ok(backup)
}

/// Parse the existing note, create it when missing, or adopt a foreign file with a backup.
/// Returns (state, created_new, adopted_backup_name).
fn load_or_create(folder: &Path, workspace: &Path, actor: &Actor) -> Result<(NoteState, bool, Option<String>)> {
    let note_path = note_path_for(folder);
    let folder_disp = display_path(folder);
    let workspace_disp = display_path(workspace);

    if note_path.exists() {
        let html = fs::read_to_string(&note_path).with_context(|| format!("read {}", note_path.display()))?;
        if let Some(mut state) = parse_native(&html) {
            verify_chain(&state.entries).map_err(|e| anyhow!("{e} ({})", note_path.display()))?;
            // Heal a touched-updated timestamp or empty entries list in memory only.
            if state.entries.is_empty() {
                let entry = make_entry(&state, actor, &genesis_input(workspace, folder, actor, None));
                state.entries.push(entry);
                state.updated_at = now_iso();
                write_atomic(&note_path, render_html(&state).as_bytes())?;
                return Ok((state, true, None));
            }
            return Ok((state, false, None));
        }
        // Foreign or legacy HTML: back it up, then adopt.
        let backup = backup_foreign(&note_path, folder)?;
        let backup_name = backup.file_name().and_then(|n| n.to_str()).unwrap_or("backup").to_string();
        let excerpt = truncate_chars(&html, 8000);
        let mut state = NoteState::new(&workspace_disp, &folder_disp);
        let entry = make_entry(&state, actor, &genesis_input(workspace, folder, actor, Some((&backup_name, &excerpt))));
        state.entries.push(entry);
        state.updated_at = now_iso();
        write_atomic(&note_path, render_html(&state).as_bytes())?;
        return Ok((state, true, Some(backup_name)));
    }

    let mut state = NoteState::new(&workspace_disp, &folder_disp);
    let entry = make_entry(&state, actor, &genesis_input(workspace, folder, actor, None));
    state.entries.push(entry);
    state.updated_at = now_iso();
    write_atomic(&note_path, render_html(&state).as_bytes())?;
    Ok((state, true, None))
}

/// Append an entry to `folder/.ionity.ai`. History is never removed; the whole file is re-rendered
/// deterministically from the full append-only state.
pub fn append_entry(folder: &Path, workspace: &Path, actor: &Actor, input: NoteInput) -> Result<NoteEntry> {
    let folder = fs::canonicalize(folder).with_context(|| format!("Folder does not exist: {}", folder.display()))?;
    let workspace = fs::canonicalize(workspace).unwrap_or_else(|_| workspace.to_path_buf());
    let (mut state, _created, _adopted) = load_or_create(&folder, &workspace, actor)?;
    let entry = make_entry(&state, actor, &input);
    state.entries.push(entry.clone());
    state.updated_at = entry.timestamp.clone();
    state.workspace = display_path(&workspace);
    state.folder = display_path(&folder);
    write_atomic(&note_path_for(&folder), render_html(&state).as_bytes())?;
    Ok(entry)
}

/// Create `.ionity.ai` in the folder if it is missing. Returns true when a new note was created.
pub fn ensure_note(folder: &Path, workspace: &Path, actor: &Actor) -> Result<bool> {
    let folder = fs::canonicalize(folder).with_context(|| format!("Folder does not exist: {}", folder.display()))?;
    let workspace = fs::canonicalize(workspace).unwrap_or_else(|_| workspace.to_path_buf());
    let (_state, created, _adopted) = load_or_create(&folder, &workspace, actor)?;
    Ok(created)
}

pub fn load_native(note_path: &Path) -> Result<(NoteState, std::result::Result<(), String>)> {
    let html = fs::read_to_string(note_path).with_context(|| format!("read {}", note_path.display()))?;
    let state = parse_native(&html).ok_or_else(|| anyhow!("Not an Ionity Fusion .ionity.ai document."))?;
    let check = verify_chain(&state.entries);
    Ok((state, check))
}

pub fn alive_summary(entries: &[NoteEntry]) -> AliveSummary {
    let mut entry_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut tag_counts: HashMap<String, usize> = HashMap::new();
    let mut recent_files: Vec<String> = Vec::new();
    for entry in entries {
        *entry_counts.entry(entry.kind.clone()).or_insert(0) += 1;
        for tag in &entry.tags {
            *tag_counts.entry(tag.clone()).or_insert(0) += 1;
        }
        for file in &entry.files {
            if !recent_files.contains(file) && recent_files.len() < 10 {
                recent_files.push(file.clone());
            }
        }
    }
    let mut recent_tags: Vec<(String, usize)> = tag_counts.into_iter().collect();
    recent_tags.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    let last = entries.last();
    AliveSummary {
        headline: last
            .map(|e| format!("{} entries · last: {}", entries.len(), e.title))
            .unwrap_or_else(|| "No entries yet".into()),
        last_activity_at: last.map(|e| e.timestamp.clone()).unwrap_or_default(),
        last_activity_title: last.map(|e| e.title.clone()).unwrap_or_default(),
        total_entries: entries.len(),
        recent_files,
        recent_tags: recent_tags.into_iter().take(8).map(|(t, _)| t).collect(),
        entry_counts,
    }
}

pub fn note_view(path: &Path, state: &NoteState, check: std::result::Result<(), String>) -> NoteView {
    let folder_name = Path::new(&state.folder)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("folder")
        .to_string();
    let total = state.entries.len();
    let skip = total.saturating_sub(MAX_VIEW_ENTRIES);
    let mut entries: Vec<NoteEntry> = state.entries.iter().skip(skip).cloned().collect();
    entries.reverse();
    NoteView {
        path: display_path(path),
        folder_name,
        workspace: state.workspace.clone(),
        folder: state.folder.clone(),
        created_at: state.created_at.clone(),
        updated_at: state.updated_at.clone(),
        total_entries: total,
        entries,
        alive: alive_summary(&state.entries),
        valid_chain: check.is_ok(),
        chain_error: check.err(),
        html_size: fs::metadata(path).map(|m| m.len() as usize).unwrap_or(0),
    }
}

/// Read a `.ionity.ai` (or any HTML `.ai`) file as the app's document viewer sees it.
pub fn read_ionity_file(path: &Path) -> Result<IonityFileView> {
    let html = fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    if html.len() > 6 * 1024 * 1024 {
        return Err(anyhow!("This file is larger than 6 MB and cannot be previewed."));
    }
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("document").to_string();
    match parse_native(&html) {
        Some(state) => {
            let check = verify_chain(&state.entries);
            let view = note_view(path, &state, check);
            Ok(IonityFileView { path: display_path(path), name, native: true, html, note: Some(view) })
        }
        None => Ok(IonityFileView { path: display_path(path), name, native: false, html, note: None }),
    }
}

pub fn read_note_at(folder: &Path) -> Result<NoteView> {
    let path = note_path_for(folder);
    let (state, check) = load_native(&path)?;
    Ok(note_view(&path, &state, check))
}

// ---------------------------------------------------------------------------
// HTML rendering
// ---------------------------------------------------------------------------

const NOTE_CSS: &str = r#"
:root{--navy:#07142d;--blue:#1565c0;--blue2:#2f80ed;--sky:#60a5fa;--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--bg:#f6f8fb;--card:#ffffff;--soft:#eff6ff}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.62 "Segoe UI Variable Text","Segoe UI",Inter,system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--blue);text-decoration:none}
.wrap{max-width:1020px;margin:0 auto;padding:36px 26px 64px}
.hero{background:linear-gradient(135deg,#07142d 0%,#0d2d66 62%,#1565c0 100%);color:#fff;border-radius:22px;padding:30px 32px;position:relative;overflow:hidden;box-shadow:0 18px 40px -24px rgba(7,20,45,.55)}
.hero:after{content:"";position:absolute;right:-70px;top:-80px;width:260px;height:260px;border-radius:50%;background:radial-gradient(circle,rgba(96,165,250,.48),rgba(96,165,250,0) 68%)}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:11.5px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#bfdbfe;margin-bottom:10px}
.dot{width:7px;height:7px;border-radius:50%;background:#60a5fa;box-shadow:0 0 0 4px rgba(96,165,250,.22)}
h1{margin:0 0 6px;font-size:29px;line-height:1.18;letter-spacing:-.02em;font-weight:680}
.sub{color:#cbd5e1;font-size:13.5px;margin:0 0 18px;max-width:700px}
.meta{display:flex;flex-wrap:wrap;gap:8px}
.chip{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.16);border-radius:999px;padding:5px 11px;font-size:12px;color:#e2e8f0}
section{margin-top:26px}
h2{font-size:13px;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);margin:0 0 12px;font-weight:700}
.grid{display:grid;grid-template-columns:1.15fr .85fr;gap:16px}
@media(max-width:760px){.grid{grid-template-columns:1fr}.wrap{padding:20px 14px 44px}.hero{padding:24px 20px}h1{font-size:23px}}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;box-shadow:0 8px 24px -22px rgba(15,23,42,.35)}
.card h3{margin:0 0 8px;font-size:14px;letter-spacing:-.01em}
.card p{margin:0;color:#334155;font-size:13.5px}
.stat{display:flex;gap:22px;flex-wrap:wrap;margin-top:4px}
.stat b{display:block;font-size:22px;letter-spacing:-.02em;color:var(--navy);line-height:1.2}
.stat span{font-size:11.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.07em;font-weight:600}
.pills{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.pill{font-size:11.5px;font-weight:600;padding:4px 9px;border-radius:999px;background:var(--soft);color:var(--blue);border:1px solid #dbeafe}
.pill.gray{background:#f1f5f9;color:#475569;border-color:#e2e8f0}
.feed{display:flex;flex-direction:column;gap:12px}
.entry{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px;box-shadow:0 8px 24px -24px rgba(15,23,42,.35)}
.entry-head{display:flex;gap:10px;align-items:flex-start;flex-wrap:wrap}
.seq{flex:none;font:600 11px/1 ui-monospace,"Cascadia Code",Consolas,monospace;color:var(--blue);background:var(--soft);border:1px solid #dbeafe;border-radius:8px;padding:6px 7px;margin-top:1px}
.entry-title{margin:0;font-size:15.5px;line-height:1.35;letter-spacing:-.01em;flex:1;min-width:200px}
.kind{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;padding:4px 8px;border-radius:6px;background:#f1f5f9;color:#475569}
.kind.index,.kind.chat,.kind.agent,.kind.rag{background:#eff6ff;color:#1d4ed8}
.kind.files,.kind.workspace{background:#ecfdf5;color:#047857}
.kind.memory,.kind.mcp,.kind.skill,.kind.legal{background:#f5f3ff;color:#6d28d9}
.entry-meta{font-size:12px;color:var(--muted);margin:5px 0 0;width:100%;display:flex;flex-wrap:wrap;gap:4px 12px}
.entry-summary{margin:10px 0 0;color:#1e293b;font-size:14px}
.details{margin-top:10px;padding:11px 13px;background:#f8fafc;border:1px solid #eef2f7;border-radius:10px;color:#334155;font-size:13px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.files{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.hash{font:11px/1.5 ui-monospace,"Cascadia Code",Consolas,monospace;color:#94a3b8;margin-top:10px;word-break:break-all}
footer{margin-top:30px;color:var(--muted);font-size:12px;text-align:center}
.brandline{font-weight:650;color:#334155}
.badge-ok{color:#047857;font-weight:600}
.badge-bad{color:#b91c1c;font-weight:600}
@media print{body{background:#fff}.hero{box-shadow:none}.entry{break-inside:avoid}}
"#;

fn kind_class(kind: &str) -> String {
    let slug: String = kind
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if matches!(slug.as_str(), "index" | "chat" | "agent" | "rag" | "files" | "workspace" | "memory" | "mcp" | "skill" | "legal") {
        slug
    } else {
        String::new()
    }
}

fn render_details(details: &str) -> String {
    escape_html(details).replace('\n', "<br/>")
}

pub fn render_html(state: &NoteState) -> String {
    use std::fmt::Write as _;
    let folder_name = Path::new(&state.folder)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("folder");
    let alive = alive_summary(&state.entries);
    let check = verify_chain(&state.entries);
    let mut out = String::with_capacity(8192 + state.entries.len() * 900);
    out.push_str("<!doctype html>\n<html lang=\"en\" data-ionity-ai=\"1.0\">\n<head>\n<meta charset=\"utf-8\"/>\n");
    out.push_str("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"/>\n");
    let _ = writeln!(out, "<title>.ionity.ai — {}</title>", escape_html(folder_name));
    out.push_str("<meta name=\"generator\" content=\"Ionity Fusion 1.0.0\"/>\n");
    out.push_str("<meta name=\"ionity-ai:schema\" content=\"ionity.ai/1.0\"/>\n");
    let _ = writeln!(out, "<meta name=\"ionity-ai:workspace\" content=\"{}\"/>", escape_html(&state.workspace));
    let _ = writeln!(out, "<meta name=\"ionity-ai:folder\" content=\"{}\"/>", escape_html(&state.folder));
    let _ = writeln!(out, "<meta name=\"ionity-ai:updated\" content=\"{}\"/>", escape_html(&state.updated_at));
    out.push_str("<style>");
    out.push_str(NOTE_CSS);
    out.push_str("</style>\n</head>\n<body>\n<div class=\"wrap\">\n<header class=\"hero\">\n");
    out.push_str("<div class=\"eyebrow\"><span class=\"dot\"></span>Ionity Fusion · Folder memory</div>\n");
    let _ = writeln!(out, "<h1>{}</h1>", escape_html(folder_name));
    out.push_str("<p class=\"sub\">This is an ordinary HTML document saved as <strong>.ionity.ai</strong>. It is the living, append-only memory of this folder: what happened, what is alive now, and who did the work.</p>\n");
    out.push_str("<div class=\"meta\">\n");
    let _ = writeln!(out, "<span class=\"chip\">Append-only</span><span class=\"chip\">{} entries</span><span class=\"chip\">Updated {}</span><span class=\"chip\">Created {}</span>", alive.total_entries, escape_html(&state.updated_at), escape_html(&state.created_at));
    let chain_chip = if check.is_ok() {
        "<span class=\"chip\">SHA-256 chain intact</span>".to_string()
    } else {
        "<span class=\"chip\">Chain needs review</span>".to_string()
    };
    out.push_str(&chain_chip);
    out.push_str("\n</div>\n</header>\n");

    // Overview
    out.push_str("<section id=\"overview\">\n<h2>What is alive in this folder</h2>\n<div class=\"grid\">\n");
    out.push_str("<div class=\"card\">\n<h3>Living memory</h3>\n");
    let _ = writeln!(out, "<p>{}</p>", escape_html(&format!(
        "Last activity: {}. {}",
        if alive.last_activity_at.is_empty() { "—".into() } else { alive.last_activity_at.clone() },
        if check.is_ok() { "The hash chain is intact, so every entry below is accounted for." } else { "Warning: the hash chain did not verify. Treat this note as untrusted until reviewed." }
    )));
    if !recent_kinds_text(&alive.entry_counts).is_empty() {
        let _ = writeln!(out, "<div class=\"pills\">{}</div>", recent_kinds_text(&alive.entry_counts));
    }
    out.push_str("</div>\n<div class=\"card\">\n<h3>At a glance</h3>\n<div class=\"stat\">\n");
    let _ = writeln!(out, "<div><b>{}</b><span>Log entries</span></div>", alive.total_entries);
    let _ = writeln!(out, "<div><b>{}</b><span>Kinds of work</span></div>", alive.entry_counts.len());
    let _ = writeln!(out, "<div><b>{}</b><span>Recent files</span></div>", alive.recent_files.len());
    out.push_str("</div>\n");
    if !alive.recent_tags.is_empty() {
        let pills: Vec<String> = alive.recent_tags.iter().map(|t| format!("<span class=\"pill gray\">#{}</span>", escape_html(t))).collect();
        let _ = writeln!(out, "<div class=\"pills\">{}</div>", pills.join(""));
    }
    out.push_str("</div>\n</div>\n");
    if !alive.recent_files.is_empty() {
        let pills: Vec<String> = alive.recent_files.iter().map(|f| format!("<span class=\"pill\">{}</span>", escape_html(f))).collect();
        let _ = writeln!(out, "<div class=\"card\" style=\"margin-top:16px\"><h3>Recently touched files</h3><div class=\"pills\">{}</div></div>", pills.join(""));
    }
    if let Err(err) = &check {
        let _ = writeln!(out, "<div class=\"card\" style=\"margin-top:16px;border-color:#fecaca;background:#fef2f2\"><h3>Integrity check</h3><p>{}</p></div>", escape_html(err));
    }
    out.push_str("</section>\n");

    // Log newest first for readers; the JSON state keeps chronological order.
    out.push_str("<section id=\"log\">\n<h2>Append-only log · newest first</h2>\n<div class=\"feed\">\n");
    for entry in state.entries.iter().rev() {
        let _ = writeln!(out, "<article class=\"entry\" id=\"e-{:06}\" data-seq=\"{}\" data-kind=\"{}\">", entry.seq, entry.seq, escape_html(&entry.kind));
        out.push_str("<div class=\"entry-head\">\n");
        let _ = writeln!(out, "<span class=\"seq\">#{:04}</span>", entry.seq);
        let _ = writeln!(out, "<h3 class=\"entry-title\">{}</h3>", escape_html(&entry.title));
        let kc = kind_class(&entry.kind);
        let _ = writeln!(out, "<span class=\"kind {}\">{}</span>", kc, escape_html(&entry.kind));
        out.push_str("</div>\n<div class=\"entry-meta\">\n");
        let _ = write!(out, "<span>{}</span>", escape_html(&entry.timestamp));
        if let Some(actor) = &entry.actor {
            let mut who = format!("{} on {}", actor.username, actor.hostname);
            if let Some(geo) = &actor.geo {
                let place: Vec<&str> = [geo.city.as_str(), geo.region.as_str(), geo.country.as_str()].into_iter().filter(|s| !s.is_empty()).collect();
                if !place.is_empty() {
                    who.push_str(&format!(" · {}", place.join(", ")));
                }
            }
            let _ = write!(out, "<span>{}</span><span>client {}</span>", escape_html(&who), escape_html(&truncate_chars(&actor.client_id, 13)));
        }
        out.push_str("\n</div>\n");
        if !entry.summary.is_empty() {
            let _ = writeln!(out, "<p class=\"entry-summary\">{}</p>", escape_html(&entry.summary));
        }
        if !entry.details.is_empty() {
            let _ = writeln!(out, "<div class=\"details\">{}</div>", render_details(&entry.details));
        }
        if !entry.files.is_empty() {
            let pills: Vec<String> = entry.files.iter().map(|f| format!("<span class=\"pill\">{}</span>", escape_html(f))).collect();
            let _ = writeln!(out, "<div class=\"files\">{}</div>", pills.join(""));
        }
        if !entry.tags.is_empty() {
            let pills: Vec<String> = entry.tags.iter().map(|t| format!("<span class=\"pill gray\">#{}</span>", escape_html(t))).collect();
            let _ = writeln!(out, "<div class=\"files\">{}</div>", pills.join(""));
        }
        let _ = writeln!(out, "<div class=\"hash\">hash {} · prev {}</div>", escape_html(&entry.hash), escape_html(&truncate_chars(&entry.prev_hash, 20)));
        out.push_str("</article>\n");
    }
    out.push_str("</div>\n</section>\n");
    out.push_str("<footer>\n<div class=\"brandline\">Ionity Fusion · .ionity.ai is plain HTML that opens in any browser</div>\n");
    let _ = writeln!(out, "<div>Policy 986 AED · Licence AED 900 · Generated {} · This log is append-only; entries are never removed.</div>", escape_html(&state.updated_at));
    out.push_str("</footer>\n</div>\n");
    let json = serde_json::to_string(state).unwrap_or_else(|_| "{}".into()).replace('<', "\\u003c");
    let _ = writeln!(out, "<script type=\"application/json\" id=\"ionity-ai-state\">{json}</script>");
    out.push_str("</body>\n</html>\n");
    out
}

fn recent_kinds_text(counts: &BTreeMap<String, usize>) -> String {
    let mut items: Vec<(&String, &usize)> = counts.iter().collect();
    items.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
    items
        .into_iter()
        .take(8)
        .map(|(k, v)| format!("<span class=\"pill\">{k} · {v}</span>"))
        .collect::<Vec<_>>()
        .join("")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::DeviceInfo;

    fn actor() -> Actor {
        Actor {
            client_id: "client-test".into(),
            device_id: "device-test".into(),
            hostname: "WORKSTATION".into(),
            username: "tester".into(),
            locale: "en-ZA".into(),
            timezone: "Africa/Johannesburg".into(),
            geo: None,
        }
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ionity-fusion-test-{name}-{}", short_id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn note_is_append_only_html_and_verifies() {
        let root = temp_dir("notes");
        let sub = root.join("src");
        fs::create_dir_all(&sub).unwrap();
        let a = actor();
        assert!(ensure_note(&root, &root, &a).unwrap());
        let e1 = append_entry(&root, &root, &a, NoteInput::new("index", "Indexed", "3 files", "details here")).unwrap();
        let e2 = append_entry(&root, &root, &a, NoteInput::new("note", "Second", "more work", "more details")).unwrap();
        assert_eq!(e1.seq, 2);
        assert_eq!(e2.seq, 3);
        assert_eq!(e2.prev_hash, e1.hash);
        let path = root.join(".ionity.ai");
        let html = fs::read_to_string(&path).unwrap();
        assert!(html.starts_with("<!doctype html>"));
        let state = parse_native(&html).expect("native state parses");
        assert_eq!(state.entries.len(), 3);
        assert!(verify_chain(&state.entries).is_ok());
        // Reload through the full ensure path and append again: old entries must persist.
        ensure_note(&root, &root, &a).unwrap();
        let e3 = append_entry(&sub, &root, &a, NoteInput::new("note", "Sub work", "", "sub folder detail")).unwrap();
        assert_eq!(e3.seq, 2);
        let root_state = parse_native(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(root_state.entries.len(), 3);
        assert_eq!(root_state.entries[1].title, "Indexed");
        assert_eq!(root_state.entries[2].title, "Second");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn foreign_note_is_backed_up_not_destroyed() {
        let root = temp_dir("foreign");
        let original = "<html><body>My existing notes, not Fusion format</body></html>";
        fs::write(root.join(".ionity.ai"), original).unwrap();
        let a = actor();
        let entry = append_entry(&root, &root, &a, NoteInput::new("note", "After adoption", "", "")).unwrap();
        assert_eq!(entry.seq, 2);
        let backups: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".ionity.ai.bak-"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(backups[0].path()).unwrap(), original);
        let state = parse_native(&fs::read_to_string(root.join(".ionity.ai")).unwrap()).unwrap();
        assert_eq!(state.entries[0].kind, "adopted");
        assert!(state.entries[0].details.contains("existing notes"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tampering_is_detected() {
        let root = temp_dir("tamper");
        let a = actor();
        ensure_note(&root, &root, &a).unwrap();
        let path = root.join(".ionity.ai");
        let html = fs::read_to_string(&path).unwrap();
        let mut state = parse_native(&html).unwrap();
        state.entries[0].title = "Tampered title".into();
        let err = verify_chain(&state.entries).unwrap_err();
        assert!(err.contains("integrity"));
        // Ensure an appending path refuses to extend a broken chain.
        let mut tampered_html = html.clone();
        tampered_html = tampered_html.replace("Folder joined the Ionity ecosystem", "Tampered title");
        fs::write(&path, tampered_html).unwrap();
        let res = append_entry(&root, &root, &a, NoteInput::new("note", "Should fail", "", ""));
        assert!(res.is_err());
        let _ = fs::remove_dir_all(&root);
    }
}
