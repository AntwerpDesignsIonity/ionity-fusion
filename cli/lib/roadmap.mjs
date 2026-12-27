// ai.ionity top-level roadmap helper for the Fusion CLI.
// roadmap.ionity lives at the workspace root (never nested in .Ionity Fusion/AEDi) and can be
// pushed to / recalled from the server-side ai.ionity memory (KV + MCP) at ai.ionity.co.za.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ROADMAP_FILE = "roadmap.ionity";
export const ROADMAP_SCHEMA = "ionity.roadmap/1";
export const FOLDER_BRAND = "ai.ionity";
export const DEFAULT_API_BASE = "https://ai.ionity.co.za";
const MAX_ITEMS = 500;
const STATUSES = new Set(["planned", "in_progress", "done", "blocked", "parked"]);
const PHASES = new Set(["now", "next", "later", "done"]);

const nowIso = () => new Date().toISOString();
export function stableItemId(title) {
  let h = 5381;
  for (const b of Buffer.from(String(title || "").trim().toLowerCase(), "utf8")) h = ((h * 33) ^ b) >>> 0;
  return `rm-${h.toString(16).padStart(8, "0")}`;
}
const newKey = () => `ws_${crypto.randomBytes(14).toString("hex")}`;
function normalizeStatus(v, fallback = "planned") {
  const s = String(v || "").trim().toLowerCase();
  if (["in_progress", "in-progress", "doing", "active"].includes(s)) return "in_progress";
  if (["done", "complete", "completed"].includes(s)) return "done";
  if (["blocked"].includes(s)) return "blocked";
  if (["parked", "later", "backlog"].includes(s)) return "parked";
  if (["planned", "todo", "open"].includes(s)) return "planned";
  return fallback;
}
function normalizePhase(v, status, fallback = "next") {
  const p = String(v || "").trim().toLowerCase();
  if (["now", "current", "today"].includes(p)) return "now";
  if (["next", "soon"].includes(p)) return "next";
  if (["later", "backlog"].includes(p)) return "later";
  if (["done", "shipped"].includes(p)) return "done";
  return status === "done" ? "done" : fallback;
}

export function roadmapPath(workspace) { return path.join(path.resolve(workspace || process.cwd()), ROADMAP_FILE); }

export function readRoadmap(workspace) {
  const file = roadmapPath(workspace);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function writeRoadmap(workspace, doc) {
  const file = roadmapPath(workspace);
  doc.schema = ROADMAP_SCHEMA;
  doc.brand = FOLDER_BRAND;
  doc.updated_at = nowIso();
  if (doc.items.length > MAX_ITEMS) doc.items = doc.items.slice(0, MAX_ITEMS);
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  return doc;
}

export function ensureRoadmap(workspace) {
  const ws = path.resolve(workspace || process.cwd());
  const existing = readRoadmap(ws);
  if (existing) return existing;
  const name = path.basename(ws) || "Workspace";
  const now = nowIso();
  const doc = {
    schema: ROADMAP_SCHEMA,
    brand: FOLDER_BRAND,
    workspace_key: newKey(),
    workspace: name,
    name: `${name} - ai.ionity Roadmap`,
    updated_at: now,
    server_synced_at: null,
    items: [
      { id: stableItemId("Maintain the top-level roadmap.ionity + ai.ionity folder memory"), title: "Maintain the top-level roadmap.ionity + ai.ionity folder memory", status: "in_progress", phase: "now", notes: "This file lives at the workspace root (never nested in .Ionity Fusion/AEDi). Edit it directly, ask AEDi, or push via the ai.ionity Roadmap MCP.", tags: ["ai.ionity", "roadmap", "folder-system"], source: "system", created_at: now, updated_at: now },
      { id: stableItemId("Push roadmap.ionity to the ai.ionity server for AI recall"), title: "Push roadmap.ionity to the ai.ionity server for AI recall", status: "planned", phase: "next", notes: "Run `fusion roadmap --push --workspace .` or call roadmap_push via https://ai.ionity.co.za/api/roadmap/mcp. Any AI system can then recall it with the workspace_key.", tags: ["ai.ionity", "mcp", "server-memory"], source: "system", created_at: now, updated_at: now },
    ],
  };
  return writeRoadmap(ws, doc);
}

export function addRoadmapItem(workspace, title, { status, phase, notes = "", tags = [] } = {}) {
  const t = String(title || "").trim();
  if (!t) throw new Error("A roadmap item title is required.");
  const ws = path.resolve(workspace || process.cwd());
  const doc = ensureRoadmap(ws);
  const st = normalizeStatus(status, "planned");
  const ph = normalizePhase(phase, st, "next");
  const id = stableItemId(t);
  const now = nowIso();
  const existing = doc.items.find((i) => i.id === id);
  if (existing) {
    existing.title = t; existing.status = st; existing.phase = ph;
    if (notes) existing.notes = String(notes).trim();
    if (Array.isArray(tags) && tags.length) existing.tags = tags.map(String);
    existing.updated_at = now;
  } else {
    doc.items.push({ id, title: t, status: st, phase: ph, notes: String(notes || "").trim(), tags: Array.isArray(tags) ? tags.map(String) : [], source: "cli", created_at: now, updated_at: now });
  }
  return writeRoadmap(ws, doc);
}

export function mergeRoadmapItems(local, remote, replace = false) {
  const map = new Map((replace ? [] : local || []).map((i) => [i.id, i]));
  for (const raw of remote || []) {
    const title = String(raw?.title ?? "").trim();
    if (!title) continue;
    const id = String(raw.id || stableItemId(title));
    const prev = map.get(id);
    if (prev && String(prev.updated_at || "") > String(raw.updated_at || "")) continue;
    const status = normalizeStatus(raw.status, prev?.status || "planned");
    const item = {
      id, title, status, phase: normalizePhase(raw.phase, status, prev?.phase || "next"),
      notes: String(raw.notes ?? prev?.notes ?? ""), tags: Array.isArray(raw.tags) ? raw.tags.map(String) : (prev?.tags || []),
      source: String(raw.source || prev?.source || "remote"), created_at: prev?.created_at || raw.created_at || nowIso(), updated_at: raw.updated_at || nowIso(),
    };
    map.set(id, item);
  }
  return Array.from(map.values()).slice(0, MAX_ITEMS);
}

function baseUrl(apiBase) { return String(apiBase || process.env.IONITY_ROADMAP_API || DEFAULT_API_BASE).replace(/\/+$/, ""); }

export async function pushRoadmap(workspace, { apiBase, key } = {}) {
  const ws = path.resolve(workspace || process.cwd());
  let doc = ensureRoadmap(ws);
  if (!/^[A-Za-z0-9_-]{8,96}$/.test(doc.workspace_key || "")) { doc.workspace_key = newKey(); doc = writeRoadmap(ws, doc); }
  const base = baseUrl(apiBase);
  const res = await fetch(`${base}/api/roadmap/push`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "ionity-fusion-cli/1.0" },
    body: JSON.stringify({ key: key || doc.workspace_key, name: doc.name, workspace: doc.workspace, source: "ionity-fusion-cli", updated_at: doc.updated_at, items: doc.items }),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`ai.ionity Roadmap server returned invalid JSON (HTTP ${res.status}).`); }
  if (!res.ok || data.ok === false) throw new Error(`ai.ionity Roadmap push failed (HTTP ${res.status}): ${data.error || text.slice(0, 240)}`);
  doc.server_synced_at = data.roadmap?.server_updated_at || nowIso();
  writeRoadmap(ws, doc);
  return { ok: true, item_count: data.item_count ?? doc.items.length, workspace_key: doc.workspace_key, recall_url: data.recall_url || `${base}/api/roadmap/recall?key=${doc.workspace_key}`, mcp_url: data.mcp_url || `${base}/api/roadmap/mcp`, server_updated_at: doc.server_synced_at, local_path: roadmapPath(ws) };
}

export async function recallRoadmap(workspace, { apiBase, key } = {}) {
  const ws = path.resolve(workspace || process.cwd());
  const url = `${baseUrl(apiBase)}/api/roadmap/recall?key=${encodeURIComponent(key)}`;
  const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "ionity-fusion-cli/1.0" } });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`ai.ionity Roadmap server returned invalid JSON (HTTP ${res.status}).`); }
  if (!res.ok || data.ok === false) throw new Error(res.status === 404 ? "No server-side roadmap stored for this key yet. Push it first with fusion roadmap push." : `ai.ionity Roadmap recall failed (HTTP ${res.status}): ${data.error || text.slice(0, 240)}`);
  let doc = readRoadmap(ws);
  if (!doc) doc = ensureRoadmap(ws);
  // If recalling by a different key, keep the local file's own capability key but still merge items.
  doc.items = mergeRoadmapItems(doc.items, data.roadmap?.items || []);
  doc.server_synced_at = data.roadmap?.server_updated_at || nowIso();
  writeRoadmap(ws, doc);
  return { ok: true, item_count: doc.items.length, remote_items: (data.roadmap?.items || []).length, workspace_key: doc.workspace_key, local_path: roadmapPath(ws), doc };
}
