use anyhow::{anyhow, Context, Result};
use chrono::{Local, SecondsFormat, Utc};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub fn now_iso() -> String {
    Local::now().to_rfc3339_opts(SecondsFormat::Millis, false)
}

pub fn now_utc_compact() -> String {
    Utc::now().format("%Y%m%dT%H%M%SZ").to_string()
}

pub fn new_id() -> String {
    Uuid::new_v4().to_string()
}

pub fn short_id() -> String {
    Uuid::new_v4().simple().to_string()[..12].to_string()
}

pub fn sha256_hex_bytes(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

pub fn sha256_hex_str(data: &str) -> String {
    sha256_hex_bytes(data.as_bytes())
}

pub fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn truncate_chars(input: &str, max: usize) -> String {
    if input.chars().count() <= max {
        return input.to_string();
    }
    let mut out: String = input.chars().take(max).collect();
    out.push('…');
    out
}

pub fn slugify(input: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    if out.is_empty() {
        out.push_str("item");
    }
    out.chars().take(64).collect()
}

pub fn text_preview(input: &str, max: usize) -> String {
    let collapsed: Vec<&str> = input.split_whitespace().collect();
    truncate_chars(&collapsed.join(" "), max)
}

/// Write bytes atomically to `path`, replacing any existing file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).with_context(|| format!("create directory {}", parent.display()))?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| anyhow!("invalid file path {}", path.display()))?;
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = path.with_file_name(format!(".{file_name}.tmp-{}-{nonce}", std::process::id()));
    let backup = path.with_file_name(format!(".{file_name}.old-{}-{nonce}", std::process::id()));
    {
        let mut file = fs::File::create(&tmp).with_context(|| format!("create {}", tmp.display()))?;
        file.write_all(bytes)?;
        file.flush()?;
        let _ = file.sync_all();
    }
    if path.exists() {
        // Windows cannot atomically rename over an existing file; move the old one aside first.
        if let Err(err) = fs::rename(path, &backup) {
            let _ = fs::remove_file(&tmp);
            return Err(err).with_context(|| format!("stage existing {}", path.display()));
        }
        if let Err(err) = fs::rename(&tmp, path) {
            let _ = fs::rename(&backup, path);
            let _ = fs::remove_file(&tmp);
            return Err(err).with_context(|| format!("replace {}", path.display()));
        }
        let _ = fs::remove_file(&backup);
    } else if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(err).with_context(|| format!("rename into {}", path.display()));
    }
    Ok(())
}

pub fn workspace_id_for(path: &Path) -> String {
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let normalized = canonical.to_string_lossy().replace('\\', "/").to_lowercase();
    sha256_hex_str(&normalized)[..16].to_string()
}

pub fn normalize_path(path: &Path) -> Result<PathBuf> {
    fs::canonicalize(path).with_context(|| format!("Path does not exist: {}", path.display()))
}

/// Strip Windows' verbatim prefix so paths look normal in the UI and notes.
pub fn display_path(path: &Path) -> String {
    let text = path.to_string_lossy().to_string();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

pub fn file_mtime_secs(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn is_ignored_dir(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | ".hg"
            | ".svn"
            | "node_modules"
            | "target"
            | "dist"
            | "build"
            | "out"
            | ".next"
            | ".nuxt"
            | ".output"
            | ".svelte-kit"
            | ".turbo"
            | ".cache"
            | ".parcel-cache"
            | ".venv"
            | "venv"
            | "env"
            | "__pycache__"
            | "vendor"
            | "coverage"
            | ".idea"
            | ".gradle"
            | ".terraform"
            | "bower_components"
            | ".DS_Store"
    ) || name.starts_with(".ionity-tmp")
}

pub fn is_text_extension(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "md" | "markdown"
            | "mdx"
            | "txt"
            | "text"
            | "rst"
            | "adoc"
            | "ts"
            | "tsx"
            | "mts"
            | "cts"
            | "js"
            | "jsx"
            | "mjs"
            | "cjs"
            | "py"
            | "pyi"
            | "rs"
            | "go"
            | "java"
            | "kt"
            | "kts"
            | "scala"
            | "c"
            | "h"
            | "cc"
            | "cpp"
            | "cxx"
            | "hpp"
            | "cs"
            | "fs"
            | "rb"
            | "php"
            | "swift"
            | "dart"
            | "lua"
            | "r"
            | "sql"
            | "graphql"
            | "gql"
            | "json"
            | "jsonc"
            | "json5"
            | "yaml"
            | "yml"
            | "toml"
            | "ini"
            | "cfg"
            | "conf"
            | "env.example"
            | "html"
            | "htm"
            | "xhtml"
            | "css"
            | "scss"
            | "sass"
            | "less"
            | "xml"
            | "svg"
            | "vue"
            | "svelte"
            | "astro"
            | "sh"
            | "bash"
            | "zsh"
            | "fish"
            | "ps1"
            | "psm1"
            | "bat"
            | "cmd"
            | "dockerfile"
            | "makefile"
            | "cmake"
            | "gradle"
            | "properties"
            | "csv"
            | "tsv"
            | "log"
            | "tex"
            | "proto"
            | "tf"
            | "hcl"
            | "nix"
            | "zig"
            | "nim"
            | "ex"
            | "exs"
            | "erl"
            | "clj"
            | "hs"
            | "ml"
            | "ai"
    )
}

/// Returns true when a path looks like an Ionity note or AI document.
pub fn is_ionity_note_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == ".ionity.ai" || lower.ends_with(".ionity.ai") || lower.ends_with(".ionity.ai.bak")
}

pub fn is_effectively_text_file(path: &Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let lower = name.to_ascii_lowercase();
    if lower == ".ionity.ai" || lower.ends_with(".ionity.ai") || lower == "dockerfile" || lower == "makefile" || lower == "license" || lower == "readme" {
        return true;
    }
    if lower.ends_with(".ai") {
        // .ai documents produced by Ionity Fusion are HTML; Illustrator files are binary.
        return file_starts_with_html(path);
    }
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    is_text_extension(ext) && ext.to_ascii_lowercase() != "ai"
}

pub fn file_starts_with_html(path: &Path) -> bool {
    let Ok(mut file) = fs::File::open(path) else { return false };
    let mut buf = [0u8; 256];
    use std::io::Read;
    let n = file.read(&mut buf).unwrap_or(0);
    let head = String::from_utf8_lossy(&buf[..n]).trim_start().to_ascii_lowercase();
    head.starts_with("<!doctype html") || head.starts_with("<html")
}

pub fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\u{1b}' {
            if matches!(chars.peek(), Some('[')) {
                chars.next();
                for c in chars.by_ref() {
                    if ('@'..='~').contains(&c) {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(ch);
    }
    out
}
