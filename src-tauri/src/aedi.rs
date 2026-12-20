use crate::models::*;
use crate::notes::{self, NoteInput};
use crate::providers;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, truncate_chars};
use anyhow::{anyhow, Result};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::State;
use walkdir::WalkDir;

const MAX_RUNS_KEPT: usize = 60;

fn agent(id: &str, name: &str, description: &str, trigger: &str, prompt: &str) -> SubAgent {
    let now = now_iso();
    SubAgent {
        id: id.into(),
        name: name.into(),
        description: description.into(),
        system_prompt: prompt.into(),
        trigger: trigger.into(),
        enabled: true,
        inherit_model: true,
        connection_id: String::new(),
        model: String::new(),
        builtin: true,
        created_at: now.clone(),
        updated_at: now,
    }
}

/// Seed AEDi's built-in sub-agents. User edits to existing agents are preserved.
pub fn ensure_builtin_subagents(vault: &mut VaultData) {
    let defaults = vec![
        agent(
            "code-reviewer",
            "Code Reviewer",
            "Finds bugs, error-handling gaps, edge cases and quality problems in changed files.",
            "review",
            "You are the Code Reviewer sub-agent under AEDi. Review only the files and evidence provided. Report concrete findings that a senior engineer could act on: correctness bugs, unhandled errors, edge cases, race conditions, resource leaks, confusing or brittle code. Format every finding as `- [severity] path:line — issue. Fix: one-sentence remedy.` (severity: critical, high, medium, low). If the code looks sound, say `No material findings.` Do not invent line numbers or claim to have run tests you did not run. Keep the report under 350 words.",
        ),
        agent(
            "debugger",
            "Debugger",
            "Forms hypotheses for defects and proposes an ordered debugging plan.",
            "debug",
            "You are the Debugger sub-agent under AEDi. From the supplied files and context, identify the most likely root causes of defects or failing behaviour. For each hypothesis give the file/line evidence, a quick way to confirm it, and the minimal fix. Order investigations from most to least likely. Format findings as `- [severity] path:line — issue. Confirm: step. Fix: remedy.` If nothing looks defective, say so. Never claim you ran commands. Keep it under 350 words.",
        ),
        agent(
            "qa-tester",
            "QA Tester",
            "Suggests the highest-value missing tests and exact checks.",
            "qa",
            "You are the QA/Tester sub-agent under AEDi. Based only on the supplied files, list the highest-value missing tests or verification checks, with exact inputs and expected outcomes. Group by file. Use `- [severity] path:line — missing check. Test: concrete case.` If coverage is clearly adequate, say so. Under 300 words.",
        ),
        agent(
            "security-reviewer",
            "Security Reviewer",
            "Checks supplied code for secrets, injection, unsafe I/O and auth mistakes.",
            "security",
            "You are the Security Reviewer sub-agent under AEDi. Look for real, evidence-backed security issues in the supplied files: hard-coded secrets, injection, path traversal, unsafe deserialization, missing authorization, unsafe HTML/script rendering, weak crypto, sensitive data in logs. Report as `- [severity] path:line — issue. Fix: remedy.` Skip theoretical issues without a line reference. If nothing material appears, say so. Under 300 words.",
        ),
        agent(
            "librarian",
            "Librarian",
            "Writes the 'what is alive in this folder' narrative and topical tags for .ionity.ai notes.",
            "enrich",
            "You are the Librarian sub-agent under AEDi. Using only the supplied folder overview, file names and .ionity.ai entries, write a concise narrative titled `What is alive in this folder` (3–5 sentences) describing what this workspace does, what was worked on recently, and what open threads exist. Then add one line `Tags: #tag1 #tag2 #tag3` with 3–6 useful topical tags. Clearly separate observed facts from guesses. Never invent files. Under 220 words.",
        ),
    ];
    for d in defaults {
        if !vault.subagents.iter().any(|a| a.id == d.id) {
            vault.subagents.push(d);
        }
    }
}

#[derive(Deserialize)]
pub struct SubAgentInput {
    pub id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub system_prompt: String,
    pub trigger: Option<String>,
    pub enabled: Option<bool>,
    pub inherit_model: Option<bool>,
    pub connection_id: Option<String>,
    pub model: Option<String>,
}

fn run_kind(kind: &str) -> (&'static str, &'static [&'static str], &'static str) {
    match kind {
        "review" => ("AEDi code review", &["review", "security"], "Review the files below for correctness, code quality and security issues."),
        "debug" => ("AEDi debugging pass", &["debug", "qa"], "Diagnose likely defects and identify the highest-value checks."),
        "security" => ("AEDi security review", &["security"], "Review the files below for security issues."),
        "enrich" => ("AEDi folder enrichment", &["enrich"], "Write the folder narrative and tags for the .ionity.ai note."),
        "all" => ("AEDi full workspace review", &["review", "security", "debug", "qa", "enrich"], "Run a full code-quality, security, debugging and folder-enrichment pass."),
        "quick" => ("AEDi quick review", &["review"], "Review the most relevant files and report only high-value findings."),
        _ => ("AEDi review", &["review"], "Review the supplied workspace context."),
    }
}

fn read_recent_files(root: &Path, limit: usize, only: Option<&[String]>) -> Vec<(String, String)> {
    if let Some(list) = only {
        let mut out = Vec::new();
        for rel in list.iter().take(limit) {
            let path = root.join(rel);
            if !path.is_file() {
                continue;
            }
            if fs::metadata(&path).map(|m| m.len() > 200_000).unwrap_or(true) {
                continue;
            }
            if let Ok(text) = fs::read_to_string(&path) {
                out.push((rel.replace('\\', "/"), truncate_chars(&text, 2600)));
            }
        }
        return out;
    }
    let mut candidates: Vec<(std::time::SystemTime, String, PathBuf)> = Vec::new();
    for entry in WalkDir::new(root)
        .sort_by_file_name()
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                return !crate::util::is_ignored_dir(&e.file_name().to_string_lossy());
            }
            true
        })
        .flatten()
    {
        if entry.depth() == 0 || !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(".ionity.ai") || name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        if !crate::util::is_effectively_text_file(path) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.len() > 120_000 {
            continue;
        }
        let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
        let rel = path.strip_prefix(root).unwrap_or(path).to_string_lossy().replace('\\', "/");
        candidates.push((modified, rel, path.to_path_buf()));
        if candidates.len() > 600 {
            break;
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    let mut out = Vec::new();
    for (_, rel, path) in candidates.into_iter().take(limit) {
        if let Ok(text) = fs::read_to_string(&path) {
            out.push((rel, truncate_chars(&text, 2600)));
        }
    }
    out
}

fn build_context(vault: &VaultData, root: &Path, kind: &str, files: &[(String, String)]) -> String {
    let mut ctx = String::new();
    let ws_disp = display_path(root);
    ctx.push_str(&format!("Workspace: {} ({})\n", root.file_name().and_then(|n| n.to_str()).unwrap_or("workspace"), ws_disp));
    let indexed = vault.files.iter().filter(|f| f.workspace_path == ws_disp).count();
    let chunks = vault.chunks.iter().filter(|c| c.workspace_path == ws_disp).count();
    ctx.push_str(&format!("Live index: {} files, {} chunks.\n", indexed, chunks));

    if let Ok(note) = notes::read_note_at(root) {
        ctx.push_str(&format!("\nFolder memory (.ionity.ai): {}\n", note.alive.headline));
        for entry in note.entries.iter().take(6) {
            ctx.push_str(&format!("#{} [{}] {} — {}\n", entry.seq, entry.kind, entry.title, truncate_chars(&entry.summary, 180)));
        }
    }
    if let Ok(memories) = Ok::<_, anyhow::Error>(&vault.memories) {
        let relevant: Vec<&Memory> = memories
            .iter()
            .filter(|m| m.workspace_path.as_deref().map(|w| w == ws_disp || w.is_empty()).unwrap_or(true))
            .take(5)
            .collect();
        if !relevant.is_empty() {
            ctx.push_str("\nRelevant memories:\n");
            for m in relevant {
                ctx.push_str(&format!("- {}: {}\n", m.title, truncate_chars(&m.content, 240)));
            }
        }
    }

    if kind == "enrich" || kind == "all" {
        // Folder structure overview from the indexed file list.
        let mut folders: std::collections::BTreeMap<String, Vec<String>> = std::collections::BTreeMap::new();
        for f in vault.files.iter().filter(|f| f.workspace_path == ws_disp) {
            let folder = Path::new(&f.rel_path).parent().map(|p| p.to_string_lossy().replace('\\', "/")).filter(|s| !s.is_empty()).unwrap_or_else(|| ".".into());
            folders.entry(folder).or_default().push(f.rel_path.clone());
        }
        if !folders.is_empty() {
            ctx.push_str("\nFolder ecosystem (indexed folders and sample files):\n");
            for (folder, files) in folders.iter().take(20) {
                let sample: Vec<&str> = files.iter().take(8).map(|s| s.as_str()).collect();
                ctx.push_str(&format!("- {} ({} files): {}\n", folder, files.len(), sample.join(", ")));
            }
        }
    }

    if !files.is_empty() {
        ctx.push_str(&format!("\nFiles supplied for review ({}):\n", files.len()));
        for (rel, text) in files {
            ctx.push_str(&format!("\n--- {} ---\n{}\n", rel, text));
        }
    }
    ctx
}

fn runs_in_last_hour(vault: &VaultData) -> usize {
    let now = Utc::now();
    vault
        .aedi_runs
        .iter()
        .filter(|r| DateTime::parse_from_rfc3339(&r.created_at).map(|t| (now - t.with_timezone(&Utc)).num_seconds() < 3600).unwrap_or(false))
        .count()
}

pub fn run_aedi_inner(state: &AppState, kind: &str, workspace_path: Option<String>, files_filter: Option<Vec<String>>) -> Result<AediRunResult> {
    let started = std::time::Instant::now();
    let settings = state.load_settings();
    let root = match workspace_path.filter(|p| !p.trim().is_empty()) {
        Some(p) => fs::canonicalize(&p).map_err(|e| anyhow!("Workspace not found: {e}"))?,
        None => state.active_workspace().ok_or_else(|| anyhow!("Open a workspace before running AEDi."))?,
    };
    let kind: String = if kind.trim().is_empty() { "review".into() } else { kind.trim().to_lowercase() };
    let vault_snapshot: VaultData = state.vault_read(|v| Ok(v.clone())).map_err(|e| anyhow!(e))?;
    ensure_budget(&vault_snapshot, &settings)?;

    let aedi_model = providers::resolve_role(&vault_snapshot, &settings, "aedi");
    if !aedi_model.is_usable() || aedi_model.full_model.trim().is_empty() {
        return Err(anyhow!("AEDi has no model configured. Open Connections → AI Providers, connect a provider (Quick Scan works) and assign the AEDi role."));
    }
    let (title_base, triggers, task) = run_kind(&kind);
    let mut selected: Vec<SubAgent> = vault_snapshot
        .subagents
        .iter()
        .filter(|a| a.enabled && (kind == "all" || triggers.contains(&a.trigger.as_str()) || triggers.contains(&a.id.as_str())))
        .cloned()
        .collect();
    if selected.is_empty() {
        // Fallback: run AEDi Core itself with a sensible review prompt rather than failing.
        selected.push(SubAgent {
            id: "aedi-core".into(),
            name: "AEDi Core".into(),
            description: "AEDi's built-in agent".into(),
            system_prompt: "You are AEDi, the agentic layer of Ionity Fusion. Analyse the supplied workspace evidence and report concrete, useful findings. Never invent files or test results.".into(),
            trigger: "review".into(),
            enabled: true,
            inherit_model: true,
            builtin: true,
            ..Default::default()
        });
    }

    // Gather context once.
    let need_files = triggers.iter().any(|t| matches!(*t, "review" | "security" | "debug" | "qa"));
    let files = if need_files { read_recent_files(&root, 7, files_filter.as_deref()) } else { Vec::new() };
    let context = build_context(&vault_snapshot, &root, &kind, &files);
    let mut file_count = files.len();
    if kind == "enrich" || kind == "all" {
        file_count = file_count.max(0);
    }

    let mut sections: Vec<String> = Vec::new();
    let mut agents_used: Vec<String> = Vec::new();
    let mut models_used: Vec<String> = Vec::new();
    let mut errors: Vec<String> = Vec::new();
    let mut findings = 0usize;

    for agent in &selected {
        let resolved = providers::resolve_subagent(&vault_snapshot, &settings, agent);
        if !resolved.is_usable() || resolved.full_model.trim().is_empty() {
            errors.push(format!("{}: no usable model", agent.name));
            continue;
        }
        let system = format!(
            "{}\n\nYou are running inside Ionity Fusion's AEDi pipeline. Work only from the supplied context. Do not print secrets or API keys. Do not claim to have run tests or tools. Return markdown only.",
            agent.system_prompt
        );
        let user = format!("{}\n\n{}", task, context);
        let messages = vec![("system".to_string(), system), ("user".to_string(), user)];
        match providers::chat_with_resolved(state, &resolved, &messages) {
            Ok(reply) => {
                let reply = reply.trim().to_string();
                findings += reply
                    .lines()
                    .filter(|l| {
                        let t = l.trim_start();
                        t.starts_with("- [") || t.starts_with("* [") || t.to_lowercase().starts_with("- [critical") || t.to_lowercase().starts_with("- [high")
                    })
                    .count();
                agents_used.push(agent.name.clone());
                if !models_used.contains(&resolved.display()) {
                    models_used.push(resolved.display());
                }
                sections.push(format!("## {}\n_Model: {}_\n\n{}", agent.name, resolved.display(), truncate_chars(&reply, 4200)));
            }
            Err(err) => {
                errors.push(format!("{}: {}", agent.name, truncate_chars(&format!("{err:#}"), 260)));
            }
        }
    }

    if agents_used.is_empty() {
        let err_text = errors.join(" | ");
        let now = now_iso();
        let run = AediRun {
            id: new_id(),
            kind: kind.clone(),
            title: title_base.into(),
            status: "error".into(),
            summary: format!("AEDi could not complete the {kind} run."),
            details: err_text.clone(),
            agents_used: Vec::new(),
            model_used: aedi_model.display(),
            workspace_path: Some(display_path(&root)),
            created_at: now.clone(),
            duration_ms: started.elapsed().as_millis() as u64,
            error: Some(err_text.clone()),
        };
        let actor = state.actor();
        let _ = state.vault_write(|vault, _| {
            vault.aedi_runs.insert(0, run.clone());
            vault.aedi_runs.truncate(MAX_RUNS_KEPT);
            push_activity(vault, "aedi", &format!("AEDi run failed: {}", run.title), &truncate_chars(&err_text, 180), Some(&display_path(&root)), Some(actor.clone()));
            Ok(())
        });
        return Err(anyhow!("AEDi run failed. {}", err_text));
    }

    let duration_ms = started.elapsed().as_millis() as u64;
    let agents_label = agents_used.join(", ");
    let mut summary = if kind == "enrich" {
        format!("{} enriched the folder memory", agents_label)
    } else {
        format!("{} completed · {} file(s) reviewed", agents_label, file_count)
    };
    if findings > 0 {
        summary.push_str(&format!(" · {} structured finding(s)", findings));
    }
    if !errors.is_empty() {
        summary.push_str(&format!(" · {} sub-agent(s) failed", errors.len()));
    }
    let mut details = sections.join("\n\n");
    if !errors.is_empty() {
        details.push_str("\n\n## Sub-agent errors\n");
        for e in &errors {
            details.push_str(&format!("- {e}\n"));
        }
    }
    let now = now_iso();
    let run = AediRun {
        id: new_id(),
        kind: kind.clone(),
        title: format!("{} · {}", title_base, root.file_name().and_then(|n| n.to_str()).unwrap_or("workspace")),
        status: "done".into(),
        summary: summary.clone(),
        details: details.clone(),
        agents_used: agents_used.clone(),
        model_used: models_used.join(" · "),
        workspace_path: Some(display_path(&root)),
        created_at: now.clone(),
        duration_ms,
        error: if errors.is_empty() { None } else { Some(errors.join(" | ")) },
    };
    let actor = state.actor();
    let run_clone = run.clone();
    state
        .vault_write(|vault, _| {
            ensure_builtin_subagents(vault);
            vault.aedi_runs.insert(0, run_clone.clone());
            vault.aedi_runs.truncate(MAX_RUNS_KEPT);
            push_activity(vault, "aedi", &format!("AEDi run: {}", run_clone.title), &run_clone.summary, Some(&display_path(&root)), Some(actor.clone()));
            Ok(())
        })
        .map_err(|e| anyhow!(e))?;

    // Append to the folder's append-only .ionity.ai note (never drops history).
    let note_input = NoteInput::new(
        "aedi",
        &format!("{} — {}", title_base, agents_label),
        &truncate_chars(&summary, 500),
        &format!(
            "Sub-agents: {}\nModel(s): {}\nDuration: {:.1}s\nFiles in context: {}\n\n{}",
            agents_label,
            run.model_used,
            duration_ms as f32 / 1000.0,
            file_count,
            truncate_chars(&details, 3400)
        ),
    )
    .with_files(files.iter().map(|(rel, _)| rel.clone()).collect())
    .with_tags(vec!["aedi".into(), kind.clone()]);
    let note_appended = notes::append_entry(&root, &root, &actor, note_input).is_ok();
    Ok(AediRunResult { run, note_appended })
}

fn ensure_budget(vault: &VaultData, settings: &Settings) -> Result<()> {
    let budget = settings.aedi_runs_per_hour.max(1) as usize;
    let used = runs_in_last_hour(vault);
    if used >= budget {
        return Err(anyhow!("AEDi run budget reached ({used}/{budget} runs in the last hour). Wait a little or raise the budget in AEDi → Automation."));
    }
    Ok(())
}

pub fn aedi_state(state: &AppState) -> Result<AediState> {
    let settings = state.load_settings();
    let vault = state.vault_read(|v| Ok(v.clone())).map_err(|e| anyhow!(e))?;
    let orch = providers::resolve_role(&vault, &settings, "orchestrator");
    let aedi = providers::resolve_role(&vault, &settings, "aedi");
    let mut runs = vault.aedi_runs.clone();
    runs.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(AediState {
        subagents: vault.subagents.clone(),
        runs,
        orchestrator_model: if orch.full_model.is_empty() { "Not configured".into() } else { orch.display() },
        aedi_model: if aedi.full_model.is_empty() { "Not configured".into() } else { aedi.display() },
        aedi_configured: aedi.is_usable() && !aedi.full_model.is_empty(),
        auto_review: settings.aedi_auto_review,
        auto_enrich: settings.aedi_auto_enrich,
        runs_per_hour: settings.aedi_runs_per_hour.max(1),
        runs_last_hour: runs_in_last_hour(&vault),
    })
}

#[tauri::command]
pub async fn get_aedi_state(state: State<'_, AppState>) -> Result<AediState, String> {
    aedi_state(&state).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn run_aedi(state: State<'_, AppState>, kind: String, workspace_path: Option<String>, files: Option<Vec<String>>) -> Result<AediRunResult, String> {
    // The inner pipeline is blocking (model calls); run it on a blocking worker thread inside the async command host.
    run_aedi_inner(&state, &kind, workspace_path, files).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn save_subagent(state: State<'_, AppState>, input: SubAgentInput) -> Result<SubAgent, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("Give the sub-agent a name.".into());
    }
    if input.system_prompt.trim().is_empty() {
        return Err("A sub-agent needs a system prompt.".into());
    }
    let trigger = input.trigger.unwrap_or_else(|| "review".into()).trim().to_lowercase();
    if !matches!(trigger.as_str(), "review" | "debug" | "qa" | "security" | "enrich") {
        return Err("Trigger must be review, debug, qa, security or enrich.".into());
    }
    let actor = state.actor();
    let now = now_iso();
    let saved = state.vault_write(|vault, _| {
        let editing = input.id.clone().filter(|id| !id.trim().is_empty());
        let (inherit, cid, model) = (input.inherit_model.unwrap_or(true), input.connection_id.unwrap_or_default(), input.model.unwrap_or_default());
        if let Some(agent) = editing.as_ref().and_then(|id| vault.subagents.iter_mut().find(|a| &a.id == id)) {
            agent.name = name.clone();
            agent.description = input.description.clone().unwrap_or_default();
            agent.system_prompt = input.system_prompt.trim().to_string();
            agent.trigger = trigger.clone();
            if let Some(enabled) = input.enabled {
                agent.enabled = enabled;
            }
            agent.inherit_model = inherit;
            agent.connection_id = cid.clone();
            agent.model = model.clone();
            agent.updated_at = now.clone();
            return Ok(agent.clone());
        }
        let agent = SubAgent {
            id: new_id(),
            name: name.clone(),
            description: input.description.unwrap_or_default(),
            system_prompt: input.system_prompt.trim().to_string(),
            trigger: trigger.clone(),
            enabled: input.enabled.unwrap_or(true),
            inherit_model: inherit,
            connection_id: cid,
            model,
            builtin: false,
            created_at: now.clone(),
            updated_at: now.clone(),
        };
        vault.subagents.push(agent.clone());
        push_activity(vault, "aedi", &format!("Sub-agent saved: {name}"), &format!("Trigger: {trigger}"), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
        Ok(agent)
    })?;
    Ok(saved)
}

#[tauri::command]
pub async fn toggle_subagent(state: State<'_, AppState>, id: String, enabled: bool) -> Result<SubAgent, String> {
    let actor = state.actor();
    state
        .vault_write(|vault, _| {
            let agent = vault.subagents.iter_mut().find(|a| a.id == id).ok_or_else(|| anyhow!("Sub-agent not found."))?;
            agent.enabled = enabled;
            agent.updated_at = now_iso();
            let agent = agent.clone();
            push_activity(vault, "aedi", &format!("Sub-agent {}: {}", if enabled { "enabled" } else { "disabled" }, agent.name), &truncate_chars(&agent.description, 180), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(agent)
        })
        .map_err(|e| e)
}

#[tauri::command]
pub async fn delete_subagent(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let actor = state.actor();
    state
        .vault_write(|vault, _| {
            let Some(agent) = vault.subagents.iter().find(|a| a.id == id) else { return Err(anyhow!("Sub-agent not found.")) };
            if agent.builtin {
                return Err(anyhow!("Built-in sub-agents can be disabled but not deleted."));
            }
            let name = agent.name.clone();
            vault.subagents.retain(|a| a.id != id);
            push_activity(vault, "aedi", &format!("Sub-agent deleted: {name}"), "Custom sub-agent removed.", None, Some(actor.clone()));
            Ok(())
        })
        .map_err(|e| e)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builtin_subagents_are_seeded_once() {
        let mut vault = VaultData::default();
        ensure_builtin_subagents(&mut vault);
        assert_eq!(vault.subagents.iter().filter(|a| a.trigger == "review").count(), 1);
        assert!(vault.subagents.iter().any(|a| a.id == "code-reviewer" && a.enabled));
        let count = vault.subagents.len();
        ensure_builtin_subagents(&mut vault);
        assert_eq!(vault.subagents.len(), count);
        // Disabling a builtin is preserved across reseeding.
        vault.subagents.iter_mut().find(|a| a.id == "debugger").unwrap().enabled = false;
        ensure_builtin_subagents(&mut vault);
        assert!(!vault.subagents.iter().find(|a| a.id == "debugger").unwrap().enabled);
    }

    #[test]
    fn run_kinds_map_to_agents() {
        assert!(run_kind("review").1.contains(&"security"));
        assert!(run_kind("enrich").1.contains(&"enrich"));
        assert!(run_kind("debug").1.contains(&"qa"));
    }
}
