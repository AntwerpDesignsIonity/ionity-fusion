use crate::models::{SkillExport, SkillFile, SkillRecord, VaultData};
use crate::util::{now_iso, slugify, write_atomic};
use anyhow::{anyhow, Context, Result};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_SKILL_FILES: usize = 200;
const MAX_SKILL_FILE_BYTES: u64 = 1024 * 1024;

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn parse_frontmatter(markdown: &str) -> (HashMap<String, String>, String) {
    let mut meta = HashMap::new();
    let text = markdown.strip_prefix('\u{feff}').unwrap_or(markdown).replace("\r\n", "\n");
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let header = &rest[..end];
            for line in header.lines() {
                if let Some((key, value)) = line.split_once(':') {
                    let value = value.trim().trim_matches('"').trim_matches('\'').to_string();
                    meta.insert(key.trim().to_ascii_lowercase(), value);
                }
            }
            let body = rest[end + 4..].trim_start_matches('\n').trim().to_string();
            return (meta, body);
        }
    }
    (meta, text.trim().to_string())
}

pub fn read_skill_md(folder: &Path) -> Result<(String, String, String)> {
    let path = folder.join("SKILL.md");
    if !path.is_file() {
        return Err(anyhow!("No SKILL.md found in {}", folder.display()));
    }
    let text = fs::read_to_string(&path).with_context(|| format!("read {}", path.display()))?;
    let (meta, body) = parse_frontmatter(&text);
    let fallback_name = folder.file_name().and_then(|n| n.to_str()).unwrap_or("Skill").replace('-', " ");
    let name = meta.get("name").filter(|s| !s.is_empty()).cloned().unwrap_or(fallback_name);
    let description = meta
        .get("description")
        .filter(|s| !s.is_empty())
        .cloned()
        .unwrap_or_else(|| "Imported Fusion skill".into());
    Ok((name, description, body))
}

pub fn skill_markdown(name: &str, description: &str, instructions: &str) -> String {
    format!("---\nname: {}\ndescription: {}\n---\n\n{}\n", name.replace('\n', " "), description.replace('\n', " "), instructions.trim())
}

pub fn read_instructions(skills_dir: &Path, id: &str) -> Result<String> {
    if !valid_id(id) {
        return Err(anyhow!("Invalid skill id."));
    }
    let folder = skills_dir.join(id);
    let (_name, _desc, body) = read_skill_md(&folder)?;
    Ok(body)
}

fn copy_dir_recursive(src: &Path, dst: &Path, counter: &mut usize) -> Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".git" || name == "node_modules" || name == "__pycache__" {
            continue;
        }
        let from = entry.path();
        let to = dst.join(&name);
        let meta = fs::metadata(&from)?;
        if meta.is_dir() {
            copy_dir_recursive(&from, &to, counter)?;
        } else if meta.is_file() {
            if *counter >= MAX_SKILL_FILES {
                continue;
            }
            if meta.len() > MAX_SKILL_FILE_BYTES {
                continue;
            }
            fs::copy(&from, &to)?;
            *counter += 1;
        }
    }
    Ok(())
}

/// Copy missing built-in skill folders from the bundle into the user's skills directory.
pub fn ensure_builtin_files(resource_skills: &Path, data_skills: &Path) -> Result<()> {
    if !resource_skills.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(data_skills)?;
    for entry in fs::read_dir(resource_skills)? {
        let entry = entry?;
        let folder = entry.path();
        if !folder.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().to_string();
        let target = data_skills.join(&id);
        if !target.join("SKILL.md").is_file() {
            let mut counter = 0;
            copy_dir_recursive(&folder, &target, &mut counter)?;
        }
    }
    Ok(())
}

/// Human-friendly titles for the bundled skills. Their frontmatter names stay as stable slugs so
/// OpenCode and Claude skill discovery keeps working; the UI shows these titles instead.
fn builtin_display_name(id: &str, fallback: &str) -> String {
    match id {
        "folder-notes" => "Folder notes".into(),
        "rag-memory" => "RAG memory".into(),
        "security-review" => "Security review".into(),
        "mcp-connectors" => "MCP connectors".into(),
        "ionity-brand" => "Ionity brand".into(),
        _ => fallback.to_string(),
    }
}

/// Make sure the vault knows about every bundled skill. Keeps user enable/disable state.
pub fn sync_builtin_records(resource_skills: &Path, data_skills: &Path, vault: &mut VaultData) -> Result<()> {
    ensure_builtin_files(resource_skills, data_skills)?;
    if !resource_skills.is_dir() {
        return Ok(());
    }
    let now = now_iso();
    for entry in fs::read_dir(resource_skills)? {
        let entry = entry?;
        let folder = entry.path();
        if !folder.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().to_string();
        let Ok((parsed_name, description, _body)) = read_skill_md(&data_skills.join(&id)) else {
            continue;
        };
        let name = builtin_display_name(&id, &parsed_name);
        if let Some(existing) = vault.skills.iter_mut().find(|s| s.id == id) {
            existing.name = name;
            existing.description = description;
            existing.builtin = true;
            if existing.created_at.is_empty() {
                existing.created_at = now.clone();
            }
        } else {
            vault.skills.push(SkillRecord {
                id: id.clone(),
                name,
                description,
                enabled: true,
                builtin: true,
                created_at: now.clone(),
                updated_at: now.clone(),
            });
        }
    }
    vault.skills.sort_by(|a, b| b.builtin.cmp(&a.builtin).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    Ok(())
}

fn unique_id(base: &str, vault: &VaultData) -> String {
    let base = slugify(base);
    if !vault.skills.iter().any(|s| s.id == base) {
        return base;
    }
    for n in 2..=999 {
        let candidate = format!("{base}-{n}");
        if !vault.skills.iter().any(|s| s.id == candidate) {
            return candidate;
        }
    }
    format!("{base}-{}", crate::util::short_id())
}

pub fn create_skill(
    skills_dir: &Path,
    vault: &mut VaultData,
    name: &str,
    description: &str,
    instructions: &str,
) -> Result<SkillRecord> {
    let name = name.trim();
    if name.is_empty() {
        return Err(anyhow!("Give the skill a name."));
    }
    if instructions.trim().is_empty() {
        return Err(anyhow!("Skill instructions cannot be empty."));
    }
    let id = unique_id(name, vault);
    let folder = skills_dir.join(&id);
    fs::create_dir_all(&folder)?;
    write_atomic(&folder.join("SKILL.md"), skill_markdown(name, description, instructions).as_bytes())?;
    let now = now_iso();
    let record = SkillRecord {
        id,
        name: name.chars().take(80).collect(),
        description: description.trim().chars().take(300).collect(),
        enabled: true,
        builtin: false,
        created_at: now.clone(),
        updated_at: now,
    };
    vault.skills.insert(0, record.clone());
    Ok(record)
}

pub fn import_skill_folder(skills_dir: &Path, vault: &mut VaultData, source: &Path) -> Result<SkillRecord> {
    let source = fs::canonicalize(source).with_context(|| format!("Skill folder not found: {}", source.display()))?;
    if !source.is_dir() {
        return Err(anyhow!("Choose a folder that contains a SKILL.md file."));
    }
    let (name, description, _body) = read_skill_md(&source)?;
    let skills_canon = fs::canonicalize(skills_dir).unwrap_or_else(|_| skills_dir.to_path_buf());
    if source == skills_canon || source.starts_with(&skills_canon) {
        return Err(anyhow!("That folder is already inside Fusion's skills directory."));
    }
    let id = unique_id(&name, vault);
    let dst = skills_dir.join(&id);
    let mut counter = 0;
    copy_dir_recursive(&source, &dst, &mut counter)?;
    if !dst.join("SKILL.md").is_file() {
        let _ = fs::remove_dir_all(&dst);
        return Err(anyhow!("The selected folder has no SKILL.md."));
    }
    let now = now_iso();
    let record = SkillRecord {
        id,
        name: name.chars().take(80).collect(),
        description: description.chars().take(300).collect(),
        enabled: true,
        builtin: false,
        created_at: now.clone(),
        updated_at: now,
    };
    vault.skills.insert(0, record.clone());
    Ok(record)
}

pub fn set_enabled(vault: &mut VaultData, id: &str, enabled: bool) -> Result<SkillRecord> {
    let record = vault.skills.iter_mut().find(|s| s.id == id).ok_or_else(|| anyhow!("Skill not found."))?;
    record.enabled = enabled;
    record.updated_at = now_iso();
    Ok(record.clone())
}

pub fn delete_skill(skills_dir: &Path, vault: &mut VaultData, id: &str) -> Result<()> {
    let record = vault.skills.iter().find(|s| s.id == id).ok_or_else(|| anyhow!("Skill not found."))?;
    if record.builtin {
        return Err(anyhow!("Built-in skills can be disabled but not deleted."));
    }
    if !valid_id(id) {
        return Err(anyhow!("Invalid skill id."));
    }
    let folder = skills_dir.join(id);
    if folder.is_dir() {
        fs::remove_dir_all(&folder).with_context(|| format!("remove {}", folder.display()))?;
    }
    vault.skills.retain(|s| s.id != id);
    Ok(())
}

pub fn export_skills(skills_dir: &Path, vault: &VaultData) -> Vec<SkillExport> {
    let mut out = Vec::new();
    for record in &vault.skills {
        if record.builtin || !valid_id(&record.id) {
            // Built-in skills ship with the app and are re-seeded on import.
            continue;
        }
        let folder = skills_dir.join(&record.id);
        let mut files = Vec::new();
        collect_text_files(&folder, &folder, &mut files);
        out.push(SkillExport { record: record.clone(), files });
    }
    out
}

fn collect_text_files(root: &Path, dir: &Path, files: &mut Vec<SkillFile>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".git" || name == "node_modules" {
            continue;
        }
        if path.is_dir() {
            collect_text_files(root, &path, files);
        } else if path.is_file() && files.len() < MAX_SKILL_FILES {
            let Ok(meta) = fs::metadata(&path) else { continue };
            if meta.len() > MAX_SKILL_FILE_BYTES {
                continue;
            }
            if let Ok(rel) = path.strip_prefix(root) {
                if let Ok(content) = fs::read_to_string(&path) {
                    files.push(SkillFile { path: rel.to_string_lossy().replace('\\', "/"), content });
                }
            }
        }
    }
}

fn safe_relative(rel: &str) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    for segment in rel.replace('\\', "/").split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.contains(':') {
            return None;
        }
        out.push(segment);
    }
    if out.as_os_str().is_empty() {
        None
    } else {
        Some(out)
    }
}

pub fn import_skills_bundle(skills_dir: &Path, vault: &mut VaultData, bundle: &[SkillExport]) -> usize {
    let mut loaded = 0usize;
    let now = now_iso();
    for export in bundle {
        let id = export.record.id.as_str();
        if !valid_id(id) {
            continue;
        }
        if export.record.builtin || export.files.is_empty() {
            continue;
        }
        let folder = skills_dir.join(id);
        let mut wrote_any = false;
        for file in &export.files {
            let Some(rel) = safe_relative(&file.path) else { continue };
            if file.content.len() as u64 > MAX_SKILL_FILE_BYTES {
                continue;
            }
            let target = folder.join(rel);
            if write_atomic(&target, file.content.as_bytes()).is_ok() {
                wrote_any = true;
            }
        }
        if !wrote_any {
            continue;
        }
        if let Some(existing) = vault.skills.iter_mut().find(|s| s.id == id) {
            existing.name = export.record.name.clone();
            existing.description = export.record.description.clone();
            existing.updated_at = now.clone();
            existing.builtin = false;
        } else {
            let mut record = export.record.clone();
            record.builtin = false;
            record.created_at = if record.created_at.is_empty() { now.clone() } else { record.created_at };
            record.updated_at = now.clone();
            vault.skills.insert(0, record);
        }
        loaded += 1;
    }
    loaded
}
