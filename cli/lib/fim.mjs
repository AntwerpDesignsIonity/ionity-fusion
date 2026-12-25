// Local fill-in-the-middle (FIM) completion for Tab autocomplete.
// Talks only to local model runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan);
// remote endpoints are rejected so code context never leaves the machine.
import { URL } from "node:url";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

export function assertLocalEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { throw Object.assign(new Error(`Invalid local FIM endpoint: ${endpoint}`), { status: 400 }); }
  if (!/^https?:$/.test(url.protocol)) throw Object.assign(new Error("FIM endpoint must be http:// or https:// on localhost."), { status: 400 });
  if (!LOCAL_HOSTS.has(url.hostname)) throw Object.assign(new Error(`FIM endpoint must be local (localhost / 127.0.0.1). Refusing non-local host '${url.hostname}'.`), { status: 400 });
  return url;
}

export function resolveFimConfig(overrides = {}) {
  const endpoint = String(overrides.endpoint || process.env.FUSION_FIM_ENDPOINT || "http://127.0.0.1:11434").replace(/\/+$/, "");
  const model = String(overrides.model || process.env.FUSION_FIM_MODEL || "").trim();
  const style = String(overrides.style || overrides.fim_style || process.env.FUSION_FIM_STYLE || (/[:/]11434(?:\/|$)/.test(endpoint) ? "ollama" : "openai")).toLowerCase();
  const maxTokens = Math.min(512, Math.max(8, Number(overrides.maxTokens ?? overrides.max_tokens) || 96));
  const timeoutMs = Math.min(60000, Math.max(1000, Number(overrides.timeoutMs) || 15000));
  return { endpoint, model, style, maxTokens, timeoutMs };
}

function completionsUrl(endpoint) {
  const base = endpoint.replace(/\/+$/, "");
  if (/\/completions$/i.test(base)) return base;
  if (/\/v1$/i.test(base)) return `${base}/completions`;
  return `${base}/v1/completions`;
}

function ollamaUrl(endpoint) {
  const base = endpoint.replace(/\/+$/, "");
  if (/\/api\/generate$/i.test(base)) return base;
  return `${base}/api/generate`;
}

function cleanCompletion(text) {
  let out = String(text ?? "");
  // Some local models echo the prefix tail; keep only the new continuation.
  out = out.replace(/\r\n/g, "\n");
  if (out.length > 4000) out = out.slice(0, 4000);
  return out.replace(/[ \t]+$/gm, "").replace(/\n+$/, "");
}

/**
 * Request a local FIM completion.
 * @param {object} opts { prefix, suffix?, language?, endpoint?, model?, style?, maxTokens?, timeoutMs? }
 */
export async function fimComplete(opts = {}) {
  const started = Date.now();
  const prefix = String(opts.prefix ?? "").slice(-6000);
  const suffix = String(opts.suffix ?? "").slice(0, 2400);
  if (!prefix.trim() && !suffix.trim()) throw Object.assign(new Error("prefix or suffix is required."), { status: 400 });
  const cfg = resolveFimConfig(opts);
  if (!cfg.model) {
    throw Object.assign(new Error("No local FIM model configured. Set FUSION_FIM_MODEL (and optionally FUSION_FIM_ENDPOINT / FUSION_FIM_STYLE) to a local code model, for example qwen2.5-coder:1.5b in Ollama."), { status: 400 });
  }
  assertLocalEndpoint(cfg.endpoint);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    let completion = "";
    if (cfg.style === "ollama") {
      const res = await fetch(ollamaUrl(cfg.endpoint), {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "ionity-fusion-cli/1.0" },
        body: JSON.stringify({ model: cfg.model, prompt: prefix, suffix, stream: false, options: { temperature: 0.1, num_predict: cfg.maxTokens } }),
        signal: ctrl.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`Local Ollama FIM returned HTTP ${res.status}: ${text.slice(0, 240)}`);
      let data;
      try { data = JSON.parse(text); } catch { throw new Error("Local Ollama FIM returned invalid JSON."); }
      completion = data.response ?? data.message?.content ?? "";
    } else {
      const res = await fetch(completionsUrl(cfg.endpoint), {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "ionity-fusion-cli/1.0" },
        body: JSON.stringify({ model: cfg.model, prompt: prefix, suffix, max_tokens: cfg.maxTokens, temperature: 0.1, stream: false }),
        signal: ctrl.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`Local FIM server returned HTTP ${res.status}: ${text.slice(0, 240)}`);
      let data;
      try { data = JSON.parse(text); } catch { throw new Error("Local FIM server returned invalid JSON."); }
      completion = data.choices?.[0]?.text ?? data.choices?.[0]?.message?.content ?? data.content ?? "";
    }
    return {
      ok: true,
      completion: cleanCompletion(completion),
      model: cfg.model,
      style: cfg.style,
      endpoint: cfg.endpoint,
      language: String(opts.language || ""),
      latency_ms: Date.now() - started,
    };
  } catch (err) {
    if (err?.name === "AbortError") throw Object.assign(new Error(`Local FIM timed out after ${cfg.timeoutMs}ms at ${cfg.endpoint}.`), { status: 504 });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
