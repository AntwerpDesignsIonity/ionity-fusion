// Tests for Ionity-Neuro-Technology INT routes + ai.ionity Roadmap server memory + MCP endpoint.
// Uses the real Worker module with an in-memory KV mock (no network / no Cloudflare account needed).
import assert from "node:assert/strict";
import worker, { intHealth, normalizeRoadmapItem, mergeRoadmapItems } from "../cloudflare/worker/worker.mjs";

function mockKv() {
  const map = new Map();
  return {
    map,
    async get(key, opts) {
      const raw = map.get(key);
      if (raw === undefined) return null;
      return opts && opts.type === "json" ? JSON.parse(raw) : raw;
    },
    async put(key, value) { map.set(key, String(value)); },
  };
}
const env = { ROADMAP_KV: mockKv() };
const call = (pathname, init = {}) => worker.fetch(new Request(`https://ai.ionity.co.za${pathname}`, init), env);
const post = (pathname, body) => call(pathname, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

// --- INT health + plan (canonical and legacy aliases) ---
const health = await (await call("/api/neuro-technology/health")).json();
assert.equal(health.ok, true);
assert.equal(health.engine, "Ionity-Neuro-Technology INT/1");
assert.equal(health.brand, "Ionity-Neuro-Technology INT");
assert.equal(health.layer, "AEDi Framework");
assert.ok(health.modules.some((m) => m.id === "gat-lite-graph-attention"));
assert.ok(health.modules.some((m) => m.id === "roadmap-memory"));
for (const alias of ["/api/int/health", "/api/neumathway/health"]) {
  const h = await (await call(alias)).json();
  assert.equal(h.engine, "Ionity-Neuro-Technology INT/1", `${alias} must alias INT`);
}
const planBody = { query: "Inspect this PE binary for malware and zip the findings", nodes: [{ id: "a", label: "binary forensic malware" }, { id: "b", label: "zip archive report" }], relations: [{ from: "a", to: "b" }] };
const plan = await (await post("/api/neuro-technology/plan", planBody)).json();
assert.equal(plan.engine, "Ionity-Neuro-Technology INT/1");
assert.equal(plan.legacy_engine, "Neumathway/1");
assert.ok(plan.symbols.some((s) => s.id === "forensics") && plan.symbols.some((s) => s.id === "download_archive"));
assert.ok(plan.route.includes("scope_analyze") && plan.route.includes("create_archive"));
assert.ok(plan.graph_attention.length === 2);
const legacyPlan = await (await post("/api/neumathway/plan", { query: "build a RAG over my folder" })).json();
assert.equal(legacyPlan.engine, "Ionity-Neuro-Technology INT/1");
assert.ok(legacyPlan.route.includes("retrieve_vectors"));
const getPlan = await call("/api/neuro-technology/plan");
assert.equal(getPlan.status, 405);

// --- Roadmap HTTP API + KV persistence ---
const key = "ws_test-roadmap-0001";
const initial = await (await post("/api/roadmap/push", {
  key,
  name: "Ionity Fusion",
  source: "test",
  items: [
    { title: "Rebrand Neumathway to Ionity-Neuro-Technology INT", status: "done", phase: "now", tags: ["brand"] },
    { title: "Auto-add Ionity tooling connectors", status: "in_progress", phase: "now" },
  ],
})).json();
assert.equal(initial.ok, true);
assert.equal(initial.item_count, 2);
assert.equal(initial.roadmap.schema, "ionity.roadmap.remote/1");
assert.ok(initial.recall_url.includes("/api/roadmap/recall?key="));
assert.ok(env.ROADMAP_KV.map.has(`roadmap:v1:${key}`), "push must persist to KV");

const recalled = await (await call(`/api/roadmap/recall?key=${key}`)).json();
assert.equal(recalled.ok, true);
assert.equal(recalled.roadmap.items.length, 2);
assert.equal(recalled.roadmap.name, "Ionity Fusion");

// Merge (same title => stable id => no duplicate), then append one item.
const merged = await (await post("/api/roadmap/push", { key, items: [{ title: "Auto-add Ionity tooling connectors", status: "done", phase: "done" }, { title: "Ship top-level roadmap.ionity", phase: "next" }] })).json();
assert.equal(merged.item_count, 3, "same-title push must merge by stable id");
const appended = await (await post("/api/roadmap/append", { key, title: "Connect Scope OAuth", phase: "next", notes: "Needs Firebase ID token or API key" })).json();
assert.equal(appended.ok, true);
assert.equal(appended.item_count, 4);
assert.ok(appended.roadmap.items.some((i) => i.title === "Connect Scope OAuth" && i.notes.includes("Firebase")));

const badKey = await call("/api/roadmap/recall?key=short");
assert.equal(badKey.status, 400);
const missing = await call("/api/roadmap/recall?key=ws_missing-key-9999");
assert.equal(missing.status, 404);
const unknown = await call("/api/nope");
assert.equal(unknown.status, 404);
const options = await call("/api/roadmap/push", { method: "OPTIONS" });
assert.equal(options.status, 204);
assert.equal(options.headers.get("access-control-allow-origin"), "*");

// --- MCP streamable HTTP endpoint (used by the auto-seeded Ionity Roadmap connector and any AI system) ---
const rpc = async (method, params, id = 1) => (await post("/api/roadmap/mcp", { jsonrpc: "2.0", id, method, params })).json();
const card = await (await call("/api/roadmap/mcp")).json();
assert.equal(card.name, "ionity-neuro-technology-int");
assert.ok(card.tools.some((t) => t.name === "int_plan") && card.tools.some((t) => t.name === "roadmap_recall") && card.tools.some((t) => t.name === "roadmap_push"));
const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1.0" } });
assert.equal(init.result.serverInfo.name, "ionity-neuro-technology-int");
assert.ok(init.result.capabilities.tools);
const list = await rpc("tools/list", {}, 2);
const toolNames = list.result.tools.map((t) => t.name);
for (const need of ["int_plan", "int_health", "roadmap_recall", "roadmap_push", "roadmap_append"]) assert.ok(toolNames.includes(need), `MCP tools/list missing ${need}`);

const mcpPlan = await rpc("tools/call", { name: "int_plan", arguments: { query: "remember the roadmap and zip the docs", nodes: [{ id: "n1", label: "roadmap memory" }] } }, 3);
assert.equal(mcpPlan.result.isError, false);
assert.equal(mcpPlan.result.structuredContent.engine, "Ionity-Neuro-Technology INT/1");
assert.ok(mcpPlan.result.structuredContent.route.includes("create_archive"));
assert.ok(mcpPlan.result.structuredContent.guardrails.some((g) => g.id === "popia_gdpr"));

const mcpHealth = await rpc("tools/call", { name: "int_health", arguments: {} }, 4);
assert.equal(mcpHealth.result.structuredContent.brand, "Ionity-Neuro-Technology INT");

const mcpRecall = await rpc("tools/call", { name: "roadmap_recall", arguments: { key } }, 5);
assert.equal(mcpRecall.result.isError, false);
assert.equal(mcpRecall.result.structuredContent.roadmap.items.length, 4);

const mcpAppend = await rpc("tools/call", { name: "roadmap_append", arguments: { key, title: "MCP pushed roadmap item", phase: "now", tags: ["mcp"] } }, 6);
assert.equal(mcpAppend.result.isError, false);
assert.equal(mcpAppend.result.structuredContent.item_count, 5);
const after = await (await call(`/api/roadmap/recall?key=${key}`)).json();
assert.ok(after.roadmap.items.some((i) => i.title === "MCP pushed roadmap item" && i.tags.includes("mcp")));

const mcpBad = await rpc("tools/call", { name: "roadmap_recall", arguments: { key: "ws_does-not-exist-1" } }, 7);
assert.equal(mcpBad.result.isError, true);
const mcpUnknownMethod = await rpc("nope/method", {}, 8);
assert.equal(mcpUnknownMethod.error.code, -32601);
const notification = await post("/api/roadmap/mcp", { jsonrpc: "2.0", method: "notifications/initialized" });
assert.equal(notification.status, 202);

// Alias path shares the same MCP server.
const aliasInit = await (await post("/api/neuro-technology/mcp", { jsonrpc: "2.0", id: 9, method: "initialize", params: {} })).json();
assert.equal(aliasInit.result.serverInfo.name, "ionity-neuro-technology-int");

// Token gate when ROADMAP_MCP_TOKEN is configured.
const tokenEnv = { ROADMAP_KV: env.ROADMAP_KV, ROADMAP_MCP_TOKEN: "secret-test-token" };
const denied = await worker.fetch(new Request("https://ai.ionity.co.za/api/roadmap/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }), tokenEnv);
assert.equal(denied.status, 401);
const allowed = await worker.fetch(new Request("https://ai.ionity.co.za/api/roadmap/mcp", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer secret-test-token" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) }), tokenEnv);
assert.equal(allowed.status, 200);

// Pure helpers.
assert.equal(normalizeRoadmapItem({ title: "" }), null);
assert.ok(mergeRoadmapItems([], [{ title: "A" }], false).length === 1);
assert.equal(intHealth().short_name, "INT");

console.log("IONITY-NEURO-TECHNOLOGY INT + ROADMAP MCP TESTS PASSED", JSON.stringify({ tools: toolNames, storedItems: after.roadmap.items.length, kvKeys: env.ROADMAP_KV.map.size }));
