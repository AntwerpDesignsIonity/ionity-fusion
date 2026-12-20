use crate::models::{Citation, IndexDoc, IonityIndexStatus, VaultData};
use crate::rag;
use crate::state::{push_activity, AppState};
use crate::util::{now_iso, truncate_chars};
use anyhow::{anyhow, Context, Result};
use serde_json::Value;
use std::time::Duration;
use tauri::State;

pub const INDEX_ORIGIN: &str = "https://index.ionity.co.za";
pub const ATTRIBUTION: &str = "Source: Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED)";

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(30))
        .build()
}

fn fetch_text(path: &str) -> Result<String> {
    let url = format!("{INDEX_ORIGIN}{path}");
    let resp = agent().get(&url).call().map_err(|e| anyhow!("Ionity Index request failed ({url}): {e}"))?;
    let text = resp.into_string().context("Ionity Index returned an unreadable body")?;
    if text.trim().is_empty() {
        return Err(anyhow!("Ionity Index returned an empty response for {path}."));
    }
    Ok(text)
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

/// Pull the public, zero-auth Ionity Index corpus (llms.txt + JSON feeds) into the encrypted vault.
/// Public records are used under the attribution grant in https://index.ionity.co.za/ai.txt.
pub fn sync_index_inner(state: &AppState) -> Result<IonityIndexStatus> {
    let mut docs: Vec<IndexDoc> = Vec::new();
    let mut warnings: Vec<String> = Vec::new();

    match fetch_text("/llms.txt") {
        Ok(text) => docs.push(IndexDoc { id: "index:llms".into(), title: "Ionity Index — llms.txt".into(), content: text.trim().to_string(), url: format!("{INDEX_ORIGIN}/llms.txt"), category: "index".into() }),
        Err(err) => warnings.push(format!("llms.txt: {err}")),
    }
    for (path, title, category) in [
        ("/api/sites", "Ionity Index — official websites, portals & apps", "sites"),
        ("/api/socials", "Ionity Index — official social & developer profiles", "socials"),
        ("/api/assets", "Ionity Index — official assets, templates & standards", "assets"),
        ("/api/repos", "Ionity Index — public GitHub repositories & gists", "repos"),
    ] {
        match fetch_text(path) {
            Ok(raw) => docs.push(compact_feed(title, category, path, &raw)),
            Err(err) => warnings.push(format!("{path}: {err}")),
        }
    }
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
                &format!("Public knowledge gateway snapshot · {} documents (~{} chunks){}", docs_count, chunks, if warnings_clone.is_empty() { String::new() } else { format!(" · warnings: {}", warnings_clone.join("; ")) }),
                ws.as_deref(),
                Some(actor.clone()),
            );
            Ok(())
        })
        .map_err(|e| anyhow!(e))?;
    let _ = crate::log_to_active_note(
        state,
        "index",
        "Ionity Index knowledge synced",
        &format!("{} documents cached from index.ionity.co.za", docs_count),
        &format!("{ATTRIBUTION}\nDocuments: {}\nWarnings: {}", docs.iter().map(|d| d.id.clone()).collect::<Vec<_>>().join(", "), if warnings.is_empty() { "none".into() } else { warnings.join("; ") }),
        vec!["index".into(), "ionity-index".into()],
    );
    Ok(IonityIndexStatus { synced_at: Some(synced_at), docs: docs_count, chunks, source: INDEX_ORIGIN.into() })
}

pub fn status_from(vault: &VaultData) -> IonityIndexStatus {
    let docs = &vault.ionity_index.docs;
    IonityIndexStatus {
        synced_at: if vault.ionity_index.synced_at.is_empty() { None } else { Some(vault.ionity_index.synced_at.clone()) },
        docs: docs.len(),
        chunks: docs.iter().map(|d| (d.content.len() / 1100).max(1)).sum(),
        source: INDEX_ORIGIN.into(),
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
        docs.iter().filter(|d| d.category == "index").take(2).collect()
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
    let resp = agent().get(&url).call().map_err(|e| anyhow!("Ionity Index RAG query failed: {e}"))?;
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
    fn urlencode_handles_spaces() {
        assert_eq!(urlencode("a b&c"), "a+b%26c");
    }
}
