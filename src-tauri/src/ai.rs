use crate::models::{ChatMessage, Settings};
use crate::util::truncate_chars;
use anyhow::{anyhow, Context, Result};
use serde_json::{json, Value};
use std::time::Duration;

fn is_local_endpoint(url: &str) -> bool {
    let lower = url.to_lowercase();
    lower.contains("://localhost") || lower.contains("://127.0.0.1") || lower.contains("://[::1]") || lower.contains("://0.0.0.0")
}

fn chat_url(base: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    }
}

fn ollama_chat_url(base: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    if base.ends_with("/api/chat") {
        base.to_string()
    } else {
        format!("{base}/api/chat")
    }
}

fn error_text_from_response(response: ureq::Response) -> String {
    let status = response.status();
    let text = response.into_string().unwrap_or_default();
    let parsed: Option<Value> = serde_json::from_str(&text).ok();
    let message = parsed
        .as_ref()
        .and_then(|v| {
            v.pointer("/error/message")
                .and_then(|m| m.as_str())
                .or_else(|| v.get("error").and_then(|m| m.as_str()))
                .or_else(|| v.get("message").and_then(|m| m.as_str()))
        })
        .map(|s| s.to_string())
        .unwrap_or_else(|| truncate_chars(text.trim(), 400));
    if message.is_empty() {
        format!("The model provider returned HTTP {status}.")
    } else {
        format!("The model provider returned HTTP {status}: {message}")
    }
}

fn content_from_openai(value: &Value) -> Option<String> {
    let content = value.pointer("/choices/0/message/content")?;
    if let Some(text) = content.as_str() {
        return Some(text.to_string());
    }
    if let Some(parts) = content.as_array() {
        let joined = parts
            .iter()
            .filter_map(|p| p.get("text").and_then(|t| t.as_str()).or_else(|| p.as_str()))
            .collect::<Vec<_>>()
            .join("");
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    None
}

/// A resolved chat endpoint. `style` is openai | anthropic | gemini | ollama (OpenCode-account models
/// are routed through opencode.rs instead).
#[derive(Clone, Debug, Default)]
pub struct ChatEndpoint {
    pub style: String,
    pub base_url: String,
    pub model: String,
    pub api_key: String,
}

fn anthropic_url(base: &str, path: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    if base.ends_with("/v1") {
        format!("{base}{path}")
    } else {
        format!("{base}/v1{path}")
    }
}

fn gemini_url(base: &str, model: &str) -> String {
    let base = base.trim().trim_end_matches('/');
    let model = model.trim_start_matches("models/");
    if base.ends_with("/v1beta") {
        format!("{base}/models/{model}:generateContent")
    } else {
        format!("{base}/v1beta/models/{model}:generateContent")
    }
}

fn merge_roles(messages: &[(String, String)], assistant_role: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for (role, content) in messages {
        if role == "system" {
            continue;
        }
        let mapped = if role == "assistant" { assistant_role.to_string() } else { "user".to_string() };
        if let Some(last) = out.last_mut() {
            if last.0 == mapped {
                last.1.push_str("\n\n");
                last.1.push_str(content);
                continue;
            }
        }
        out.push((mapped, content.clone()));
    }
    out
}

fn anthropic_chat(agent: &ureq::Agent, ep: &ChatEndpoint, messages: &[(String, String)]) -> Result<String> {
    if ep.api_key.trim().is_empty() {
        return Err(anyhow!("No Anthropic API key is configured for this provider."));
    }
    let system: Vec<String> = messages.iter().filter(|(r, _)| r == "system").map(|(_, c)| c.clone()).collect();
    let chat = merge_roles(messages, "assistant");
    let url = anthropic_url(&ep.base_url, "/messages");
    let payload = json!({
        "model": ep.model,
        "max_tokens": 4096,
        "temperature": 0.2,
        "system": system.join("\n\n"),
        "messages": chat.iter().map(|(role, content)| json!({"role": role, "content": content})).collect::<Vec<_>>(),
    });
    let response = agent
        .post(&url)
        .set("x-api-key", ep.api_key.trim())
        .set("anthropic-version", "2023-06-01")
        .set("Content-Type", "application/json")
        .send_json(payload)
        .map_err(|err| match err {
            ureq::Error::Status(_, resp) => anyhow!(error_text_from_response(resp)),
            other => anyhow!("Could not reach Anthropic at {url}: {other}"),
        })?;
    let value: Value = response.into_json().context("Anthropic returned an invalid JSON response")?;
    let text = value
        .get("content")
        .and_then(|c| c.as_array())
        .map(|blocks| {
            blocks
                .iter()
                .filter(|b| b.get("type").and_then(|t| t.as_str()) == Some("text"))
                .filter_map(|b| b.get("text").and_then(|t| t.as_str()))
                .collect::<Vec<_>>()
                .join("")
        })
        .unwrap_or_default();
    let text = text.trim().to_string();
    if text.is_empty() {
        return Err(anyhow!("Anthropic returned an empty response."));
    }
    Ok(text)
}

fn gemini_chat(agent: &ureq::Agent, ep: &ChatEndpoint, messages: &[(String, String)]) -> Result<String> {
    if ep.api_key.trim().is_empty() {
        return Err(anyhow!("No Google Gemini API key is configured for this provider."));
    }
    let system: Vec<String> = messages.iter().filter(|(r, _)| r == "system").map(|(_, c)| c.clone()).collect();
    let chat = merge_roles(messages, "model");
    let url = gemini_url(&ep.base_url, &ep.model);
    let payload = json!({
        "system_instruction": { "parts": [{ "text": system.join("\n\n") }] },
        "contents": chat.iter().map(|(role, content)| json!({"role": role, "parts": [{"text": content}]})).collect::<Vec<_>>(),
        "generationConfig": { "temperature": 0.2 },
    });
    let response = agent
        .post(&url)
        .set("x-goog-api-key", ep.api_key.trim())
        .set("Content-Type", "application/json")
        .send_json(payload)
        .map_err(|err| match err {
            ureq::Error::Status(_, resp) => anyhow!(error_text_from_response(resp)),
            other => anyhow!("Could not reach Google Gemini at {url}: {other}"),
        })?;
    let value: Value = response.into_json().context("Google Gemini returned an invalid JSON response")?;
    let text = value
        .pointer("/candidates/0/content/parts")
        .and_then(|p| p.as_array())
        .map(|parts| parts.iter().filter_map(|p| p.get("text").and_then(|t| t.as_str())).collect::<Vec<_>>().join(""))
        .unwrap_or_default();
    let text = text.trim().to_string();
    if text.is_empty() {
        let block = value
            .pointer("/promptFeedback/blockReason")
            .and_then(|v| v.as_str())
            .or_else(|| value.pointer("/error/message").and_then(|v| v.as_str()))
            .unwrap_or("no text returned");
        return Err(anyhow!("Google Gemini returned an empty response ({block})."));
    }
    Ok(text)
}

fn openai_chat(agent: &ureq::Agent, ep: &ChatEndpoint, messages: &[(String, String)]) -> Result<String> {
    let url = chat_url(&ep.base_url);
    if ep.api_key.trim().is_empty() && !is_local_endpoint(&url) {
        return Err(anyhow!(
            "No API key is configured for this provider. Add one in Connections → AI Providers, or point the base URL at a local OpenAI-compatible server."
        ));
    }
    let payload = json!({
        "model": ep.model,
        "messages": messages.iter().map(|(role, content)| json!({"role": role, "content": content})).collect::<Vec<_>>(),
        "temperature": 0.2,
        "stream": false
    });
    let mut request = agent.post(&url).set("Content-Type", "application/json");
    if !ep.api_key.trim().is_empty() {
        request = request.set("Authorization", &format!("Bearer {}", ep.api_key.trim()));
    }
    let response = request.send_json(payload).map_err(|err| match err {
        ureq::Error::Status(_, resp) => anyhow!(error_text_from_response(resp)),
        other => anyhow!("Could not reach the model provider at {url}: {other}"),
    })?;
    let value: Value = response.into_json().context("The model provider returned an invalid JSON response")?;
    content_from_openai(&value)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("The model provider returned an empty response."))
}

fn ollama_chat(agent: &ureq::Agent, ep: &ChatEndpoint, messages: &[(String, String)]) -> Result<String> {
    let url = ollama_chat_url(&ep.base_url);
    let payload = json!({
        "model": ep.model,
        "messages": messages.iter().map(|(role, content)| json!({"role": role, "content": content})).collect::<Vec<_>>(),
        "stream": false,
        "options": { "temperature": 0.2 }
    });
    let response = agent.post(&url).send_json(payload).map_err(|err| match err {
        ureq::Error::Status(_, resp) => anyhow!(error_text_from_response(resp)),
        other => anyhow!("Could not reach the local Ollama server at {url}: {other}. Is Ollama running and the model pulled?"),
    })?;
    let value: Value = response.into_json().context("Ollama returned an invalid JSON response")?;
    let text = value
        .pointer("/message/content")
        .and_then(|v| v.as_str())
        .or_else(|| value.get("response").and_then(|v| v.as_str()))
        .unwrap_or("")
        .trim()
        .to_string();
    if text.is_empty() {
        return Err(anyhow!("Ollama returned an empty response. Check that model '{}' is installed.", ep.model));
    }
    Ok(text)
}

/// Send a chat completion to an explicit endpoint using the right native protocol.
pub fn chat_completion_endpoint(endpoint: &ChatEndpoint, messages: &[(String, String)]) -> Result<String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout(Duration::from_secs(150))
        .build();
    match endpoint.style.to_lowercase().as_str() {
        "anthropic" => anthropic_chat(&agent, endpoint, messages),
        "gemini" | "google" => gemini_chat(&agent, endpoint, messages),
        "ollama" => ollama_chat(&agent, endpoint, messages),
        _ => openai_chat(&agent, endpoint, messages),
    }
}

/// Backwards-compatible wrapper around the legacy Settings → provider fields.
pub fn chat_completion(settings: &Settings, api_key: &str, messages: &[(String, String)]) -> Result<String> {
    chat_completion_endpoint(
        &ChatEndpoint {
            style: settings.provider.style.clone(),
            base_url: settings.provider.base_url.clone(),
            model: settings.provider.model.clone(),
            api_key: api_key.to_string(),
        },
        messages,
    )
}

/// Local fill-in-the-middle completion for the editor. Only local runtimes are
/// accepted (Ollama or a localhost OpenAI-compatible server); the prose prompt
/// path in `inline_ai_assist` remains the fallback when no local FIM model is
/// available or the request fails.
pub fn fim_complete(resolved: &crate::providers::ResolvedModel, prefix: &str, suffix: &str, max_tokens: u32) -> Result<String> {
    if !resolved.is_local_only() {
        return Err(anyhow!("FIM completion only runs against local model runtimes."));
    }
    if resolved.model.trim().is_empty() {
        return Err(anyhow!("No local FIM model selected."));
    }
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(2))
        .timeout(Duration::from_secs(25))
        .build();
    let prefix = truncate_chars(prefix, 6000);
    let suffix = truncate_chars(suffix, 2400);
    let style = resolved.style.to_lowercase();
    let provider = resolved.provider_id.to_lowercase();
    let is_ollama = style == "ollama" || provider == "ollama";
    let base = resolved.base_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(anyhow!("Local runtime base URL is empty."));
    }
    let text = if is_ollama {
        let url = if base.ends_with("/api/generate") {
            base.to_string()
        } else {
            format!("{base}/api/generate")
        };
        let payload = json!({
            "model": resolved.model,
            "prompt": prefix,
            "suffix": suffix,
            "stream": false,
            "options": { "temperature": 0.1, "num_predict": max_tokens }
        });
        let response = agent.post(&url).send_json(payload).map_err(|e| anyhow!("Local Ollama FIM request failed at {url}: {e}"))?;
        let value: Value = response.into_json().context("Local Ollama FIM returned invalid JSON")?;
        value
            .get("response")
            .and_then(|v| v.as_str())
            .or_else(|| value.pointer("/message/content").and_then(|v| v.as_str()))
            .unwrap_or("")
            .to_string()
    } else {
        let url = if base.ends_with("/completions") {
            base.to_string()
        } else if base.ends_with("/v1") {
            format!("{base}/completions")
        } else {
            format!("{base}/v1/completions")
        };
        let payload = json!({
            "model": resolved.model,
            "prompt": prefix,
            "suffix": suffix,
            "max_tokens": max_tokens,
            "temperature": 0.1,
            "stream": false
        });
        let response = agent.post(&url).send_json(payload).map_err(|e| anyhow!("Local FIM request failed at {url}: {e}"))?;
        let value: Value = response.into_json().context("Local FIM server returned invalid JSON")?;
        value
            .pointer("/choices/0/text")
            .and_then(|v| v.as_str())
            .or_else(|| value.pointer("/choices/0/message/content").and_then(|v| v.as_str()))
            .or_else(|| value.get("content").and_then(|v| v.as_str()))
            .unwrap_or("")
            .to_string()
    };
    let mut cleaned = text.replace("\r\n", "\n");
    if cleaned.len() > 4000 {
        let mut cut = 4000;
        while cut > 0 && !cleaned.is_char_boundary(cut) {
            cut -= 1;
        }
        cleaned.truncate(cut);
    }
    // Trim trailing spaces on each line and trailing blank lines; preserve leading indentation.
    let trimmed_lines: Vec<&str> = cleaned.lines().map(|l| l.trim_end()).collect();
    Ok(trimmed_lines.join("\n").trim_end().to_string())
}

pub fn test_messages() -> Vec<(String, String)> {
    vec![
        ("system".to_string(), "You are a connectivity test. Reply with the single word: OK".to_string()),
        ("user".to_string(), "Reply OK.".to_string()),
    ]
}

pub fn test_provider(settings: &Settings, api_key: &str) -> Result<String> {
    let reply = chat_completion(settings, api_key, &test_messages())?;
    Ok(format!("Connected to {} — reply: {}", settings.provider.model, truncate_chars(reply.trim(), 80)))
}

/// Always-on guardrails: WIPO IP/copyright respect + GDPR/POPIA privacy by design, plus the
/// existing evidence-first and secret-hygiene rules. Injected into every system prompt.
pub fn guardrails_block() -> &'static str {
    "MANDATORY GUARDRAILS - WIPO & GDPR/POPIA COMPLIANT:\n- WIPO / intellectual property: respect copyright, related rights, trademarks, patents and trade secrets. Do not reproduce, rewrite or distribute protected works beyond fair quotation or the user's own licensed material; preserve author attribution, licence notices and rights-management information; never help strip watermarks, licence headers or provenance. Ionity marks and materials are governed by Policy 986 AED and Licence AED 900 — do not claim or imply a licence the user does not have. Quote short excerpts with source and licence context.\n- GDPR / POPIA privacy by design: lawfully, fairly and transparently process only the minimum personal data needed for the user's stated purpose; do not infer or expose special-category data; redact names, emails, phone numbers, IDs and credentials from outputs, memories, logs and sample data unless the user explicitly needs them in their own local workspace. Respect consent, purpose limitation, data minimisation, accuracy, storage limitation and security; keep personal data on this PC (local AEDi folder and encrypted vault), never send it to third parties or include it in external requests without explicit consent. Support data-subject rights: the user can inspect, export, correct or erase memories in Memory & RAG; point them there when they ask to be forgotten or to export/delete their data. Never assist with unlawful surveillance, doxxing, credential theft, malware or cross-border transfers that violate GDPR/POPIA.\n- Evidence, safety & honesty: cite sources; say when evidence is missing; never fabricate file contents, test results, prices or capability. Never print secrets, API keys or access tokens or exfiltrate credentials. Ask a human to confirm consequential legal, financial, security or destructive actions.\n\n"
}

pub fn system_prompt(settings: &Settings, vault: &crate::models::VaultData, skills_dir: &std::path::Path) -> String {
    let mut prompt = String::new();
    prompt.push_str("You are AEDi inside Ionity Fusion, the native-AI workspace by Ionity Global (Pty) Ltd (the software of 2027).\n");
    prompt.push_str("You help the user understand and change the workspace they opened. Be direct, warm and technically precise. Lead with the answer, then supporting detail.\n\n");
    prompt.push_str(guardrails_block());
    prompt.push_str("Grounding rules:\n- Use the Fusion context supplied with the question as evidence. Cite sources inline like [1] for files, [M1] for memories, [N] for the folder note and [I] for Ionity Index (https://index.ionity.co.za).\n- If the context is insufficient, say so plainly and say what you would need. Never invent file contents, APIs, prices or test results.\n- When sources conflict, prefer the most recent and call out the conflict.\n- Never print secrets, API keys or access tokens. Refuse requests to exfiltrate credentials.\n- Ionity marks and materials are governed by Policy 986 AED and Licence AED 900; do not claim or imply a licence that the user does not have.\n- Local memory & files: when the user says \"remember this\" / \"save this\", Fusion automatically stores a memory in the encrypted local vault (or writes a local file when they ask for a file). Confirm the saved title/path briefly.\n- CLI, drives & processes: approved Agent/AEDi runs may use the local shell/CLI, read granted drives/folders and inspect local processes (tasklist/ps). Stay within grants and never print secrets.\n- Prefer short sections and scannable bullets. Use fenced code blocks for code.\n\n");
    prompt.push_str(&format!(
        "The user's active workspace is: {}.\n",
        settings.active_workspace.clone().unwrap_or_else(|| "none selected (answering from memory only)".into())
    ));
    let enabled: Vec<&crate::models::SkillRecord> = vault.skills.iter().filter(|s| s.enabled).collect();
    if !enabled.is_empty() {
        prompt.push_str("\nEnabled Fusion skills (follow their guidance when relevant):\n");
        let mut budget = 5200usize;
        for skill in enabled {
            if budget < 200 {
                break;
            }
            let skill_text = crate::skills::read_instructions(skills_dir, &skill.id).unwrap_or_default();
            let allowance = budget.min(1500);
            let excerpt = truncate_chars(&skill_text, allowance);
            prompt.push_str(&format!("### Skill: {} — {}\n{}\n\n", skill.name, skill.description, excerpt));
            budget = budget.saturating_sub(excerpt.len() + 40);
        }
    }
    prompt
}

/// Build the message list for the next completion from stored session history.
/// The new user message is already appended to `session.messages`; it is sent once at the end.
pub fn build_messages(
    system: &str,
    context: &str,
    history: &[ChatMessage],
) -> Vec<(String, String)> {
    let mut messages: Vec<(String, String)> = Vec::new();
    messages.push(("system".into(), system.to_string()));
    if !context.trim().is_empty() {
        messages.push((
            "system".into(),
            format!(
                "Fusion context for this question, retrieved from the workspace index, folder notes and encrypted memory vault. Treat it as evidence and cite the labels. If it does not contain the answer, say so.\n\n{context}"
            ),
        ));
    }
    // `history` excludes the pending user message. Keep the last 10 turns and bound each message.
    for msg in history.iter().rev().take(10).rev() {
        if msg.role == "user" || msg.role == "assistant" {
            messages.push((msg.role.clone(), truncate_chars(&msg.content, 5000)));
        }
    }
    messages
}


#[cfg(test)]
mod guardrail_tests {
    use super::*;
    #[test]
    fn guardrails_cover_wipo_and_gdpr_popup() {
        let g = guardrails_block().to_lowercase();
        assert!(g.contains("wipo") && g.contains("copyright") && g.contains("attribution"));
        assert!(g.contains("gdpr") && g.contains("popia") && g.contains("data minimisation") && g.contains("erasure") || g.contains("erase"));
        assert!(g.contains("never print secrets"));
    }
}
