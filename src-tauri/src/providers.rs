use crate::ai::{self, ChatEndpoint};
use crate::models::*;
use crate::opencode;
use crate::state::{push_activity, AppState};
use crate::util::{display_path, new_id, now_iso, truncate_chars};
use anyhow::{anyhow, Result};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;
use tauri::State;

#[derive(Clone, Copy, Debug)]
pub struct Preset {
    pub provider_id: &'static str,
    pub label: &'static str,
    pub base_url: &'static str,
    /// openai | anthropic | gemini | ollama
    pub style: &'static str,
    /// api_key | local
    pub auth_kind: &'static str,
}

pub const PRESETS: &[Preset] = &[
    Preset { provider_id: "anthropic", label: "Anthropic Claude", base_url: "https://api.anthropic.com", style: "anthropic", auth_kind: "api_key" },
    Preset { provider_id: "google", label: "Google Gemini", base_url: "https://generativelanguage.googleapis.com", style: "gemini", auth_kind: "api_key" },
    Preset { provider_id: "openai", label: "OpenAI", base_url: "https://api.openai.com/v1", style: "openai", auth_kind: "api_key" },
    Preset { provider_id: "openrouter", label: "OpenRouter", base_url: "https://openrouter.ai/api/v1", style: "openai", auth_kind: "api_key" },
    Preset { provider_id: "deepseek", label: "DeepSeek", base_url: "https://api.deepseek.com/v1", style: "openai", auth_kind: "api_key" },
    Preset { provider_id: "groq", label: "Groq", base_url: "https://api.groq.com/openai/v1", style: "openai", auth_kind: "api_key" },
    Preset { provider_id: "mistral", label: "Mistral AI", base_url: "https://api.mistral.ai/v1", style: "openai", auth_kind: "api_key" },
    Preset { provider_id: "xai", label: "xAI Grok", base_url: "https://api.x.ai/v1", style: "openai", auth_kind: "api_key" },
    Preset { provider_id: "together", label: "Together AI", base_url: "https://api.together.xyz/v1", style: "openai", auth_kind: "api_key" },
    Preset { provider_id: "ollama", label: "Ollama (local)", base_url: "http://127.0.0.1:11434", style: "ollama", auth_kind: "local" },
    Preset { provider_id: "lmstudio", label: "LM Studio (local)", base_url: "http://127.0.0.1:1234/v1", style: "openai", auth_kind: "local" },
    Preset { provider_id: "llamacpp", label: "llama.cpp server (local)", base_url: "http://127.0.0.1:8080/v1", style: "openai", auth_kind: "local" },
    Preset { provider_id: "vllm", label: "vLLM server (local)", base_url: "http://127.0.0.1:8000/v1", style: "openai", auth_kind: "local" },
    Preset { provider_id: "jan", label: "Jan (local)", base_url: "http://127.0.0.1:1337/v1", style: "openai", auth_kind: "local" },
    Preset { provider_id: "local-openai", label: "Local OpenAI-compatible", base_url: "http://127.0.0.1:8080/v1", style: "openai", auth_kind: "local" },
    Preset { provider_id: "custom", label: "Custom OpenAI-compatible", base_url: "", style: "openai", auth_kind: "api_key" },
];

pub fn preset_for(provider_id: &str) -> Option<Preset> {
    PRESETS.iter().find(|p| p.provider_id == provider_id).copied()
}

fn static_models(provider_id: &str) -> Vec<ModelInfo> {
    let ids: &[&str] = match provider_id {
        "anthropic" => &["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
        "google" => &["gemini-2.5-pro", "gemini-2.5-flash"],
        "openai" => &["gpt-4.1", "gpt-4.1-mini", "o4-mini"],
        "openrouter" => &["openai/gpt-4.1", "anthropic/claude-sonnet-4", "google/gemini-2.5-pro"],
        "deepseek" => &["deepseek-chat", "deepseek-reasoner"],
        "groq" => &["llama-3.3-70b-versatile"],
        "mistral" => &["mistral-large-latest"],
        "xai" => &["grok-3"],
        "together" => &["meta-llama/Llama-3.3-70B-Instruct-Turbo"],
        _ => &[],
    };
    ids.iter().map(|id| ModelInfo { id: (*id).into(), label: (*id).into() }).collect()
}

fn local(url: &str) -> bool {
    let l = url.to_lowercase();
    l.contains("localhost") || l.contains("127.0.0.1") || l.contains("[::1]")
}

pub fn mask_key(key: &str) -> String {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "••••••••".into();
    }
    let prefix: String = chars.iter().take(3).collect();
    let suffix: String = chars.iter().skip(chars.len() - 4).collect();
    format!("{prefix}…{suffix}")
}

fn parse_openai_models(value: &Value) -> Vec<ModelInfo> {
    let mut out: Vec<ModelInfo> = value
        .get("data")
        .and_then(|d| d.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("id").and_then(|v| v.as_str()))
                .filter(|id| {
                    let l = id.to_lowercase();
                    !["embed", "whisper", "tts", "dall-e", "moderation", "audio", "image", "rerank", "transcribe", "realtime", "search"].iter().any(|k| l.contains(k))
                })
                .map(|id| ModelInfo { id: id.to_string(), label: id.to_string() })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out.truncate(160);
    out
}

pub fn fetch_models_for(state: &AppState, provider_id: &str, auth_kind: &str, base_url: &str, api_key: &str, opencode_provider: &str) -> Vec<ModelInfo> {
    if auth_kind == "opencode_account" {
        let prefix = format!("{}/", opencode_provider.trim());
        return opencode::list_models(state)
            .into_iter()
            .filter(|m| m.starts_with(&prefix))
            .map(|full| ModelInfo { id: full.clone(), label: full.trim_start_matches(&prefix).to_string() })
            .collect();
    }
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(4)).timeout(Duration::from_secs(18)).build();
    let key = api_key.trim();
    let base = base_url.trim().trim_end_matches('/').to_string();
    let mut models: Vec<ModelInfo> = Vec::new();
    let provider = if provider_id == "custom" { "openai" } else { provider_id };

    if provider == "ollama" {
        if let Ok(resp) = agent.get(&format!("{base}/api/tags")).call() {
            if let Ok(value) = resp.into_json::<Value>() {
                if let Some(arr) = value.get("models").and_then(|m| m.as_array()) {
                    models = arr.iter().filter_map(|m| m.get("name").and_then(|n| n.as_str())).map(|n| ModelInfo { id: n.into(), label: n.into() }).collect();
                }
            }
        }
    } else if provider == "anthropic" {
        if !key.is_empty() {
            if let Ok(resp) = agent.get(&format!("{base}/v1/models?limit=100")).set("x-api-key", key).set("anthropic-version", "2023-06-01").call() {
                if let Ok(value) = resp.into_json::<Value>() {
                    if let Some(arr) = value.get("data").and_then(|d| d.as_array()) {
                        models = arr.iter().filter_map(|m| m.get("id").and_then(|v| v.as_str())).map(|id| ModelInfo { id: id.into(), label: id.into() }).collect();
                    }
                }
            }
        }
    } else if provider == "google" {
        if !key.is_empty() {
            let base = base.trim_end_matches("/v1beta");
            if let Ok(resp) = agent.get(&format!("{base}/v1beta/models?pageSize=200")).set("x-goog-api-key", key).call() {
                if let Ok(value) = resp.into_json::<Value>() {
                    if let Some(arr) = value.get("models").and_then(|d| d.as_array()) {
                        models = arr
                            .iter()
                            .filter(|m| {
                                m.get("supportedGenerationMethods")
                                    .and_then(|s| s.as_array())
                                    .map(|a| a.iter().any(|x| x.as_str() == Some("generateContent")))
                                    .unwrap_or(true)
                            })
                            .filter_map(|m| m.get("name").and_then(|v| v.as_str()).map(|n| n.trim_start_matches("models/").to_string()))
                            .filter(|id| !id.contains("embedding") && !id.contains("aqa"))
                            .map(|id| ModelInfo { label: id.clone(), id })
                            .collect();
                    }
                }
            }
        }
    } else {
        // OpenAI-compatible: /models
        let url = if base.ends_with("/models") { base.clone() } else { format!("{base}/models") };
        if !key.is_empty() || local(&url) {
            let mut req = agent.get(&url);
            if !key.is_empty() {
                req = req.set("Authorization", &format!("Bearer {key}"));
            }
            if let Ok(resp) = req.call() {
                if let Ok(value) = resp.into_json::<Value>() {
                    models = parse_openai_models(&value);
                }
            }
        }
    }
    if models.is_empty() {
        models = static_models(provider_id);
    }
    models
}

// ---------------------------------------------------------------------------
// Views and role resolution
// ---------------------------------------------------------------------------

pub fn view(c: &ProviderConnection) -> ProviderConnectionView {
    ProviderConnectionView {
        id: c.id.clone(),
        provider_id: c.provider_id.clone(),
        label: c.label.clone(),
        auth_kind: c.auth_kind.clone(),
        base_url: c.base_url.clone(),
        opencode_provider: c.opencode_provider.clone(),
        models: c.models.clone(),
        has_key: !c.api_key.is_empty() || c.auth_kind == "opencode_account" || c.auth_kind == "local",
        key_hint: if c.auth_kind == "opencode_account" { "OpenCode connected account".into() } else if c.auth_kind == "local" { "Local runtime · no key needed".into() } else { mask_key(&c.api_key) },
        created_at: c.created_at.clone(),
        updated_at: c.updated_at.clone(),
    }
}

pub fn hub_view(vault: &VaultData, settings: &Settings) -> AiHubView {
    AiHubView {
        connections: vault.providers.iter().map(view).collect(),
        roles: vault.roles.clone(),
        has_legacy_key: !vault.secrets.llm_api_key.is_empty(),
        legacy_provider: settings.provider.clone(),
        subagents: vault.subagents.clone(),
    }
}

#[derive(Clone, Debug, Default)]
pub struct ResolvedModel {
    pub connection_id: Option<String>,
    pub provider_id: String,
    pub label: String,
    pub auth_kind: String,
    pub style: String,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    /// Full identifier used by OpenCode gateway models (provider/model); otherwise same as model.
    pub full_model: String,
    pub via_opencode: bool,
}

impl ResolvedModel {
    pub fn display(&self) -> String {
        if self.label.is_empty() {
            format!("{} · {}", self.provider_id, self.full_model)
        } else {
            format!("{} · {}", self.label, self.full_model)
        }
    }

    pub fn endpoint(&self) -> ChatEndpoint {
        ChatEndpoint { style: self.style.clone(), base_url: self.base_url.clone(), model: self.model.clone(), api_key: self.api_key.clone() }
    }

    pub fn is_usable(&self) -> bool {
        self.via_opencode || self.style == "ollama" || !self.api_key.trim().is_empty() || local(&self.base_url)
    }

    /// True only for runtimes that stay on this machine (Ollama, LM Studio, llama.cpp, vLLM, Jan,
    /// local OpenAI-compatible endpoints or a localhost base URL). OpenCode accounts and any
    /// remote API key route are never local, so no-network mode blocks them.
    pub fn is_local_only(&self) -> bool {
        if self.via_opencode || self.style.eq_ignore_ascii_case("opencode") || self.auth_kind == "opencode_account" {
            return false;
        }
        if self.auth_kind == "local" {
            return true;
        }
        matches!(self.provider_id.as_str(), "ollama" | "lmstudio" | "llamacpp" | "vllm" | "jan" | "local-openai")
            || self.style.eq_ignore_ascii_case("ollama")
            || local(&self.base_url)
    }
}

fn legacy_resolved(settings: &Settings, vault: &VaultData) -> ResolvedModel {
    let style = settings.provider.style.to_lowercase();
    ResolvedModel {
        connection_id: None,
        provider_id: "legacy".into(),
        label: "Saved AI settings".into(),
        auth_kind: "api_key".into(),
        style: style.clone(),
        base_url: settings.provider.base_url.clone(),
        api_key: vault.secrets.llm_api_key.clone(),
        model: settings.provider.model.clone(),
        full_model: settings.provider.model.clone(),
        via_opencode: false,
    }
}

pub fn resolve_target(vault: &VaultData, settings: &Settings, target: Option<&RoleTarget>) -> ResolvedModel {
    let Some(target) = target else { return legacy_resolved(settings, vault) };
    let Some(conn) = vault.providers.iter().find(|p| p.id == target.connection_id) else {
        return legacy_resolved(settings, vault);
    };
    let model = if target.model.trim().is_empty() {
        conn.models.first().map(|m| m.id.clone()).unwrap_or_default()
    } else {
        target.model.clone()
    };
    let mut style = "openai".to_string();
    let mut via_opencode = false;
    if conn.auth_kind == "opencode_account" {
        style = "opencode".into();
        via_opencode = true;
    } else if conn.provider_id == "anthropic" {
        style = "anthropic".into();
    } else if conn.provider_id == "google" {
        style = "gemini".into();
    } else if conn.provider_id == "ollama" {
        style = "ollama".into();
    }
    ResolvedModel {
        connection_id: Some(conn.id.clone()),
        provider_id: conn.provider_id.clone(),
        label: conn.label.clone(),
        auth_kind: conn.auth_kind.clone(),
        style,
        base_url: conn.base_url.clone(),
        api_key: conn.api_key.clone(),
        full_model: model.clone(),
        model,
        via_opencode,
    }
}

/// role: "orchestrator" (main chat) or "aedi" (agent runtime). AEDi falls back to the orchestrator,
/// which falls back to the legacy Settings → AI fields.
pub fn resolve_role(vault: &VaultData, settings: &Settings, role: &str) -> ResolvedModel {
    if role == "aedi" {
        if let Some(target) = vault.roles.aedi.as_ref() {
            return resolve_target(vault, settings, Some(target));
        }
    }
    resolve_target(vault, settings, vault.roles.orchestrator.as_ref())
}

pub fn resolve_subagent(vault: &VaultData, settings: &Settings, agent: &SubAgent) -> ResolvedModel {
    if agent.inherit_model || agent.connection_id.trim().is_empty() || agent.model.trim().is_empty() {
        return resolve_role(vault, settings, "aedi");
    }
    resolve_target(vault, settings, Some(&RoleTarget { connection_id: agent.connection_id.clone(), model: agent.model.clone() }))
}

/// Calls the resolved model, routing OpenCode connected accounts through the bundled engine.
pub fn chat_with_resolved(state: &AppState, resolved: &ResolvedModel, messages: &[(String, String)]) -> Result<String> {
    if state.load_settings().no_network_mode && !resolved.is_local_only() {
        return Err(anyhow!("No-network mode is ON. This model route is not local. Choose a local runtime (Ollama, LM Studio, llama.cpp, vLLM or Jan) or turn off no-network mode in Settings -> Vault & privacy."));
    }
    if resolved.full_model.trim().is_empty() {
        return Err(anyhow!("No model is selected for this role. Open Connections → AI Providers to choose one."));
    }
    if resolved.via_opencode {
        let mut prompt = String::new();
        for (role, content) in messages {
            match role.as_str() {
                "system" => {
                    prompt.push_str("SYSTEM INSTRUCTIONS:\n");
                    prompt.push_str(content);
                    prompt.push_str("\n\n");
                }
                "assistant" => {
                    prompt.push_str("PREVIOUS ASSISTANT REPLY:\n");
                    prompt.push_str(&truncate_chars(content, 4000));
                    prompt.push_str("\n\n");
                }
                _ => {
                    prompt.push_str("USER:\n");
                    prompt.push_str(content);
                    prompt.push_str("\n\n");
                }
            }
        }
        prompt.push_str("Reply as the assistant to the final USER message. Do not use tools or mention this instruction. Return only the reply text.");
        return opencode::run_model_prompt(state, &resolved.full_model, &prompt);
    }
    if !resolved.is_usable() {
        return Err(anyhow!("{} has no usable credential. Add an API key in Connections → AI Providers or use Quick Scan.", resolved.label));
    }
    ai::chat_completion_endpoint(&resolved.endpoint(), messages)
}

// ---------------------------------------------------------------------------
// Environment scan
// ---------------------------------------------------------------------------

const ENV_PROVIDERS: &[(&str, &str, &str)] = &[
    ("ANTHROPIC_API_KEY", "anthropic", "orchestrator"),
    ("GEMINI_API_KEY", "google", "orchestrator"),
    ("OPENAI_API_KEY", "openai", "orchestrator"),
    ("OPENROUTER_API_KEY", "openrouter", "aedi"),
    ("DEEPSEEK_API_KEY", "deepseek", "aedi"),
    ("GROQ_API_KEY", "groq", "aedi"),
    ("MISTRAL_API_KEY", "mistral", "aedi"),
    ("XAI_API_KEY", "xai", "aedi"),
    ("TOGETHER_API_KEY", "together", "aedi"),
];

fn probe_ollama(base: &str) -> Option<Vec<ModelInfo>> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_millis(1500)).build();
    let resp = agent.get(&format!("{}/api/tags", base.trim_end_matches('/'))).call().ok()?;
    let value: Value = resp.into_json().ok()?;
    let arr = value.get("models")?.as_array()?;
    Some(arr.iter().filter_map(|m| m.get("name").and_then(|n| n.as_str())).map(|n| ModelInfo { label: n.to_string(), id: n.to_string() }).collect())
}

fn probe_lmstudio(base: &str) -> Option<Vec<ModelInfo>> {
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_millis(1500)).build();
    let resp = agent.get(&format!("{}/models", base.trim_end_matches('/'))).call().ok()?;
    let value: Value = resp.into_json().ok()?;
    let models = parse_openai_models(&value);
    if models.is_empty() { Some(Vec::new()) } else { Some(models) }
}

fn env_has_key(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

pub fn scan_sources(state: &AppState) -> Result<ScanResult> {
    let vault = state.vault_read(|v| Ok(v.clone())).map_err(|e| anyhow!(e))?;
    let now = now_iso();
    let mut sources: Vec<DiscoveredSource> = Vec::new();
    let mut notes: Vec<String> = Vec::new();
    let mut any_opencode = false;

    // 1. OpenCode connected accounts + their models
    let accounts = opencode::list_accounts(state);
    let oc_models = if accounts.is_empty() { Vec::new() } else { opencode::list_models(state) };
    if !accounts.is_empty() {
        any_opencode = true;
    }
    for (idx, (id, name)) in accounts.iter().enumerate() {
        let prefix = format!("{id}/");
        let models: Vec<ModelInfo> = oc_models
            .iter()
            .filter(|m| m.starts_with(&prefix))
            .map(|full| ModelInfo { id: full.clone(), label: full.trim_start_matches(&prefix).to_string() })
            .collect();
        let connected = vault.providers.iter().any(|p| p.auth_kind == "opencode_account" && p.opencode_provider == *id);
        sources.push(DiscoveredSource {
            id: format!("opencode:{id}"),
            kind: "opencode_account".into(),
            provider_id: "opencode".into(),
            label: format!("OpenCode · {name}"),
            detail: if models.is_empty() { "Connected account (no models listed yet)".into() } else { format!("{} models available through OpenCode sign-in", models.len()) },
            base_url: String::new(),
            masked_secret: "Managed by OpenCode".into(),
            source_ref: format!("opencode:{id}"),
            models,
            recommended_role: if idx == 0 { "orchestrator".into() } else { "aedi".into() },
            connected,
        });
    }

    // 2. Environment API keys (masked only)
    let mut have_gemini = false;
    for (env_name, provider_id, role) in ENV_PROVIDERS {
        if *env_name == "GEMINI_API_KEY" && env_has_key("GEMINI_API_KEY").is_some() {
            have_gemini = true;
        }
        if *env_name == "OPENAI_API_KEY" && have_gemini {
            // no-op; kept for clarity
        }
        if let Some(value) = env_has_key(env_name) {
            let preset = preset_for(provider_id);
            let connected = vault.providers.iter().any(|p| p.provider_id == *provider_id && p.auth_kind == "api_key");
            sources.push(DiscoveredSource {
                id: format!("env:{env_name}:{provider_id}"),
                kind: "env_key".into(),
                provider_id: (*provider_id).into(),
                label: format!("Environment · {env_name}"),
                detail: format!("{} key detected. Import stores it encrypted in your vault.", preset.map(|p| p.label).unwrap_or(provider_id)),
                base_url: preset.map(|p| p.base_url.to_string()).unwrap_or_default(),
                masked_secret: mask_key(&value),
                source_ref: format!("env:{env_name}:{provider_id}"),
                models: Vec::new(),
                recommended_role: (*role).into(),
                connected,
            });
        }
    }
    if have_gemini {
        // Handled above: GOOGLE_API_KEY duplicate is skipped via env name below.
    }
    if let Some(value) = env_has_key("GOOGLE_API_KEY") {
        if !have_gemini {
            if let Some(preset) = preset_for("google") {
                sources.push(DiscoveredSource {
                    id: "env:GOOGLE_API_KEY:google".into(),
                    kind: "env_key".into(),
                    provider_id: "google".into(),
                    label: "Environment · GOOGLE_API_KEY".into(),
                    detail: "Google Gemini key detected. Import stores it encrypted in your vault.".into(),
                    base_url: preset.base_url.into(),
                    masked_secret: mask_key(&value),
                    source_ref: "env:GOOGLE_API_KEY:google".into(),
                    models: Vec::new(),
                    recommended_role: "orchestrator".into(),
                    connected: vault.providers.iter().any(|p| p.provider_id == "google" && p.auth_kind == "api_key"),
                });
            }
        }
    }

    // 3. Local runtimes
    if let Some(models) = probe_ollama("http://127.0.0.1:11434") {
        let connected = vault.providers.iter().any(|p| p.provider_id == "ollama");
        sources.push(DiscoveredSource {
            id: "local:ollama".into(),
            kind: "local_runtime".into(),
            provider_id: "ollama".into(),
            label: "Ollama (local)".into(),
            detail: if models.is_empty() { "Ollama is running — no models pulled yet".into() } else { format!("{} local models available · no key needed", models.len()) },
            base_url: "http://127.0.0.1:11434".into(),
            masked_secret: String::new(),
            source_ref: "local:ollama".into(),
            models,
            recommended_role: "aedi".into(),
            connected,
        });
    }
    let local_openai: &[(&str, &str, &str, &str)] = &[
        ("lmstudio", "LM Studio (local)", "http://127.0.0.1:1234/v1", "load a model in LM Studio to see it here"),
        ("llamacpp", "llama.cpp server (local)", "http://127.0.0.1:8080/v1", "run llama-server with a small GGUF model"),
        ("vllm", "vLLM server (local)", "http://127.0.0.1:8000/v1", "run vLLM with a small instruct model"),
        ("jan", "Jan (local)", "http://127.0.0.1:1337/v1", "start Jan's local API server"),
    ];
    for (provider_id, label, base_url, hint) in local_openai {
        if let Some(models) = probe_lmstudio(base_url) {
            let connected = vault.providers.iter().any(|p| p.provider_id == *provider_id);
            sources.push(DiscoveredSource {
                id: format!("local:{provider_id}"),
                kind: "local_runtime".into(),
                provider_id: (*provider_id).into(),
                label: (*label).into(),
                detail: if models.is_empty() { format!("{label} is running — {hint}") } else { format!("{} local model(s) available · no key needed", models.len()) },
                base_url: (*base_url).into(),
                masked_secret: String::new(),
                source_ref: format!("local:{provider_id}"),
                models,
                recommended_role: "aedi".into(),
                connected,
            });
        }
    }

    // 4. Informational CLI session checks
    let home = std::env::var("USERPROFILE").map(PathBuf::from).unwrap_or_default();
    let appdata = std::env::var("APPDATA").map(PathBuf::from).unwrap_or_default();
    let checks = [
        ("Claude Code session", home.join(".claude").join(".credentials.json")),
        ("Codex CLI session", home.join(".codex").join("auth.json")),
        ("Gemini CLI session", home.join(".gemini").join("oauth_creds.json")),
        ("Google Cloud ADC", appdata.join("gcloud").join("application_default_credentials.json")),
    ];
    let mut found: Vec<&str> = Vec::new();
    for (label, path) in checks {
        if path.is_file() {
            found.push(label);
        }
    }
    if !found.is_empty() {
        notes.push(format!("Detected {} on this PC. Use the matching OpenCode connected account or add an API key; Fusion does not copy browser or CLI secrets automatically.", found.join(", ")));
    }
    if accounts.is_empty() {
        notes.push("No OpenCode accounts are connected yet. You can paste an API key or run OpenCode sign-in from the bundled engine.".into());
    }
    let _ = display_path(&std::env::temp_dir());

    Ok(ScanResult { sources, scanned_at: now, opencode_available: any_opencode, notes })
}

// ---------------------------------------------------------------------------
// Connection commands
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct ProviderConnectionInput {
    id: Option<String>,
    provider_id: String,
    label: Option<String>,
    auth_kind: Option<String>,
    base_url: Option<String>,
    api_key: Option<String>,
    models: Option<Vec<ModelInfo>>,
    opencode_provider: Option<String>,
}

async fn save_connection_async(state: &AppState, input: ProviderConnectionInput) -> Result<ProviderConnectionView> {
    let provider_id = input.provider_id.trim().to_lowercase();
    let preset = preset_for(&provider_id);
    if preset.is_none() && provider_id != "opencode" {
        return Err(anyhow!("Unknown provider '{provider_id}'."));
    }
    let existing: Option<ProviderConnection> = state
        .vault_read(|v| Ok(v.providers.iter().find(|p| Some(&p.id) == input.id.as_ref()).cloned()))
        .map_err(|e| anyhow!(e))?;
    let auth_kind = input.auth_kind.clone().unwrap_or_else(|| {
        if provider_id == "opencode" { "opencode_account".into() } else { preset.map(|p| p.auth_kind.to_string()).unwrap_or_else(|| "api_key".into()) }
    });
    if !matches!(auth_kind.as_str(), "api_key" | "opencode_account" | "local") {
        return Err(anyhow!("Unsupported authentication kind '{auth_kind}'."));
    }
    let base_url = input
        .base_url
        .clone()
        .filter(|u| !u.trim().is_empty())
        .or_else(|| existing.as_ref().map(|p| p.base_url.clone()).filter(|u| !u.trim().is_empty()))
        .or_else(|| preset.map(|p| p.base_url.to_string()))
        .unwrap_or_default();
    if auth_kind == "api_key" && base_url.trim().is_empty() {
        return Err(anyhow!("Base URL is required for this provider."));
    }
    let api_key = input
        .api_key
        .clone()
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
        .or_else(|| existing.as_ref().map(|p| p.api_key.clone()))
        .unwrap_or_default();
    if auth_kind == "api_key" && api_key.is_empty() {
        return Err(anyhow!("An API key is required. Paste a key to connect this provider."));
    }
    let opencode_provider = input
        .opencode_provider
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| existing.as_ref().map(|p| p.opencode_provider.clone()))
        .unwrap_or_default();
    if auth_kind == "opencode_account" && opencode_provider.is_empty() {
        return Err(anyhow!("Choose an OpenCode connected account to use."));
    }
    let models: Vec<ModelInfo> = if auth_kind == "opencode_account" && opencode_provider.is_empty() {
        Vec::new()
    } else {
        let supplied = input.models.clone().filter(|m| !m.is_empty());
        match supplied {
            Some(list) => list,
            None => fetch_models_for(state, &provider_id, &auth_kind, &base_url, &api_key, &opencode_provider),
        }
    };
    let label = input
        .label
        .clone()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .or_else(|| existing.as_ref().map(|p| p.label.clone()))
        .unwrap_or_else(|| preset.map(|p| p.label.to_string()).unwrap_or_else(|| "OpenCode account".into()));
    let actor = state.actor();
    let now = now_iso();
    let saved = state.vault_write(|vault, _| {
        let conn = if let Some(mut conn) = vault.providers.iter().find(|p| Some(&p.id) == input.id.as_ref()).cloned() {
            conn.provider_id = provider_id.clone();
            conn.label = label.clone();
            conn.auth_kind = auth_kind.clone();
            conn.base_url = base_url.clone();
            if !api_key.is_empty() {
                conn.api_key = api_key.clone();
            }
            conn.opencode_provider = opencode_provider.clone();
            conn.models = models.clone();
            conn.updated_at = now.clone();
            if let Some(slot) = vault.providers.iter_mut().find(|p| p.id == conn.id) {
                *slot = conn.clone();
            }
            conn
        } else {
            // Every explicit add creates its own connection, so the same provider can be connected twice
            // (for example one key for Main AI and a different key for AEDi / the agent).
            let conn = ProviderConnection {
                id: new_id(),
                provider_id: provider_id.clone(),
                label: label.clone(),
                auth_kind: auth_kind.clone(),
                base_url: base_url.clone(),
                api_key: api_key.clone(),
                opencode_provider: opencode_provider.clone(),
                models: models.clone(),
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            vault.providers.push(conn.clone());
            conn
        };
        push_activity(vault, "provider", &format!("AI provider saved: {}", conn.label), &format!("{} · {} models · {}", conn.auth_kind, conn.models.len(), if conn.api_key.is_empty() { conn.opencode_provider.clone() } else { mask_key(&conn.api_key) }), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
        Ok(conn)
    })
    .map_err(|e| anyhow!(e))?;
    Ok(view(&saved))
}

pub async fn connect_ai_source_inner(state: &AppState, source_ref: &str) -> Result<ProviderConnectionView> {
    let trimmed = source_ref.trim();
    if let Some(auth_id) = trimmed.strip_prefix("opencode:") {
        let accounts = opencode::list_accounts(state);
        let (_, name) = accounts.into_iter().find(|(id, _)| id == auth_id).ok_or_else(|| anyhow!("OpenCode account '{auth_id}' is no longer available."))?;
        let all_models = opencode::list_models(state);
        let prefix = format!("{auth_id}/");
        let models: Vec<ModelInfo> = all_models
            .into_iter()
            .filter(|m| m.starts_with(&prefix))
            .map(|full| ModelInfo { id: full.clone(), label: full.trim_start_matches(&prefix).to_string() })
            .collect();
        if models.is_empty() {
            return Err(anyhow!("OpenCode account '{name}' has no available models yet."));
        }
        let actor = state.actor();
        let now = now_iso();
        let saved = state.vault_write(|vault, _| {
            if let Some(existing) = vault.providers.iter_mut().find(|p| p.auth_kind == "opencode_account" && p.opencode_provider == auth_id) {
                existing.label = name.clone();
                existing.models = models.clone();
                existing.updated_at = now.clone();
                return Ok(existing.clone());
            }
            let conn = ProviderConnection {
                id: new_id(),
                provider_id: "opencode".into(),
                label: name.clone(),
                auth_kind: "opencode_account".into(),
                base_url: String::new(),
                api_key: String::new(),
                opencode_provider: auth_id.to_string(),
                models: models.clone(),
                created_at: now.clone(),
                updated_at: now.clone(),
            };
            vault.providers.push(conn.clone());
            push_activity(vault, "provider", &format!("Connected account added: {name}"), &format!("OpenCode connected account · {} models · no token copied", models.len()), state.load_settings().active_workspace.as_deref(), Some(actor.clone()));
            Ok(conn)
        })
        .map_err(|e| anyhow!(e))?;
        return Ok(view(&saved));
    }
    if let Some(rest) = trimmed.strip_prefix("env:") {
        let mut parts = rest.splitn(2, ':');
        let env_name = parts.next().unwrap_or("");
        let provider_id = parts.next().unwrap_or("");
        let value = env_has_key(env_name).ok_or_else(|| anyhow!("Environment variable {env_name} is no longer set."))?;
        let preset = preset_for(provider_id).ok_or_else(|| anyhow!("Unknown provider in source '{trimmed}'."))?;
        return save_connection_async(
            state,
            ProviderConnectionInput {
                id: None,
                provider_id: provider_id.to_string(),
                label: Some(format!("{} · {}", preset.label, env_name)),
                auth_kind: Some("api_key".into()),
                base_url: Some(preset.base_url.to_string()),
                api_key: Some(value),
                models: None,
                opencode_provider: None,
            },
        )
        .await;
    }
    if let Some(kind) = trimmed.strip_prefix("local:") {
        let (provider_id, label, base_url) = match kind {
            "ollama" => ("ollama", "Ollama (local)", "http://127.0.0.1:11434"),
            "lmstudio" => ("lmstudio", "LM Studio (local)", "http://127.0.0.1:1234/v1"),
            "llamacpp" => ("llamacpp", "llama.cpp server (local)", "http://127.0.0.1:8080/v1"),
            "vllm" => ("vllm", "vLLM server (local)", "http://127.0.0.1:8000/v1"),
            "jan" => ("jan", "Jan (local)", "http://127.0.0.1:1337/v1"),
            other => return Err(anyhow!("Unknown local runtime '{other}'.")),
        };
        return save_connection_async(
            state,
            ProviderConnectionInput {
                id: None,
                provider_id: provider_id.to_string(),
                label: Some(label.to_string()),
                auth_kind: Some("local".into()),
                base_url: Some(base_url.to_string()),
                api_key: None,
                models: None,
                opencode_provider: None,
            },
        )
        .await;
    }
    Err(anyhow!("Unsupported source reference. Only OpenCode accounts, environment keys and local runtimes can be connected."))
}

#[tauri::command]
pub async fn scan_ai_sources(state: State<'_, AppState>) -> Result<ScanResult, String> {
    scan_sources(&state).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn connect_ai_source(state: State<'_, AppState>, source_ref: String) -> Result<ProviderConnectionView, String> {
    connect_ai_source_inner(&state, &source_ref).await.map_err(|e| format!("{e:#}"))
}

/// Autopilot: import detected environment API keys (if their provider is not connected yet) and, when
/// no Main AI is assigned, pick the best available source on this PC (OpenCode account > env key >
/// local runtime) and assign a sensible chat model automatically. Runs once per unlock from the UI
/// when Settings.autopilot is enabled so users do not have to click Quick Scan by hand.
#[tauri::command]
pub async fn auto_setup_ai(state: State<'_, AppState>) -> Result<AutoSetupResult, String> {
    let settings = state.load_settings();
    if !settings.autopilot {
        return Ok(AutoSetupResult { enabled: false, message: "Autopilot is off in Settings.".into(), ..Default::default() });
    }
    let mut imported = 0usize;
    let env_sources = [
        ("ANTHROPIC_API_KEY", "anthropic"),
        ("GEMINI_API_KEY", "google"),
        ("GOOGLE_API_KEY", "google"),
        ("OPENAI_API_KEY", "openai"),
        ("OPENROUTER_API_KEY", "openrouter"),
        ("DEEPSEEK_API_KEY", "deepseek"),
        ("GROQ_API_KEY", "groq"),
        ("MISTRAL_API_KEY", "mistral"),
        ("XAI_API_KEY", "xai"),
        ("TOGETHER_API_KEY", "together"),
    ];
    let mut seen_providers: Vec<String> = Vec::new();
    for (env_name, provider_id) in env_sources {
        if env_has_key(env_name).is_none() || seen_providers.iter().any(|p| p == provider_id) {
            continue;
        }
        let already = state
            .vault_read(|v| Ok(v.providers.iter().any(|p| p.provider_id == provider_id && p.auth_kind == "api_key")))
            .unwrap_or(false);
        if already {
            seen_providers.push(provider_id.to_string());
            continue;
        }
        let source_ref = format!("env:{env_name}:{provider_id}");
        match connect_ai_source_inner(&state, &source_ref).await {
            Ok(_) => {
                imported += 1;
                seen_providers.push(provider_id.to_string());
            }
            Err(err) => {
                eprintln!("[ionity-fusion] autopilot env import {env_name} skipped: {err:#}");
            }
        }
    }
    let has_role = state.vault_read(|v| Ok(v.roles.orchestrator.is_some())).unwrap_or(false);
    let mut newly_configured = false;
    let mut label = String::new();
    let mut model_chosen = String::new();
    if !has_role {
        let scan = scan_sources(&state).map_err(|e| format!("{e:#}"))?;
        // Preserve the engine's account order (first OpenCode account wins, e.g. DeepSeek) while
        // still preferring real connected accounts over env keys and local runtimes.
        let mut pick: Option<&DiscoveredSource> = None;
        let mut best_score: i32 = -1;
        for src in scan.sources.iter().filter(|src| !src.models.is_empty()) {
            let score = match src.kind.as_str() {
                "opencode_account" => 3,
                "env_key" => 2,
                "local_runtime" => 1,
                _ => 0,
            };
            if score > best_score {
                best_score = score;
                pick = Some(src);
            }
        }
        if let Some(src) = pick {
            match connect_ai_source_inner(&state, &src.source_ref).await {
                Ok(conn) => {
                    let model = conn
                        .models
                        .iter()
                        .find(|m| {
                            let id = m.id.to_lowercase();
                            !["auto", "embed", "guard", "moderation", "whisper", "tts", "vision-only"].iter().any(|k| id.contains(k))
                        })
                        .or_else(|| conn.models.first())
                        .map(|m| m.id.clone())
                        .unwrap_or_default();
                    if !model.is_empty() {
                        let actor = state.actor();
                        let ws = state.load_settings().active_workspace;
                        state
                            .vault_write(|vault, _| {
                                vault.roles.orchestrator = Some(RoleTarget { connection_id: conn.id.clone(), model: model.clone() });
                                push_activity(
                                    vault,
                                    "provider",
                                    "Autopilot selected Main AI",
                                    &format!("{} · {} selected automatically from this PC's available sources; AEDi inherits it unless assigned separately.", conn.label, model),
                                    ws.as_deref(),
                                    Some(actor.clone()),
                                );
                                Ok(())
                            })
                            .map_err(|e| format!("{e:#}"))?;
                        newly_configured = true;
                        label = conn.label.clone();
                        model_chosen = model;
                    }
                }
                Err(err) => eprintln!("[ionity-fusion] autopilot connect {} failed: {err:#}", src.id),
            }
        }
    }
    let message = if newly_configured {
        format!(
            "Autopilot connected {} · {} as Main AI{}. Orchestration is ON — just start chatting.",
            label,
            model_chosen,
            if imported > 0 { format!(" and imported {imported} environment API key{}", if imported == 1 { "" } else { "s" }) } else { String::new() }
        )
    } else if imported > 0 {
        format!("Autopilot imported {imported} environment API key{} into your encrypted vault.", if imported == 1 { "" } else { "s" })
    } else if has_role {
        "Autopilot: Main AI is already configured.".into()
    } else {
        "Autopilot found no AI provider yet — add one in Connections or start a local runtime.".into()
    };
    Ok(AutoSetupResult {
        enabled: true,
        newly_configured,
        imported_keys: imported,
        label,
        model: model_chosen,
        message,
    })
}

#[tauri::command]
pub async fn save_provider_connection(state: State<'_, AppState>, input: ProviderConnectionInput) -> Result<ProviderConnectionView, String> {
    save_connection_async(&state, input).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn refresh_provider_models(state: State<'_, AppState>, id: String) -> Result<ProviderConnectionView, String> {
    let conn = state.vault_read(|v| v.providers.iter().find(|p| p.id == id).cloned().ok_or_else(|| anyhow!("Provider connection not found."))).map_err(|e| e)?;
    let models = fetch_models_for(&state, &conn.provider_id, &conn.auth_kind, &conn.base_url, &conn.api_key, &conn.opencode_provider);
    if models.is_empty() {
        return Err("No models were returned by this provider. Check the key, base URL and connection.".into());
    }
    let updated = state
        .vault_write(|vault, _| {
            let c = vault.providers.iter_mut().find(|p| p.id == id).ok_or_else(|| anyhow!("Provider connection not found."))?;
            c.models = models.clone();
            c.updated_at = now_iso();
            Ok(c.clone())
        })
        .map_err(|e| e)?;
    Ok(view(&updated))
}

#[tauri::command]
pub async fn delete_provider_connection(state: State<'_, AppState>, id: String) -> Result<AiHubView, String> {
    let now = now_iso();
    let _ = now;
    let view = state
        .vault_write(|vault, _| {
            let Some(pos) = vault.providers.iter().position(|p| p.id == id) else { return Ok(()) };
            let removed = vault.providers.remove(pos);
            if vault.roles.orchestrator.as_ref().map(|r| r.connection_id == id).unwrap_or(false) {
                vault.roles.orchestrator = None;
            }
            if vault.roles.aedi.as_ref().map(|r| r.connection_id == id).unwrap_or(false) {
                vault.roles.aedi = None;
            }
            for agent in vault.subagents.iter_mut() {
                if agent.connection_id == id {
                    agent.connection_id.clear();
                    agent.model.clear();
                    agent.inherit_model = true;
                }
            }
            push_activity(vault, "provider", &format!("AI provider removed: {}", removed.label), "Credential and its model list were removed from the vault.", None, None);
            Ok(())
        })
        .map_err(|e| e)?;
    let _ = view;
    let settings = state.load_settings();
    state.vault_read(|v| Ok(hub_view(v, &settings))).map_err(|e| e)
}

#[tauri::command]
pub async fn set_role(state: State<'_, AppState>, role: String, connection_id: Option<String>, model: Option<String>) -> Result<AiHubView, String> {
    let role = role.trim().to_lowercase();
    if !matches!(role.as_str(), "orchestrator" | "aedi") {
        return Err("Role must be 'orchestrator' or 'aedi'.".into());
    }
    let target = match (connection_id.filter(|s| !s.trim().is_empty()), model.filter(|s| !s.trim().is_empty())) {
        (Some(cid), Some(m)) => Some(RoleTarget { connection_id: cid, model: m }),
        (None, _) => None,
        (Some(_), None) => return Err("Choose a model for this role.".into()),
    };
    if let Some(t) = &target {
        state
            .vault_read(|v| {
                let conn = v.providers.iter().find(|p| p.id == t.connection_id).ok_or_else(|| anyhow!("Provider connection not found."))?;
                if !conn.models.iter().any(|m| m.id == t.model) && !conn.models.is_empty() {
                    return Err(anyhow!("Model '{}' is not in the model list for {}. Refresh models and try again.", t.model, conn.label));
                }
                Ok(())
            })
            .map_err(|e| e)?;
    }
    let new_settings = state
        .update_settings(|s| {
            // Settings update is only used to mirror the legacy label for display fallbacks.
            if role == "orchestrator" {
                if target.is_none() && s.provider.model.is_empty() {
                    s.provider.model = "gpt-4o-mini".into();
                }
            }
        })
        .map_err(|e| format!("{e:#}"))?;
    let actor = state.actor();
    state
        .vault_write(|vault, _| {
            let mut legacy: Option<(ProviderSettings, String)> = None;
            if role == "orchestrator" {
                vault.roles.orchestrator = target.clone();
                if let Some(t) = &target {
                    if let Some(conn) = vault.providers.iter().find(|p| p.id == t.connection_id) {
                        if conn.auth_kind == "api_key" && !conn.api_key.is_empty() {
                            let style = match conn.provider_id.as_str() {
                                "anthropic" => "openai",
                                "ollama" => "ollama",
                                _ => "openai",
                            };
                            let _ = style;
                            legacy = Some((ProviderSettings { style: "openai".into(), base_url: conn.base_url.clone(), model: t.model.clone() }, conn.api_key.clone()));
                        }
                    }
                }
            } else {
                vault.roles.aedi = target.clone();
            }
            let detail = match &target {
                Some(t) => format!("{} → {}", role, t.model),
                None => format!("{role} cleared"),
            };
            push_activity(vault, "provider", &format!("AI role updated ({role})"), &detail, new_settings.active_workspace.as_deref(), Some(actor.clone()));
            Ok(legacy)
        })
        .map_err(|e| e)?;
    let settings = state.load_settings();
    state.vault_read(|v| Ok(hub_view(v, &settings))).map_err(|e| e)
}

#[tauri::command]
pub async fn get_ai_hub(state: State<'_, AppState>) -> Result<AiHubView, String> {
    let settings = state.load_settings();
    state.vault_read(|v| Ok(hub_view(v, &settings)))
}

#[tauri::command]
pub async fn test_provider_connection(state: State<'_, AppState>, connection_id: String, model: Option<String>) -> Result<String, String> {
    let settings = state.load_settings();
    let resolved = state
        .vault_read(|v| {
            let conn = v.providers.iter().find(|p| p.id == connection_id).ok_or_else(|| anyhow!("Provider connection not found."))?;
            let chosen = model.filter(|m| !m.trim().is_empty()).unwrap_or_else(|| conn.models.first().map(|m| m.id.clone()).unwrap_or_default());
            Ok(resolve_target(v, &settings, Some(&RoleTarget { connection_id: connection_id.clone(), model: chosen })))
        })
        .map_err(|e| e)?;
    let reply = chat_with_resolved(&state, &resolved, &ai::test_messages()).map_err(|e| format!("{e:#}"))?;
    Ok(format!("Connected to {} — reply: {}", resolved.display(), truncate_chars(reply.trim(), 80)))
}

#[tauri::command]
pub async fn test_role(state: State<'_, AppState>, role: String) -> Result<String, String> {
    let settings = state.load_settings();
    let resolved = state.vault_read(|v| Ok(resolve_role(v, &settings, &role))).map_err(|e| e)?;
    let reply = chat_with_resolved(&state, &resolved, &ai::test_messages()).map_err(|e| format!("{e:#}"))?;
    Ok(format!("Connected to {} — reply: {}", resolved.display(), truncate_chars(reply.trim(), 80)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_and_masking() {
        assert_eq!(preset_for("anthropic").unwrap().style, "anthropic");
        assert_eq!(preset_for("google").unwrap().style, "gemini");
        assert_eq!(preset_for("ollama").unwrap().auth_kind, "local");
        assert_eq!(mask_key("sk-ant-1234567890abcdef"), "sk-…cdef");
        assert_eq!(mask_key("short"), "••••••••");
    }

    #[test]
    fn role_resolution_uses_connections_then_fallback() {
        let settings = Settings::default();
        let mut vault = VaultData::default();
        vault.secrets.llm_api_key = "legacy-key".into();
        let resolved = resolve_role(&vault, &settings, "orchestrator");
        assert_eq!(resolved.provider_id, "legacy");
        assert_eq!(resolved.api_key, "legacy-key");
        let conn = ProviderConnection {
            id: "c1".into(),
            provider_id: "anthropic".into(),
            label: "Anthropic Claude".into(),
            auth_kind: "api_key".into(),
            base_url: "https://api.anthropic.com".into(),
            api_key: "k".into(),
            models: vec![ModelInfo { id: "claude-sonnet-4-5".into(), label: "claude-sonnet-4-5".into() }],
            ..Default::default()
        };
        vault.providers.push(conn);
        vault.roles.orchestrator = Some(RoleTarget { connection_id: "c1".into(), model: "claude-sonnet-4-5".into() });
        let resolved = resolve_role(&vault, &settings, "orchestrator");
        assert_eq!(resolved.style, "anthropic");
        assert_eq!(resolved.model, "claude-sonnet-4-5");
        // AEDi inherits the orchestrator when not separately assigned.
        let aedi = resolve_role(&vault, &settings, "aedi");
        assert_eq!(aedi.model, "claude-sonnet-4-5");
        // OpenCode connected account resolves to the gateway.
        vault.providers.push(ProviderConnection {
            id: "c2".into(),
            provider_id: "opencode".into(),
            label: "DeepSeek".into(),
            auth_kind: "opencode_account".into(),
            opencode_provider: "deepseek".into(),
            models: vec![ModelInfo { id: "deepseek/deepseek-flash".into(), label: "deepseek-flash".into() }],
            ..Default::default()
        });
        vault.roles.aedi = Some(RoleTarget { connection_id: "c2".into(), model: "deepseek/deepseek-flash".into() });
        let aedi = resolve_role(&vault, &settings, "aedi");
        assert!(aedi.via_opencode);
        assert_eq!(aedi.full_model, "deepseek/deepseek-flash");
    }

    #[test]
    fn no_network_mode_only_allows_local_routes() {
        let remote = ResolvedModel {
            provider_id: "anthropic".into(),
            auth_kind: "api_key".into(),
            style: "anthropic".into(),
            base_url: "https://api.anthropic.com".into(),
            api_key: "k".into(),
            model: "claude-sonnet-4-5".into(),
            full_model: "claude-sonnet-4-5".into(),
            ..Default::default()
        };
        assert!(!remote.is_local_only(), "remote API-key routes must be blocked");
        let gateway = ResolvedModel {
            provider_id: "opencode".into(),
            auth_kind: "opencode_account".into(),
            style: "opencode".into(),
            via_opencode: true,
            full_model: "deepseek/deepseek-flash".into(),
            ..Default::default()
        };
        assert!(!gateway.is_local_only(), "OpenCode accounts are cloud routes");
        let openai_key_on_localhost = ResolvedModel {
            provider_id: "openai".into(),
            auth_kind: "api_key".into(),
            style: "openai".into(),
            base_url: "http://127.0.0.1:8080/v1".into(),
            api_key: "unused".into(),
            model: "local".into(),
            full_model: "local".into(),
            ..Default::default()
        };
        assert!(openai_key_on_localhost.is_local_only());
        let ollama = ResolvedModel {
            provider_id: "ollama".into(),
            auth_kind: "local".into(),
            style: "ollama".into(),
            base_url: "http://127.0.0.1:11434".into(),
            model: "qwen2.5-coder:1.5b".into(),
            full_model: "qwen2.5-coder:1.5b".into(),
            ..Default::default()
        };
        assert!(ollama.is_local_only());
        let lmstudio = ResolvedModel {
            provider_id: "lmstudio".into(),
            auth_kind: "local".into(),
            style: "openai".into(),
            base_url: "http://localhost:1234/v1".into(),
            model: "qwen2.5-coder".into(),
            full_model: "qwen2.5-coder".into(),
            ..Default::default()
        };
        assert!(lmstudio.is_local_only());
        let mut settings = Settings::default();
        assert!(!settings.no_network_mode && !settings.network_blocked(), "no-network mode must default OFF");
        settings.no_network_mode = true;
        assert!(settings.network_blocked());
    }
}
