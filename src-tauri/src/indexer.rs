use crate::models::{ChunkDoc, IndexReport, IndexedFile};
use crate::notes::{self, NoteInput};
use crate::rag;
use crate::state::{push_activity, AppState};
use crate::util::{
    display_path, file_mtime_secs, now_iso, sha256_hex_bytes, sha256_hex_str, truncate_chars, workspace_id_for,
};
use anyhow::{anyhow, Context, Result};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;
use walkdir::WalkDir;

const MAX_FILES_PER_SCAN: usize = 6000;
const MAX_TEXT_FILE_BYTES: u64 = 768 * 1024;
const MAX_FOLDER_NOTES: usize = 350;
const CHUNK_CHARS: usize = 1100;

#[derive(Default, Clone, Debug)]
struct FolderDelta {
    added: Vec<String>,
    modified: Vec<String>,
    removed: Vec<String>,
}

fn folder_of(rel_path: &str) -> String {
    match Path::new(rel_path).parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.to_string_lossy().replace('\\', "/"),
        _ => ".".into(),
    }
}

fn display_rel(root: &Path, dir: &Path) -> String {
    match dir.strip_prefix(root) {
        Ok(rel) if !rel.as_os_str().is_empty() => rel.to_string_lossy().replace('\\', "/"),
        _ => ".".into(),
    }
}

fn skip_file_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == ".ionity.ai"
        || lower.starts_with(".ionity.ai.")
        || lower.ends_with(".ionity.ai")
        || lower == "thumbs.db"
        || lower == ".ds_store"
        || lower.starts_with(".ionity-tmp")
}

fn title_for(rel_path: &str, content: &str) -> String {
    for line in content.lines() {
        let trimmed = line.trim().trim_start_matches('#').trim();
        if !trimmed.is_empty() {
            return truncate_chars(trimmed, 90);
        }
    }
    Path::new(rel_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(rel_path)
        .to_string()
}

/// Incrementally index a workspace: changed files are re-chunked and re-embedded, unchanged files keep
/// their vectors, deleted files are removed from the index, and the work is logged in .ionity.ai notes.
pub fn index_workspace(state: &AppState, path: &Path) -> Result<IndexReport> {
    let _scan_guard = state.scan.lock().map_err(|_| anyhow!("Scan lock unavailable"))?;
    let started = Instant::now();
    let root = fs::canonicalize(path).with_context(|| format!("Workspace not found: {}", path.display()))?;
    if !root.is_dir() {
        return Err(anyhow!("Not a folder: {}", root.display()));
    }
    let settings = state.load_settings();
    let actor = notes::actor_from_settings(&settings);
    let workspace_id = workspace_id_for(&root);
    let ws_disp = display_path(&root);
    let indexed_at = now_iso();

    let old_files: Vec<IndexedFile> = state
        .vault_read(|v| Ok(v.files.iter().filter(|f| f.workspace_id == workspace_id).cloned().collect()))
        .map_err(|e| anyhow!(e))?;
    let old_map: HashMap<String, IndexedFile> = old_files.iter().map(|f| (f.rel_path.clone(), f.clone())).collect();

    let mut warnings: Vec<String> = Vec::new();
    let requested_engine = settings.embedding.engine.clone();
    let remote_ok = if requested_engine == "ollama" {
        match rag::ollama_embed(&settings.embedding, "index availability check") {
            Ok(_) => true,
            Err(err) => {
                warnings.push(format!("Ollama embeddings unavailable ({err}); this scan used the offline local vector engine."));
                false
            }
        }
    } else {
        false
    };
    let engine_used = if remote_ok { "ollama".to_string() } else { "local".to_string() };

    let mut scanned = 0usize;
    let mut skipped = 0usize;
    let mut files_indexed = 0usize;
    let mut files_updated = 0usize;
    let mut files_unchanged = 0usize;
    let mut new_files: BTreeMap<String, IndexedFile> = BTreeMap::new();
    let mut new_chunks: Vec<ChunkDoc> = Vec::new();
    let mut changed_rels: HashSet<String> = HashSet::new();
    let mut deltas: BTreeMap<String, FolderDelta> = BTreeMap::new();
    let mut dirs: Vec<PathBuf> = vec![root.clone()];
    let mut hit_cap = false;
    // The generated local AEDi folder (and legacy ml/) keeps bulky vectors/JSONL/frames out of the
    // RAG index, but its readable memory guides — README, BREADCRUMBS (compiled from .ionity.ai
    // folder notes), profile, ways and engagement Markdown — are indexed so semantic search can
    // recall them. Machine dumps stay on disk for export/inspection only.
    let generated_aedi_root = ["AEDi", "ml"]
        .iter()
        .map(|name| root.join(name))
        .find(|dir| {
            dir.is_dir()
                && fs::read_to_string(dir.join("INDEX.json"))
                    .map(|text| text.contains("ionity-aedi-folder/1") || text.contains("ionity-ml-folder/1"))
                    .unwrap_or(false)
        });

    let walker = WalkDir::new(&root)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            if entry.file_type().is_dir() {
                let name = entry.file_name().to_string_lossy();
                if crate::util::is_ignored_dir(&name) || name.starts_with(".ionity-tmp") {
                    return false;
                }
                return true;
            }
            true
        });

    for entry in walker {
        let entry = match entry {
            Ok(e) => e,
            Err(err) => {
                warnings.push(format!("Skipped unreadable path: {err}"));
                continue;
            }
        };
        if entry.depth() == 0 {
            continue;
        }
        let path = entry.path();
        if entry.file_type().is_dir() {
            // Never create folder notes inside the generated AEDi folder (or legacy ml/) — it is a
            // local generated memory store, not part of the project's own folder-note tree.
            let inside_generated = generated_aedi_root.as_ref().map(|aedi| path.starts_with(aedi)).unwrap_or(false);
            if !inside_generated && dirs.len() < MAX_FOLDER_NOTES {
                dirs.push(path.to_path_buf());
            }
            continue;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let rel_path = path.strip_prefix(&root).unwrap_or(path).to_string_lossy().replace('\\', "/");
        if skip_file_name(&name) {
            continue;
        }
        if let Some(aedi_root) = &generated_aedi_root {
            if path.starts_with(aedi_root) {
                let lower_rel = rel_path.to_ascii_lowercase();
                let readable_memory = lower_rel.ends_with("/readme.md")
                    || lower_rel.ends_with("/breadcrumbs.md")
                    || lower_rel.ends_with("/user_profile.md")
                    || lower_rel.ends_with("/ways.md")
                    || lower_rel.ends_with("/engagement.md");
                if !readable_memory {
                    continue;
                }
            }
        }
        if !crate::util::is_effectively_text_file(path) {
            continue;
        }
        if scanned >= MAX_FILES_PER_SCAN {
            hit_cap = true;
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        if meta.len() > MAX_TEXT_FILE_BYTES {
            skipped += 1;
            continue;
        }
        let bytes = match fs::read(path) {
            Ok(b) => b,
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        if bytes.iter().take(1024).any(|b| *b == 0) {
            skipped += 1;
            continue;
        }
        scanned += 1;
        let hash = sha256_hex_bytes(&bytes);
        let size = meta.len();
        let mtime = file_mtime_secs(&meta);

        if let Some(old) = old_map.get(&rel_path) {
            if old.file_hash == hash && old.size == size {
                files_unchanged += 1;
                new_files.insert(rel_path, old.clone());
                continue;
            }
        }

        let content = String::from_utf8_lossy(&bytes).to_string();
        let chunks = rag::chunk_text(&content, CHUNK_CHARS);
        let base_title = title_for(&rel_path, &content);
        let folder = folder_of(&rel_path);
        let mut chunk_count = 0usize;
        for chunk in &chunks {
            let embed_input = format!("{rel_path}\n{base_title}\n{}", chunk.text);
            let (remote, local, engine) = rag::embed_for(&settings.embedding, &embed_input, remote_ok);
            let id = sha256_hex_str(&format!("{workspace_id}:{rel_path}:{}:{hash}", chunk.start_line))[..24].to_string();
            new_chunks.push(ChunkDoc {
                id,
                workspace_id: workspace_id.clone(),
                workspace_path: ws_disp.clone(),
                rel_path: rel_path.clone(),
                folder: folder.clone(),
                title: base_title.clone(),
                content: chunk.text.clone(),
                start_line: chunk.start_line,
                end_line: chunk.end_line,
                file_hash: hash.clone(),
                updated_at: indexed_at.clone(),
                embedding: remote,
                local_embedding: local,
                embed_engine: engine,
            });
            chunk_count += 1;
        }
        let indexed = IndexedFile {
            workspace_id: workspace_id.clone(),
            workspace_path: ws_disp.clone(),
            rel_path: rel_path.clone(),
            file_hash: hash,
            mtime,
            size,
            chunk_count,
            indexed_at: indexed_at.clone(),
        };
        let existed = old_map.contains_key(&rel_path);
        if existed {
            files_updated += 1;
        } else {
            files_indexed += 1;
        }
        let delta = deltas.entry(folder).or_default();
        if existed {
            delta.modified.push(rel_path.clone());
        } else {
            delta.added.push(rel_path.clone());
        }
        changed_rels.insert(rel_path.clone());
        new_files.insert(rel_path, indexed);
    }

    let mut files_removed = 0usize;
    for (rel_path, _old) in &old_map {
        if !new_files.contains_key(rel_path) {
            files_removed += 1;
            changed_rels.insert(rel_path.clone());
            deltas.entry(folder_of(rel_path)).or_default().removed.push(rel_path.clone());
        }
    }
    if hit_cap {
        warnings.push(format!("Workspace exceeds {MAX_FILES_PER_SCAN} text files; only the first {MAX_FILES_PER_SCAN} were indexed."));
    }
    if dirs.len() >= MAX_FOLDER_NOTES {
        warnings.push(format!("Folder notes created for the first {MAX_FOLDER_NOTES} folders."));
    }

    let chunks_added = new_chunks.len();
    let file_snapshot: Vec<IndexedFile> = new_files.values().cloned().collect();
    let changed_for_vault = changed_rels.clone();
    let actor_for_vault = actor.clone();
    let ws_for_vault = ws_disp.clone();
    let warnings_for_vault = warnings.clone();
    state
        .vault_write(|vault, _| {
            vault
                .chunks
                .retain(|c| !(c.workspace_id == workspace_id && changed_for_vault.contains(&c.rel_path)));
            vault.files.retain(|f| f.workspace_id != workspace_id);
            vault.chunks.extend(new_chunks.clone());
            vault.files.extend(file_snapshot.clone());
            let detail = format!(
                "Indexed {} files ({} new, {} updated, {} unchanged) · {} chunks · {} removed · engine: {} · {:.1}s",
                scanned,
                files_indexed,
                files_updated,
                files_unchanged,
                chunks_added,
                files_removed,
                engine_used,
                started.elapsed().as_secs_f32()
            );
            push_activity(vault, "index", &format!("Indexed {}", root.file_name().and_then(|n| n.to_str()).unwrap_or("workspace")), &detail, Some(&ws_for_vault), Some(actor_for_vault.clone()));
            if !warnings_for_vault.is_empty() {
                vault.activity.last_mut().map(|a| a.detail = format!("{detail} · {}", warnings_for_vault.join(" ")));
            }
            Ok(())
        })
        .map_err(|e| anyhow!(e))?;

    // Update the recent workspace summary in settings.
    let _ = state.update_settings(|s| {
        if let Some(recent) = s.recent_workspaces.iter_mut().find(|w| w.workspace_id == workspace_id) {
            recent.files_indexed = new_files.len();
            recent.chunks = chunks_added + vault_chunks_kept(&old_files, &new_files, &changed_rels);
            recent.last_indexed = Some(indexed_at.clone());
        }
    });

    // Local counter kept simple: recount from vault after persist for accurate summary.
    let total_chunks = state
        .vault_read(|v| Ok(v.chunks.iter().filter(|c| c.workspace_id == workspace_id).count()))
        .unwrap_or(chunks_added);
    let _ = state.update_settings(|s| {
        if let Some(recent) = s.recent_workspaces.iter_mut().find(|w| w.workspace_id == workspace_id) {
            recent.chunks = total_chunks;
        }
    });

    // Folder notes: create where missing, then append change summaries.
    let mut folders_noted = 0usize;
    if notes::ensure_note(&root, &root, &actor).unwrap_or(false) {
        folders_noted += 1;
    }
    if settings.notes_per_folder {
        for dir in dirs.iter().skip(1) {
            if notes::ensure_note(dir, &root, &actor).unwrap_or(false) {
                folders_noted += 1;
            }
        }
    }
    for (folder_rel, delta) in &deltas {
        if folder_rel == "." {
            continue;
        }
        let folder_path = if folder_rel.is_empty() { root.clone() } else { root.join(folder_rel) };
        if !folder_path.is_dir() || !settings.notes_per_folder {
            continue;
        }
        let mut details = String::new();
        for (label, items) in [("Added", &delta.added), ("Modified", &delta.modified), ("Removed", &delta.removed)] {
            if !items.is_empty() {
                details.push_str(&format!("{label} ({}):\n", items.len()));
                for item in items.iter().take(16) {
                    details.push_str(&format!("  • {item}\n"));
                }
                if items.len() > 16 {
                    details.push_str(&format!("  … and {} more\n", items.len() - 16));
                }
            }
        }
        let summary = format!("{} added · {} modified · {} removed", delta.added.len(), delta.modified.len(), delta.removed.len());
        let files: Vec<String> = delta.added.iter().chain(delta.modified.iter()).chain(delta.removed.iter()).take(30).cloned().collect();
        let title = format!("Files changed in {}", if folder_rel.is_empty() { "this folder" } else { folder_rel });
        let _ = notes::append_entry(
            &folder_path,
            &root,
            &actor,
            NoteInput::new("files", &title, &summary, details.trim_end()).with_files(files).with_tags(vec!["index".into(), "files".into()]),
        );
    }

    // Root note gets one index entry per scan.
    let mut root_details = format!(
        "Workspace: {ws_disp}\nFolder notes: {folders_noted} new\nEmbedding engine requested: {requested_engine}; used: {engine_used}\nFiles scanned: {scanned} · new: {files_indexed} · updated: {files_updated} · unchanged: {files_unchanged} · removed: {files_removed} · skipped: {skipped}\nChunks written this scan: {chunks_added} · total chunks in workspace: {total_chunks}\nDuration: {:.1}s",
        started.elapsed().as_secs_f32()
    );
    let mut root_files: Vec<String> = Vec::new();
    if let Some(root_delta) = deltas.get(".") {
        for (label, items) in [("Added", &root_delta.added), ("Modified", &root_delta.modified), ("Removed", &root_delta.removed)] {
            if !items.is_empty() {
                root_details.push_str(&format!("\n{label}: {}", items.iter().take(12).cloned().collect::<Vec<_>>().join(", ")));
                root_files.extend(items.iter().take(12).cloned());
            }
        }
    }
    if !warnings.is_empty() {
        root_details.push_str(&format!("\nWarnings:\n  • {}", warnings.join("\n  • ")));
    }
    let summary = format!(
        "{} files scanned · {} new · {} updated · {} removed · {} chunks · {} vectors",
        scanned, files_indexed, files_updated, files_removed, total_chunks, engine_used
    );
    let _ = notes::append_entry(
        &root,
        &root,
        &actor,
        NoteInput::new("index", "Semantic index refreshed", &summary, &root_details).with_files(root_files).with_tags(vec!["index".into(), engine_used.clone(), "rag".into()]),
    );

    Ok(IndexReport {
        workspace_path: ws_disp,
        engine_requested: requested_engine,
        engine_used,
        files_scanned: scanned,
        files_indexed,
        files_updated,
        files_unchanged,
        files_removed,
        files_skipped: skipped,
        chunks: total_chunks,
        folders_noted,
        duration_ms: started.elapsed().as_millis(),
        indexed_at,
        warnings,
    })
}

fn vault_chunks_kept(old_files: &[IndexedFile], new_files: &BTreeMap<String, IndexedFile>, changed: &HashSet<String>) -> usize {
    // Chunks belonging to unchanged files are the old chunk counts of files not in `changed`.
    let _ = new_files;
    old_files.iter().filter(|f| !changed.contains(&f.rel_path)).map(|f| f.chunk_count).sum()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::VaultData;
    use crate::util::{short_id, write_atomic};

    fn setup() -> (AppState, PathBuf, PathBuf) {
        let base = std::env::temp_dir().join(format!("ionity-fusion-index-test-{}", short_id()));
        let appdata = base.join("appdata");
        let workspace = base.join("workspace");
        fs::create_dir_all(workspace.join("src").join("deep")).unwrap();
        fs::create_dir_all(workspace.join("node_modules").join("junk")).unwrap();
        fs::write(workspace.join("README.md"), "# Demo project\n\nIonity Fusion keeps an append-only .ionity.ai memory in every folder.\n").unwrap();
        fs::write(workspace.join("src").join("auth.rs"), "pub fn login(user: &str) -> Token {\n    // JWT login handler: verify password, issue a signed JWT token and rotate the refresh token\n    issue_jwt(user)\n}\n").unwrap();
        fs::write(workspace.join("src").join("deep").join("vault.ts"), "export function seal(data: string) { return aes256gcm(data); } // AES-256-GCM encryption\n").unwrap();
        fs::write(workspace.join("node_modules").join("junk").join("ignore.js"), "should never be indexed").unwrap();
        let resources = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let state = AppState::new(appdata.clone(), resources).unwrap();
        let (cipher, bytes) = crate::crypto::create_vault(&VaultData::default(), "test-passphrase-123").unwrap();
        write_atomic(&state.vault_path(), &bytes).unwrap();
        let _ = cipher;
        state.unlock_with_password("test-passphrase-123").unwrap();
        (state, workspace, base)
    }

    #[test]
    fn incremental_index_creates_folder_notes_and_rag_recall() {
        let (state, workspace, base) = setup();
        let report = index_workspace(&state, &workspace).unwrap();
        assert_eq!(report.files_scanned, 3, "node_modules must be skipped");
        assert_eq!(report.files_indexed, 3);
        assert_eq!(report.files_updated, 0);
        assert_eq!(report.engine_used, "local");
        assert!(report.chunks >= 3);
        assert_eq!(report.folders_noted, 3, "root, src and src/deep get notes");

        // Every folder gets its own append-only, hash-chained note.
        for folder in [workspace.clone(), workspace.join("src"), workspace.join("src").join("deep")] {
            let note_path = folder.join(".ionity.ai");
            assert!(note_path.is_file(), "missing {}", note_path.display());
            let html = fs::read_to_string(&note_path).unwrap();
            assert!(html.starts_with("<!doctype html>"));
            let parsed = crate::notes::parse_native(&html).unwrap();
            assert!(crate::notes::verify_chain(&parsed.entries).is_ok());
        }
        let root_note = crate::notes::read_note_at(&workspace).unwrap();
        assert!(root_note.entries.iter().any(|e| e.kind == "index"));
        let src_state = crate::notes::parse_native(&fs::read_to_string(workspace.join("src").join(".ionity.ai")).unwrap()).unwrap();
        assert!(src_state.entries.iter().any(|e| e.kind == "files" && e.files.iter().any(|f| f == "src/auth.rs")));

        // The indexed content is retrievable with hybrid RAG.
        let settings = state.load_settings();
        let canonical_ws = display_path(&fs::canonicalize(&workspace).unwrap());
        let hits = state
            .vault_read(|vault| {
                let hits = rag::retrieve(vault, &settings, "How does the JWT login handler work?", 5, 3, Some(&canonical_ws));
                Ok(hits)
            })
            .map_err(|e| anyhow!(e))
            .unwrap();
        assert!(!hits.is_empty());
        assert_eq!(hits[0].location, "src/auth.rs");
        assert!(hits[0].content.contains("JWT login handler"));

        // A second scan with no changes keeps every file and chunk (incremental).
        let again = index_workspace(&state, &workspace).unwrap();
        assert_eq!(again.files_scanned, 3);
        assert_eq!(again.files_unchanged, 3);
        assert_eq!(again.files_indexed, 0);
        assert_eq!(again.files_updated, 0);
        assert_eq!(again.chunks, report.chunks);
        let src_entries_after_noop = crate::notes::parse_native(&fs::read_to_string(workspace.join("src").join(".ionity.ai")).unwrap()).unwrap().entries.len();
        assert_eq!(src_entries_after_noop, 2, "genesis + files entry, no duplicate on no-op scan");

        // Modify one file and delete another; both are logged without losing history.
        fs::write(workspace.join("src").join("auth.rs"), "pub fn login(user: &str) -> Token { /* JWT login + MFA challenge */ issue_jwt(user) }\n").unwrap();
        fs::remove_file(workspace.join("src").join("deep").join("vault.ts")).unwrap();
        let third = index_workspace(&state, &workspace).unwrap();
        assert_eq!(third.files_updated, 1);
        assert_eq!(third.files_removed, 1);
        assert_eq!(third.files_indexed, 0);
        assert_eq!(third.files_unchanged, 1);
        let deep_entries = crate::notes::parse_native(&fs::read_to_string(workspace.join("src").join("deep").join(".ionity.ai")).unwrap()).unwrap().entries;
        assert!(deep_entries.len() >= 3);
        assert!(deep_entries.iter().any(|e| e.kind == "files" && e.files.iter().any(|f| f == "src/deep/vault.ts") && e.details.contains("Removed")));
        let settings = state.load_settings();
        let hits = state
            .vault_read(|vault| Ok(rag::retrieve(vault, &settings, "MFA challenge during login", 5, 0, None)))
            .unwrap();
        assert_eq!(hits[0].location, "src/auth.rs");
        assert!(hits[0].content.contains("MFA challenge"));

        // The trust boundary: the indexer skipped ignored dirs and the root note only grows.
        let root_note_after = crate::notes::read_note_at(&workspace).unwrap();
        assert_eq!(root_note_after.total_entries, 4, "genesis + three scan entries");
        assert!(!root_note_after.entries.iter().any(|e| e.files.iter().any(|f| f.contains("node_modules"))));

        let _ = fs::remove_dir_all(&base);
    }
}
