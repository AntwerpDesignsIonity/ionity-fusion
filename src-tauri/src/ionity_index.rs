use crate::models::{Citation, IndexDoc, IonityIndexStatus, VaultData};
use crate::rag;
use crate::state::{push_activity, AppState};
use crate::util::{now_iso, truncate_chars};
use anyhow::{anyhow, Context, Result};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::time::Duration;
use tauri::State;

pub const INDEX_ORIGIN: &str = "https://index.ionity.co.za";
pub const SITE_ORIGIN: &str = "https://ionity.co.za";
pub const SEO_ORIGIN: &str = "https://seo.ionity.co.za";
pub const SCOPE_ORIGIN: &str = "https://scope.ionity.co.za";
pub const ATTRIBUTION: &str = "Source: Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED)";
const USER_AGENT: &str = "IonityFusion/1.0 (desktop client; +https://ai.ionity.co.za)";

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(30))
        .build()
}

fn fetch_url(url: &str) -> Result<String> {
    let resp = agent()
        .get(url)
        .set("User-Agent", USER_AGENT)
        .call()
        .map_err(|e| anyhow!("Request failed ({url}): {e}"))?;
    let text = resp.into_string().context("The server returned an unreadable body")?;
    if text.trim().is_empty() {
        return Err(anyhow!("Empty response from {url}."));
    }
    Ok(text)
}

fn fetch_text(path: &str) -> Result<String> {
    fetch_url(&format!("{INDEX_ORIGIN}{path}"))
}

fn compact_text(raw: &str, limit: usize) -> String {
    let mut content = raw.trim().to_string();
    if content.len() > limit * 2 {
        content = truncate_chars(&content, limit);
    }
    content
}

fn compact_feed(title: &str, category: &str, path: &str, raw: &str) -> IndexDoc {
    let mut content = raw.trim().to_string();
    if content.len() > 140_000 {
        content = truncate_chars(&content, 140_000);
    }
    // Try pretty compact JSON so the model can read structured fields.
    if let Ok(value) = serde_json::from_str::<Value>(&content) {
        if let Ok(compact) = serde_json::to_string(&value) {
            content = if compact.len() > 140_000 { truncate_chars(&compact, 140_000) } else { compact };
        }
    }
    IndexDoc { id: format!("index:{category}"), title: title.into(), content, url: format!("{INDEX_ORIGIN}{path}"), category: category.into() }
}

/// Call a tool on the public Ionity Index Streamable-HTTP MCP server (zero auth, read-only).
/// This is preferred for critical data: the MCP server returns curated, attribution-ready answers
/// instead of dumping the entire personal/business corpus into every client vault.
fn mcp_call(tool: &str, args: Value) -> Result<String> {
    let payload = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": { "name": tool, "arguments": args }
    });
    let resp = agent()
        .post(&format!("{INDEX_ORIGIN}/mcp"))
        .set("User-Agent", USER_AGENT)
        .set("Content-Type", "application/json")
        .set("Accept", "application/json, text/event-stream")
        .send_json(payload)
        .map_err(|e| anyhow!("Ionity Index MCP call '{tool}' failed: {e}"))?;
    let value: Value = resp.into_json().context("Ionity Index MCP returned invalid JSON")?;
    if let Some(err) = value.get("error") {
        return Err(anyhow!("Ionity Index MCP '{tool}' error: {err}"));
    }
    let text = value
        .pointer("/result/content")
        .and_then(|c| c.as_array())
        .map(|arr| arr.iter().filter_map(|i| i.get("text").and_then(|t| t.as_str())).collect::<Vec<_>>().join("\n"))
        .unwrap_or_default();
    if text.trim().is_empty() {
        return Err(anyhow!("Ionity Index MCP '{tool}' returned no text."));
    }
    Ok(text)
}

/// Critical ML knowledge via MCP: the self-teaching AI/ML curriculum (stages 00–09) with the
/// guardrail/ontology/QLoRA/evaluation modules. Everything else in the index corpus is optional.
fn mcp_ml_curriculum() -> (String, Vec<String>) {
    let mut md = String::from(
        "# Ionity Index MCP — Self-teaching AI/ML curriculum (stages 00–09)\n\nCurated ML/AI engineering curriculum served by the official Ionity Index MCP tool `teach_ai_curriculum_module`. Use it for model training, RAG, evaluation, guardrails and local LLM guidance.\n",
    );
    let mut warnings = Vec::new();
    let mut stages = 0usize;
    for stage in 0..=9 {
        let stage_id = format!("{stage:02}");
        match mcp_call("teach_ai_curriculum_module", json!({ "stage": stage_id })) {
            Ok(raw) => {
                stages += 1;
                if let Ok(value) = serde_json::from_str::<Value>(&raw) {
                    if let Some(items) = value.get("curriculum").and_then(|v| v.as_array()) {
                        for item in items {
                            let folder = item.get("folder").and_then(|v| v.as_str()).unwrap_or("");
                            md.push_str(&format!("\n## Stage {stage_id} — {folder}\n\n"));
                            if let Some(teach) = item.get("teach_markdown").and_then(|v| v.as_str()) {
                                md.push_str(teach.trim());
                                md.push_str("\n\n");
                            }
                            if let Some(files) = item.get("files").and_then(|v| v.as_object()) {
                                for (name, content) in files {
                                    if let Some(text) = content.as_str() {
                                        md.push_str(&format!("\n### File `{name}`\n\n```text\n{}\n```\n", truncate_chars(text, 4500)));
                                    }
                                }
                            }
                        }
                    } else {
                        md.push_str(&format!("\n## Stage {stage_id}\n\n{}\n", truncate_chars(&raw, 5000)));
                    }
                } else {
                    md.push_str(&format!("\n## Stage {stage_id}\n\n{}\n", truncate_chars(&raw, 5000)));
                }
            }
            Err(err) => warnings.push(format!("MCP curriculum {stage_id}: {err}")),
        }
        if md.len() > 150_000 {
            break;
        }
    }
    if stages == 0 {
        md.clear();
    }
    (md, warnings)
}

/// Critical topic knowledge via MCP `search_public_rag`: returns the compact `llm_context_markdown`
/// so each client stores only helpful ML/SEO/MCP/reverse-engineering/legal hints, not all 650+ records.
fn mcp_topic_search(query: &str, limit: usize) -> Result<String> {
    let raw = mcp_call("search_public_rag", json!({ "query": query, "limit": limit }))?;
    if let Ok(value) = serde_json::from_str::<Value>(&raw) {
        if let Some(md) = value.get("llm_context_markdown").and_then(|v| v.as_str()) {
            if !md.trim().is_empty() {
                return Ok(md.trim().to_string());
            }
        }
    }
    Ok(truncate_chars(&raw, 12_000))
}

/// Keep only the gateway header/endpoint lines from index.ionity.co.za/llms.txt (no full personal
/// dossier, folder tree, repositories or client data).
fn critical_gateway_excerpt(raw: &str) -> String {
    let mut out = String::new();
    for line in raw.lines() {
        if line.starts_with("## Folder Structure") || line.starts_with("```") {
            break;
        }
        out.push_str(line);
        out.push('\n');
        if out.len() > 7000 {
            break;
        }
    }
    out.trim().to_string()
}

fn scope_search(query: &str) -> Result<String> {
    let url = format!("{SCOPE_ORIGIN}/.well-known/search?q={}", urlencode(query.trim()));
    let raw = fetch_url(&url)?;
    if raw.trim_start().starts_with("# Search results") {
        Ok(raw)
    } else {
        Err(anyhow!("Scope search did not return agent markdown"))
    }
}

/// Pull curated, critical Ionity knowledge into the encrypted vault:
/// - ML: self-teaching AI/ML curriculum through the official Index MCP server
/// - SEO/AEO: ionity.co.za + seo.ionity.co.za guides and MCP RAG hints
/// - MCP, guardrails, local LLM, RAG memory, legal/licence/attribution and security essentials
/// - Reverse engineering / forensics: Scope (scope.ionity.co.za) public agent search + ionity.co.za
///
/// Deliberately excludes the full private/business corpus (repos, socials, gallery, full llms.txt):
/// a client-side app only needs what helps the user and the AI agent. Public records are used under
/// the attribution grant in https://index.ionity.co.za/ai.txt.
pub fn sync_index_inner(state: &AppState) -> Result<IonityIndexStatus> {
    let mut docs: Vec<IndexDoc> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    // 1. ML — official MCP curriculum (the core ML knowledge clients need).
    let (curriculum, cur_warnings) = mcp_ml_curriculum();
    warnings.extend(cur_warnings);
    if !curriculum.trim().is_empty() {
        docs.push(IndexDoc {
            id: "index:ml-curriculum".into(),
            title: "Ionity Index MCP — Self-teaching AI/ML curriculum (stages 00–09)".into(),
            content: curricula_cap(curriculum),
            url: format!("{INDEX_ORIGIN}/api/ml-training"),
            category: "ml".into(),
        });
    }

    // 2. MCP RAG critical topics — curated hints only, never the whole corpus.
    for (id, title, category, query) in [
        ("index:mcp-seo", "Ionity Index MCP — SEO, AEO & answer-engine discovery", "seo", "SEO AEO answer engine optimization llms.txt zero-mutation schema agent discovery"),
        ("index:mcp-mcp", "Ionity Index MCP — MCP servers, guardrails & local LLM", "mcp", "MCP server zero trust guardrails local LLM POPIA private offline"),
        ("index:mcp-reverse", "Ionity Index MCP — reverse engineering, forensics & Scope", "reverse-engineering", "reverse engineering forensic software analysis ghidra firmware malware scope"),
        ("index:mcp-rag", "Ionity Index MCP — RAG, memory & coding standards", "rag", "RAG chunking GraphRAG memory .ionity.ai code parsing coding standards one-shot"),
        ("index:mcp-legal", "Ionity Index MCP — Policy 986 AED, licence & attribution", "legal", "Policy 986 AED Licence AED 900 governance attribution IP"),
    ] {
        match mcp_topic_search(query, 4) {
            Ok(content) => docs.push(IndexDoc {
                id: id.into(),
                title: title.into(),
                content,
                url: format!("{INDEX_ORIGIN}/mcp"),
                category: category.into(),
            }),
            Err(err) => warnings.push(format!("{id}: {err}")),
        }
    }

    // 3. Critical structured Index feeds only (no repos, socials, full folder tree or biography).
    for (path, title, category) in [
        ("/api/licenses", "Ionity Index — Policy 986 AED, Licence AED 900 & official licences", "legal"),
        ("/api/sites", "Ionity Index — official websites, portals & apps (incl. scope.ionity.co.za, ionity.co.za)", "sites"),
        ("/api/security", "Ionity Index — security, zero-trust & MCP capabilities", "security"),
        ("/api/relations", "Ionity Index — company & ecosystem relations (Ionity Global, AEDi, Antwerp Designs)", "company"),
    ] {
        match fetch_text(path) {
            Ok(raw) => docs.push(compact_feed(title, category, path, &raw)),
            Err(err) => warnings.push(format!("{path}: {err}")),
        }
    }

    // 4. Gateway essentials (header + key machine endpoints only).
    match fetch_text("/llms.txt") {
        Ok(raw) => {
            let excerpt = critical_gateway_excerpt(&raw);
            if !excerpt.is_empty() {
                docs.push(IndexDoc {
                    id: "index:gateway".into(),
                    title: "Ionity Index — gateway, guardrails & critical endpoints".into(),
                    content: excerpt,
                    url: format!("{INDEX_ORIGIN}/llms.txt"),
                    category: "index".into(),
                });
            }
        }
        Err(err) => warnings.push(format!("/llms.txt: {err}")),
    }

    // 5. ionity.co.za + seo.ionity.co.za — SEO/AEO, agent discovery and official product help.
    match fetch_url(&format!("{SITE_ORIGIN}/llms.txt")) {
        Ok(raw) => docs.push(IndexDoc {
            id: "site:ionity".into(),
            title: "ionity.co.za — official AI & Answer Engine guide (SEO/AEO, services, pages)".into(),
            content: compact_text(&raw, 120_000),
            url: format!("{SITE_ORIGIN}/llms.txt"),
            category: "seo".into(),
        }),
        Err(err) => warnings.push(format!("ionity.co.za/llms.txt: {err}")),
    }
    match fetch_url(&format!("{SEO_ORIGIN}/llms.txt")) {
        Ok(raw) => docs.push(IndexDoc {
            id: "site:seo".into(),
            title: "seo.ionity.co.za — SEOPilot with AEDi (SEO/AEO, zero-mutation discovery)".into(),
            content: compact_text(&raw, 80_000),
            url: format!("{SEO_ORIGIN}/llms.txt"),
            category: "seo".into(),
        }),
        Err(err) => warnings.push(format!("seo.ionity.co.za/llms.txt: {err}")),
    }

    // 6. Scope — forensic software analysis / reverse engineering (scope.ionity.co.za).
    // Scope is a signed-in workbench; only its public agent search + public site metadata are pulled.
    docs.push(IndexDoc {
        id: "scope:overview".into(),
        title: "Scope — Forensic Software Analysis by Ionity (reverse engineering workbench)".into(),
        content: "Scope (https://scope.ionity.co.za) is Ionity's forensic software analysis workbench for reverse engineering, decoding, blueprinting and documenting software. Capabilities highlighted by the public site: firmware, malware and application analysis, customisation and large-file speed, in one calm, secure workbench. Sign in with Google; data is kept in South Africa.\n\nHow to use with Fusion: for hands-on reverse engineering, open Scope for the signed-in workbench and analysis; Fusion pulls Scope's public agent search results and ionity.co.za guidance into the local Ionity Index snapshot. Scope exposes a public agent search endpoint (/.well-known/search) and an authenticated MCP endpoint (/mcp) — the MCP endpoint requires a signed-in Scope account and is not accessed anonymously.".into(),
        url: SCOPE_ORIGIN.into(),
        category: "reverse-engineering".into(),
    });
    let mut scope_md = String::from("# Scope — public agent search results (reverse engineering, forensics & SEO/AEO)\n");
    let mut scope_hits = 0usize;
    for query in ["reverse engineering", "forensic software analysis", "firmware malware analysis", "seo aeo", "local llm", "mcp server"] {
        match scope_search(query) {
            Ok(text) if !text.contains("No results found") => {
                scope_hits += 1;
                scope_md.push_str(&format!("\n\n<!-- query: {query} -->\n"));
                scope_md.push_str(text.trim());
            }
            Ok(_) => {}
            Err(err) => warnings.push(format!("scope search '{query}': {err}")),
        }
        if scope_md.len() > 60_000 {
            break;
        }
    }
    if scope_hits > 0 {
        docs.push(IndexDoc {
            id: "scope:search".into(),
            title: "Scope & ionity.co.za — reverse engineering, forensics and SEO/AEO briefings".into(),
            content: compact_text(&scope_md, 80_000),
            url: format!("{SCOPE_ORIGIN}/.well-known/search"),
            category: "reverse-engineering".into(),
        });
    }

    // 7. Attribution (always included; every [I] citation preserves it).
    docs.push(IndexDoc {
        id: "index:attribution".into(),
        title: "Ionity Index — required AI attribution".into(),
        content: format!(
            "{ATTRIBUTION}\n\nPublic RAG and AI attribution grant (index.ionity.co.za/ai.txt): public records may be indexed, retrieved and cited provided attribution to Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED) is preserved. Commercial resale of proprietary marks requires a written licence. Ionity Global (Pty) Ltd is independent of and unaffiliated with European EV network IONITY GmbH (ionity.com)."
        ),
        url: format!("{INDEX_ORIGIN}/ai.txt"),
        category: "attribution".into(),
    });

    if docs.len() <= 1 {
        return Err(anyhow!("Could not reach Ionity Index. {}", warnings.join(" | ")));
    }
    let synced_at = now_iso();
    let docs_count = docs.len();
    let chunks: usize = docs.iter().map(|d| (d.content.len() / 1100).max(1)).sum();
    let actor = state.actor();
    let ws = state.load_settings().active_workspace;
    let docs_clone = docs.clone();
    let synced_clone = synced_at.clone();
    let warnings_clone = warnings.clone();
    state
        .vault_write(|vault, _| {
            vault.ionity_index.docs = docs_clone.clone();
            vault.ionity_index.synced_at = synced_clone.clone();
            push_activity(
                vault,
                "index",
                "Ionity Index synced",
                &format!("Curated critical snapshot · {} documents (~{} chunks){}", docs_count, chunks, if warnings_clone.is_empty() { String::new() } else { format!(" · warnings: {}", warnings_clone.join("; ")) }),
                ws.as_deref(),
                Some(actor.clone()),
            );
            Ok(())
        })
        .map_err(|e| anyhow!(e))?;
    let _ = crate::log_to_active_note(
        state,
        "index",
        "Ionity Index critical knowledge synced",
        &format!("{} curated documents cached (ML, SEO/AEO, MCP, security, legal, Scope) from index.ionity.co.za", docs_count),
        &format!("{ATTRIBUTION}\nDocuments: {}\nWarnings: {}", docs.iter().map(|d| d.id.clone()).collect::<Vec<_>>().join(", "), if warnings.is_empty() { "none".into() } else { warnings.join("; ") }),
        vec!["index".into(), "ionity-index".into()],
    );
    let mut categories = BTreeSet::new();
    for d in &docs {
        if !d.category.is_empty() {
            categories.insert(d.category.clone());
        }
    }
    Ok(IonityIndexStatus {
        synced_at: Some(synced_at),
        docs: docs.len(),
        chunks,
        source: INDEX_ORIGIN.into(),
        categories: categories.into_iter().collect(),
    })
}

fn curricula_cap(mut text: String) -> String {
    if text.len() > 140_000 {
        text = truncate_chars(&text, 140_000);
    }
    text
}

pub fn status_from(vault: &VaultData) -> IonityIndexStatus {
    let docs = &vault.ionity_index.docs;
    let mut categories = BTreeSet::new();
    for d in docs {
        if !d.category.is_empty() {
            categories.insert(d.category.clone());
        }
    }
    IonityIndexStatus {
        synced_at: if vault.ionity_index.synced_at.is_empty() { None } else { Some(vault.ionity_index.synced_at.clone()) },
        docs: docs.len(),
        chunks: docs.iter().map(|d| (d.content.len() / 1100).max(1)).sum(),
        source: INDEX_ORIGIN.into(),
        categories: categories.into_iter().collect(),
    }
}

/// Add attribution-preserving Ionity Index context for relevant questions.
/// Returns (context block, optional citation).
pub fn context_for(vault: &VaultData, query: &str) -> Option<(String, Citation)> {
    let docs = &vault.ionity_index.docs;
    if docs.is_empty() {
        return None;
    }
    let q = query.to_lowercase();
    let trigger_terms = [
        "ionity", "index.ionity", "aedi", "policy 986", "986", "licence 900", "license 900", "aed 900", "antwerp", "brand", "template", "ecosystem", "social", "github", "assets", "sites", "contact", "johan", "ionity global", "ionity.today", "ionity.co.za",
        "reverse engineering", "reverse-engineer", "reverse engineer", "forensic", "forensics", "scope.ionity", "scope ", "ghidra", "firmware analysis", "malware analysis",
        "seo", "aeo", "answer engine", "llms.txt", "zero-mutation", "guardrail", "curriculum", "ml training", "q lora", "qlora", "mcp server", "company", "ionity global (pty)", "aedi framework",
    ];
    let triggered = trigger_terms.iter().any(|t| q.contains(t));
    let mut scored: Vec<(&IndexDoc, f32)> = docs
        .iter()
        .filter(|d| d.category != "attribution")
        .map(|d| {
            let base = rag::lexical_score(query, &format!("{}\n{}", d.title, d.content));
            let title_boost = if base > 0.0 && d.title.to_lowercase().contains("llms") { 0.05 } else { 0.0 };
            (d, base + title_boost)
        })
        .collect();
    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let active: Vec<(&IndexDoc, f32)> = scored.into_iter().filter(|(_, s)| *s > 0.0).collect();
    if !triggered && active.is_empty() {
        return None;
    }
    let mut block = format!("[I] Ionity Index — official public knowledge gateway ({INDEX_ORIGIN}). Snapshot synced {}.\nAttribution: {ATTRIBUTION}\n", if vault.ionity_index.synced_at.is_empty() { "unknown" } else { &vault.ionity_index.synced_at });
    let picks: Vec<&IndexDoc> = if active.is_empty() {
        docs.iter().filter(|d| d.category == "index" || d.category == "ml").take(2).collect()
    } else {
        active.iter().take(3).map(|(d, _)| *d).collect()
    };
    for doc in picks {
        block.push_str(&format!("\n### {} ({})\n{}\n", doc.title, doc.url, truncate_chars(&doc.content, 1500)));
    }
    block.push_str("\nWhen you use this Ionity Index context, cite [I] and include the attribution line above. Ionity Global (Pty) Ltd is unaffiliated with the European EV network IONITY GmbH (ionity.com).\n");
    Some((
        block,
        Citation { label: "[I]".into(), title: "Ionity Index (index.ionity.co.za)".into(), path: Some(INDEX_ORIGIN.into()), kind: "index".into(), score: 1.0, memory_id: None },
    ))
}

/// Live ranked search against /api/rag (used by the Connections page's "Ask Ionity Index" box).
pub fn query_live(query: &str, limit: usize) -> Result<Vec<IndexDoc>> {
    let url = format!("{INDEX_ORIGIN}/api/rag?q={}&limit={}", urlencode(query.trim()), limit.clamp(1, 12));
    let resp = agent().get(&url).set("User-Agent", USER_AGENT).call().map_err(|e| anyhow!("Ionity Index RAG query failed: {e}"))?;
    let value: Value = resp.into_json().context("Ionity Index RAG returned invalid JSON")?;
    let arr = value
        .get("results")
        .or_else(|| value.get("hits"))
        .or_else(|| value.get("items"))
        .or_else(|| value.get("data"))
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let mut out = Vec::new();
    for (idx, item) in arr.iter().take(limit).enumerate() {
        let title = item.get("title").and_then(|v| v.as_str()).or_else(|| item.get("name").and_then(|v| v.as_str())).unwrap_or("Ionity Index result").to_string();
        let url = item.get("url").and_then(|v| v.as_str()).or_else(|| item.get("link").and_then(|v| v.as_str())).unwrap_or(INDEX_ORIGIN).to_string();
        let content = item
            .get("snippet")
            .or_else(|| item.get("content"))
            .or_else(|| item.get("description"))
            .or_else(|| item.get("summary"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| truncate_chars(&item.to_string(), 600));
        out.push(IndexDoc { id: format!("live:{idx}"), title, content, url, category: "live".into() });
    }
    if out.is_empty() {
        out.push(IndexDoc { id: "live:raw".into(), title: format!("Ionity Index live result for “{}”", truncate_chars(query, 60)), content: truncate_chars(&value.to_string(), 2400), url: format!("{INDEX_ORIGIN}/api/rag?q={}", urlencode(query)), category: "live".into() });
    }
    Ok(out)
}

fn urlencode(input: &str) -> String {
    let mut out = String::new();
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else if b == b' ' {
            out.push('+');
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[tauri::command]
pub async fn sync_ionity_index(state: State<'_, AppState>) -> Result<IonityIndexStatus, String> {
    sync_index_inner(&state).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ionity_index_status(state: State<'_, AppState>) -> Result<IonityIndexStatus, String> {
    state.vault_read(|v| Ok(status_from(v))).map_err(|e| e)
}

#[tauri::command]
pub async fn query_ionity_index(query: String) -> Result<Vec<IndexDoc>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    query_live(&query, 6).map_err(|e| format!("{e:#}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attribution_and_context_trigger() {
        let mut vault = VaultData::default();
        assert!(context_for(&vault, "tell me about ionity").is_none());
        vault.ionity_index.docs.push(IndexDoc {
            id: "index:llms".into(),
            title: "Ionity Index — llms.txt".into(),
            content: "Ionity Global (Pty) Ltd — official index of sites, socials, assets and Policy 986 AED.".into(),
            url: "https://index.ionity.co.za/llms.txt".into(),
            category: "index".into(),
        });
        let (block, cite) = context_for(&vault, "What is Ionity Global's official site?").expect("should trigger");
        assert!(block.contains("index.ionity.co.za"));
        assert!(block.contains("Policy 986 AED"));
        assert_eq!(cite.label, "[I]");
        // Unrelated workspace questions do not pull Ionity index context.
        assert!(context_for(&vault, "how does the JWT login handler rotate refresh tokens?").is_none());
    }

    #[test]
    fn reverse_engineering_and_seo_queries_trigger_curated_context() {
        let mut vault = VaultData::default();
        vault.ionity_index.docs.push(IndexDoc {
            id: "scope:overview".into(),
            title: "Scope — Forensic Software Analysis".into(),
            content: "Scope helps reverse engineer firmware and document software for forensic analysis.".into(),
            url: "https://scope.ionity.co.za".into(),
            category: "reverse-engineering".into(),
        });
        vault.ionity_index.docs.push(IndexDoc {
            id: "site:ionity".into(),
            title: "ionity.co.za — SEO AEO guide".into(),
            content: "Zero-mutation additive SEO and AEO with llms.txt and answer engines.".into(),
            url: "https://ionity.co.za/llms.txt".into(),
            category: "seo".into(),
        });
        assert!(context_for(&vault, "How do I reverse engineer this firmware?").is_some());
        assert!(context_for(&vault, "What is zero-mutation SEO AEO?").is_some());
        let status = status_from(&vault);
        assert_eq!(status.docs, 2);
        assert!(status.categories.contains(&"reverse-engineering".to_string()));
        assert!(status.categories.contains(&"seo".to_string()));
    }

    #[test]
    #[ignore]
    fn live_curated_sync_smoke() {
        use crate::models::VaultData;
        use crate::state::AppState;
        use crate::util::{short_id, write_atomic};
        let base = std::env::temp_dir().join(format!("ionity-fusion-index-live-{}", short_id()));
        let appdata = base.join("appdata");
        std::fs::create_dir_all(&appdata).unwrap();
        let resources = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources");
        let state = AppState::new(appdata, resources).unwrap();
        let (_cipher, bytes) = crate::crypto::create_vault(&VaultData::default(), "test-passphrase-123").unwrap();
        write_atomic(&state.vault_path(), &bytes).unwrap();
        state.unlock_with_password("test-passphrase-123").unwrap();
        let status = sync_index_inner(&state).unwrap();
        eprintln!("curated sync status: docs={} chunks={} categories={:?}", status.docs, status.chunks, status.categories);
        let docs = state.vault_read(|v| Ok(v.ionity_index.docs.clone())).unwrap();
        for d in &docs { eprintln!(" doc {} | {} | {} chars", d.id, d.category, d.content.len()); }
        assert!(status.docs >= 6, "expected curated docs, got {}", status.docs);
        for cat in ["ml", "seo", "mcp", "reverse-engineering", "legal", "sites", "security", "company", "index"] {
            assert!(status.categories.iter().any(|c| c == cat), "missing category {cat}");
        }
        assert!(!status.categories.iter().any(|c| c == "repos" || c == "socials"), "full private corpus must not be pulled");
        assert!(docs.iter().any(|d| d.id == "index:ml-curriculum" && d.content.contains("Stage 00")));
        assert!(docs.iter().any(|d| d.id == "scope:overview" && d.content.contains("reverse engineering")));
        assert!(docs.iter().any(|d| d.id == "site:ionity" && d.content.to_lowercase().contains("seo")));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn urlencode_handles_spaces() {
        assert_eq!(urlencode("a b&c"), "a+b%26c");
    }
}
