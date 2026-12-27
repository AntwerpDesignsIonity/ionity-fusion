// Ionity-Neuro-Technology INT planner (formerly Neumathway).
// Deterministic neuro-symbolic routing, GAT-lite graph attention and POPIA de-identification
// previews, shared with the Cloudflare Worker. Legacy Neumathway endpoints remain as aliases.
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const workerPath = path.resolve(here, "..", "..", "cloudflare", "worker", "worker.mjs");
const mod = await import(pathToFileURL(workerPath).href);

export const { planNeuroSymbolic, stripPersonal, tokenize } = mod;
export const ENGINE = mod.ENGINE || "Ionity-Neuro-Technology INT/1";
export const LEGACY_ENGINE = "Neumathway/1";
export const BRAND = "Ionity-Neuro-Technology INT";
export const SHORT_NAME = "INT";
export const PUBLIC_PLAN_ENDPOINT = "https://ai.ionity.co.za/api/neuro-technology/plan";
export const PUBLIC_HEALTH_ENDPOINT = "https://ai.ionity.co.za/api/neuro-technology/health";
export const LEGACY_PUBLIC_PLAN_ENDPOINT = "https://ai.ionity.co.za/api/neumathway/plan";

/** Plan locally (default) or through the public Cloudflare Worker. */
export async function getPlan(payload, { remote = false, endpoint = PUBLIC_PLAN_ENDPOINT, timeoutMs = 12000 } = {}) {
  const body = {
    query: String(payload?.query ?? ""),
    nodes: Array.isArray(payload?.nodes) ? payload.nodes : [],
    relations: Array.isArray(payload?.relations) ? payload.relations : [],
  };
  if (!remote) return { ok: true, source: "local", ...planNeuroSymbolic(body) };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "ionity-fusion-cli/1.0" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Ionity-Neuro-Technology INT endpoint returned HTTP ${res.status}`);
    const data = await res.json();
    return { ...data, source: "remote" };
  } finally {
    clearTimeout(timer);
  }
}
