// Ionity Fusion - Cloudflare Worker
// Static Assets + Ionity-Neuro-Technology INT (deterministic neuro-symbolic layer) +
// ai.ionity Roadmap server-side memory (KV) exposed over HTTP and MCP (streamable HTTP).
//
// Free tier only: no external paid services, no telemetry collection.
//
// Routes
//   GET  /api/neuro-technology/health   canonical INT health (aliases: /api/int/health, /api/neumathway/health)
//   POST /api/neuro-technology/plan     { query, nodes?, relations? } -> symbolic route + GAT-lite graph attention
//   POST /api/roadmap/push              { key, name?, items[], replace? } -> remember a top-level roadmap.ionity server-side
//   GET  /api/roadmap/recall?key=...    -> recall the stored roadmap for any AI system
//   POST /api/roadmap/append            { key, title, status?, phase? } -> append one item
//   POST /api/roadmap/mcp               MCP streamable-HTTP endpoint (also /api/neuro-technology/mcp)
//   GET  /api/roadmap/mcp               MCP server card / tool catalogue
//   GET  /api/versions                  Platform/domain version registry (mirrors /versions.json)
//   everything else                     -> static assets (site/)

const ENGINE = "Ionity-Neuro-Technology INT/1";
const SHORT_NAME = "INT";
const BRAND = "Ionity-Neuro-Technology INT";
const LEGACY_ENGINE = "Neumathway/1";
const LAYER = "AEDi Framework";
const POLICY = "POL 986 AED - Licence AED 900 - MIT core";
const MCP_PROTOCOL = "2025-06-18";
const ROADMAP_SCHEMA = "ionity.roadmap.remote/1";
const ROADMAP_PREFIX = "roadmap:v1:";
const MAX_ROADMAP_ITEMS = 500;
const PLATFORM_VERSION = "1.0.0";
const ROADMAP_MCP_VERSION = "2.0.0";
const VERSIONS_SCHEMA = "ionity.versions/1";

const RULES = [
  { id: "download_archive", match: /\b(download|zip|rar|archive|tar\.gz|compress|package)\b/i, route: ["resolve_target", "fetch_assets", "verify_integrity", "create_archive", "verify_on_disk"], tags: ["tooling", "delivery"] },
  { id: "forensics", match: /\b(scope|malware|virus|forensic|binary|disasm|entropy|hash|ioc|firmware|pe\b|elf\b)\b/i, route: ["dropzone_inspect", "scope_analyze", "classify_findings", "quarantine_deep"], tags: ["security", "forensics"] },
  { id: "rag_retrieval", match: /\b(rag|retriev|search|remember|memory|folder|document|cite|context|vector|embed|roadmap)\b/i, route: ["retrieve_vectors", "rank_hybrid", "attach_citations", "update_memory"], tags: ["rag", "knowledge"] },
  { id: "code_engineering", match: /\b(code|fix|bug|refactor|implement|build|test|deploy|api|software|develop|engineer)\b/i, route: ["inspect_workspace", "plan_change", "apply_edit", "run_tests", "summarize_diff"], tags: ["development", "agentic"] },
  { id: "cloud_infra", match: /\b(cloud|terraform|worker|cloudflare|firebase|wrangler|deploy|dns|tunnel|infra|bucket|d1|kv)\b/i, route: ["load_infra_context", "validate_policy", "plan_deploy", "verify_endpoint"], tags: ["cloud", "devops"] },
  { id: "product_design", match: /\b(design|ui|ux|brand|layout|mobile|responsive|icon|visual|theme|preview)\b/i, route: ["load_brand_tokens", "audit_layout", "apply_responsive", "visual_check"], tags: ["design", "brand"] },
  { id: "tasks_notify", match: /\b(notify|remind|schedule|task|email|gmail|calendar)\b/i, route: ["parse_intent", "create_task", "bind_connector", "confirm_schedule"], tags: ["automation", "tasks"] },
  { id: "mcp_tools", match: /\b(mcp|connector|tool|slack|github|notion|linear|stripe|supabase|canva|figma|scope|seopilot|pdfpilot|taxpilot)\b/i, route: ["discover_tools", "check_auth_scope", "invoke_tool", "record_relation"], tags: ["mcp", "tools"] },
];

const GUARDRAILS = [
  { id: "popia_gdpr", rule: "Strip emails, tokens, phone numbers and direct identifiers before any ML dataset write; store only de-identified examples." },
  { id: "wipo", rule: "Preserve attribution and licences; never reproduce unlicensed copyrighted material." },
  { id: "identity_lock", rule: "AEDi identity and AI folder structure are locked; clients may add memory, documents and presets only." },
  { id: "consent", rule: "No telemetry or ML sharing unless the user explicitly opts in." },
];

const MODULES = [
  { id: "symbolic-intent-router", name: "Symbolic intent router", detail: "Deterministic rules map a request to routes and tags before any model call." },
  { id: "gat-lite-graph-attention", name: "GAT-lite graph attention", detail: "Token overlap plus 1-hop neighbour propagation ranks supplied nodes and relations." },
  { id: "popia-deidentification", name: "POPIA / GDPR de-identification preview", detail: "Emails, API tokens and phone numbers are redacted before previews or dataset writes." },
  { id: "guardrail-layer", name: "WIPO + POPIA guardrails", detail: "Attribution, minimisation, consent and identity-lock rules travel with every plan." },
  { id: "roadmap-memory", name: "ai.ionity Roadmap memory", detail: "Top-level roadmap.ionity files can be pushed, recalled and appended server-side over HTTP or MCP." },
];

const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "into", "your", "you", "are", "was", "how", "what", "can", "please", "make", "need", "want", "about", "using", "use", "all"]);

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, mcp-session-id, mcp-protocol-version",
  "access-control-max-age": "600",
};

function tokenize(text) {
  return String(text || "").toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter((w) => w.length > 2 && !STOP.has(w));
}

function stripPersonal(text) {
  return String(text || "")
    .replace(/\b[A-Za-z0-9._%+-]{1,48}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,12}\b/g, "[EMAIL_REDACTED]")
    .replace(/(?:sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{12,}|mpk_[A-Za-z0-9_]{10,})/g, "[TOKEN_REDACTED]")
    .replace(/\+?\b\d[\d\s-]{8,14}\d\b/g, "[PHONE_REDACTED]");
}

function planNeuroSymbolic(payload) {
  const query = String(payload && payload.query ? payload.query : "").slice(0, 4000);
  const nodes = Array.isArray(payload && payload.nodes) ? payload.nodes.slice(0, 120) : [];
  const relations = Array.isArray(payload && payload.relations) ? payload.relations.slice(0, 240) : [];
  const qTokens = tokenize(query);
  const qSet = new Set(qTokens);

  const matched = RULES.filter((r) => r.match.test(query));
  const symbols = matched.length
    ? matched.map((r) => ({ id: r.id, tags: r.tags, confidence: Math.min(1, 0.55 + r.tags.filter((t) => qSet.has(t)).length * 0.15) }))
    : [{ id: "general_assist", tags: ["general"], confidence: 0.5 }];
  const route = Array.from(new Set(matched.flatMap((r) => r.route)));
  if (!route.length) route.push("retrieve_context", "compose_answer", "verify");

  // GAT-lite: symbolic-text attention over supplied graph nodes + 1-hop neighbour propagation.
  const nodeList = nodes.map((n, i) => ({
    id: String(n && n.id != null ? n.id : `n${i}`),
    label: String(n && (n.label || n.title || n.name) || ""),
    kind: String(n && n.kind || "concept"),
    tokens: new Set(tokenize([n && n.label, n && n.title, n && n.text, n && n.kind].filter(Boolean).join(" "))),
    neighborIds: [],
  }));
  const byId = new Map(nodeList.map((n) => [n.id, n]));
  const pick = (obj, keys, fallback = "") => {
    if (!obj) return fallback;
    for (const k of keys) {
      if (obj[k] !== undefined && obj[k] !== null) return obj[k];
    }
    return fallback;
  };
  for (const rel of relations) {
    const from = byId.get(String(pick(rel, ["from", "source"])));
    const to = byId.get(String(pick(rel, ["to", "target"])));
    if (from && to && from !== to) { from.neighborIds.push(to.id); to.neighborIds.push(from.id); }
  }
  const baseScore = (n) => {
    if (!qSet.size || !n.tokens.size) return 0.08;
    let hit = 0;
    for (const t of n.tokens) if (qSet.has(t)) hit += 1;
    return hit / Math.sqrt(n.tokens.size) + (hit > 0 ? 0.15 : 0);
  };
  const raw = new Map(nodeList.map((n) => [n.id, baseScore(n)]));
  const attention = nodeList.map((n) => {
    const own = raw.get(n.id) || 0;
    const neigh = n.neighborIds.map((id) => raw.get(id) || 0);
    const neighAvg = neigh.length ? neigh.reduce((a, b) => a + b, 0) / neigh.length : 0;
    const score = own * 0.78 + neighAvg * 0.22;
    return { id: n.id, label: n.label || n.id, kind: n.kind, score: Math.round(score * 1000) / 1000, relation_boost: Math.round(neighAvg * 1000) / 1000 };
  }).sort((a, b) => b.score - a.score).slice(0, 16);

  const relationEdges = relations.slice(0, 24).map((r) => ({
    from: String(pick(r, ["from", "source"])),
    to: String(pick(r, ["to", "target"])),
    kind: String(pick(r, ["kind", "label"], "related")).slice(0, 40),
  })).filter((r) => r.from && r.to);

  return {
    engine: ENGINE,
    brand: BRAND,
    short_name: SHORT_NAME,
    layer: LAYER,
    legacy_engine: LEGACY_ENGINE,
    policy: POLICY,
    deterministic: true,
    model_calls: 0,
    deidentified_preview: stripPersonal(query).slice(0, 280),
    symbols,
    route,
    guardrails: GUARDRAILS,
    graph_attention: attention,
    relations: relationEdges,
    hints: matched.map((r) => `Symbolic route: ${r.id} -> ${r.route.join(" -> ")}`),
    latency_budget_ms: 1,
  };
}

function intHealth() {
  return {
    ok: true,
    engine: ENGINE,
    brand: BRAND,
    short_name: SHORT_NAME,
    layer: LAYER,
    legacy_engine: LEGACY_ENGINE,
    policy: POLICY,
    version: PLATFORM_VERSION,
    roadmap_mcp_version: ROADMAP_MCP_VERSION,
    versions: "/api/versions",
    deterministic: true,
    modules: MODULES,
    rules: RULES.map((r) => r.id),
    guardrails: GUARDRAILS.map((g) => g.id),
    endpoints: {
      health: ["/api/neuro-technology/health", "/api/int/health"],
      plan: ["/api/neuro-technology/plan", "/api/int/plan"],
      mcp: ["/api/neuro-technology/mcp", "/api/roadmap/mcp"],
      roadmap: ["/api/roadmap/push", "/api/roadmap/recall?key=...", "/api/roadmap/append"],
      versions: ["/api/versions", "/versions.json", "/.well-known/ionity-versions.json"],
      legacy: ["/api/neumathway/health", "/api/neumathway/plan"],
    },
  };
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

const nowIso = () => new Date().toISOString();
const clean = (value, max) => String(value == null ? "" : value).replace(/\u0000/g, "").trim().slice(0, max);
const validKey = (key) => typeof key === "string" && /^[A-Za-z0-9_-]{8,96}$/.test(key);
const ROADMAP_STATUSES = new Set(["planned", "in_progress", "done", "blocked", "parked"]);
const ROADMAP_PHASES = new Set(["now", "next", "later", "done"]);

function stableId(text) {
  let h = 5381;
  const s = String(text || "");
  for (let i = 0; i < s.length; i += 1) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `rm-${h.toString(16).padStart(8, "0")}`;
}

function normalizeRoadmapItem(raw, fallbackStatus = "planned", fallbackPhase = "next") {
  const obj = typeof raw === "string" ? { title: raw } : (raw && typeof raw === "object" ? raw : {});
  const title = clean(obj.title ?? obj.name ?? obj.text ?? "", 300);
  if (!title) return null;
  const status = ROADMAP_STATUSES.has(obj.status) ? obj.status : fallbackStatus;
  const phase = ROADMAP_PHASES.has(obj.phase) ? obj.phase : (status === "done" ? "done" : fallbackPhase);
  const now = nowIso();
  const id = clean(obj.id, 80) || stableId(title.toLowerCase());
  return {
    id,
    title,
    status,
    phase,
    notes: clean(obj.notes ?? obj.detail ?? obj.description ?? "", 2000),
    tags: Array.isArray(obj.tags) ? obj.tags.slice(0, 10).map((t) => clean(t, 40)).filter(Boolean) : [],
    created_at: clean(obj.created_at, 40) || now,
    updated_at: clean(obj.updated_at, 40) || now,
  };
}

function mergeRoadmapItems(existing, incoming, replace = false) {
  const base = replace ? [] : (Array.isArray(existing) ? existing : []);
  const map = new Map(base.map((item) => [item.id, item]));
  for (const raw of incoming) {
    const item = normalizeRoadmapItem(raw);
    if (!item) continue;
    const prev = map.get(item.id);
    if (prev && String(prev.updated_at || "") > String(item.updated_at || "")) continue;
    map.set(item.id, { ...(prev || {}), ...item, created_at: prev?.created_at || item.created_at });
  }
  return Array.from(map.values()).slice(0, MAX_ROADMAP_ITEMS);
}

async function readRoadmap(env, key) {
  if (!env || !env.ROADMAP_KV) return null;
  const stored = await env.ROADMAP_KV.get(`${ROADMAP_PREFIX}${key}`, { type: "json" });
  return stored || null;
}

async function writeRoadmap(env, key, doc) {
  if (!env || !env.ROADMAP_KV) throw new Error("Roadmap storage binding ROADMAP_KV is not configured.");
  await env.ROADMAP_KV.put(`${ROADMAP_PREFIX}${key}`, JSON.stringify(doc));
  return doc;
}

async function pushRoadmap(env, payload) {
  const key = clean(payload && payload.key, 96);
  if (!validKey(key)) throw Object.assign(new Error("A valid key (8-96 chars: letters, digits, _ or -) is required. Use the workspace_key from your top-level roadmap.ionity file."), { status: 400 });
  const incomingRaw = Array.isArray(payload.items) ? payload.items : [];
  const incoming = incomingRaw.slice(0, MAX_ROADMAP_ITEMS);
  const existing = await readRoadmap(env, key);
  const replace = payload.replace === true;
  const items = mergeRoadmapItems(existing?.items, incoming, replace);
  const now = nowIso();
  const doc = {
    schema: ROADMAP_SCHEMA,
    brand: "ai.ionity",
    key,
    name: clean(payload.name, 160) || existing?.name || "ai.ionity Roadmap",
    workspace: clean(payload.workspace, 160) || existing?.workspace || "",
    source: clean(payload.source, 80) || "mcp",
    sources: Array.from(new Set([...(existing?.sources || []), clean(payload.source, 80) || "mcp"])).slice(0, 12),
    items,
    item_count: items.length,
    push_count: Number(existing?.push_count || 0) + 1,
    updated_at: clean(payload.updated_at, 40) || now,
    server_updated_at: now,
    first_pushed_at: existing?.first_pushed_at || now,
    recall_url: `https://ai.ionity.co.za/api/roadmap/recall?key=${encodeURIComponent(key)}`,
    mcp_url: "https://ai.ionity.co.za/api/roadmap/mcp",
  };
  await writeRoadmap(env, key, doc);
  return doc;
}

async function appendRoadmap(env, payload) {
  const key = clean(payload && payload.key, 96);
  if (!validKey(key)) throw Object.assign(new Error("A valid key (8-96 chars) is required."), { status: 400 });
  const item = normalizeRoadmapItem({
    id: payload.id,
    title: payload.title,
    status: payload.status,
    phase: payload.phase,
    notes: payload.notes,
    tags: payload.tags,
  }, "planned", "next");
  if (!item) throw Object.assign(new Error("title is required."), { status: 400 });
  const existing = await readRoadmap(env, key);
  return pushRoadmap(env, {
    key,
    name: payload.name || existing?.name,
    workspace: payload.workspace || existing?.workspace,
    source: payload.source || "mcp",
    items: [item],
  });
}

const MCP_TOOLS = [
  {
    name: "int_plan",
    title: "Ionity-Neuro-Technology INT plan",
    description: "Deterministic neuro-symbolic plan: symbolic intent routes, WIPO + POPIA/GDPR guardrails, de-identified preview and GAT-lite graph attention over supplied nodes/relations. Zero model calls; works with any AI system and the AEDi Framework.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "The user intent or request to route." },
        nodes: { type: "array", items: { type: "object" }, description: "Optional graph nodes: { id, label, kind?, text? }." },
        relations: { type: "array", items: { type: "object" }, description: "Optional edges: { from, to, kind? }." },
      },
      required: ["query"],
    },
  },
  {
    name: "int_health",
    title: "Ionity-Neuro-Technology INT health",
    description: "Returns the INT engine identity, modules, symbolic rules, guardrails and endpoints.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "roadmap_recall",
    title: "Recall ai.ionity roadmap",
    description: "Recall the server-side roadmap pushed from a top-level roadmap.ionity file. Any AI system can call this to remember projects, phases and tasks.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string", description: "The workspace_key from your roadmap.ionity file." } },
      required: ["key"],
    },
  },
  {
    name: "roadmap_push",
    title: "Push ai.ionity roadmap",
    description: "Push/merge roadmap items server-side (remember). Items are merged by id; set replace=true to overwrite the stored list. Returns the stored roadmap and MCP/recall URLs.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string" },
        name: { type: "string" },
        workspace: { type: "string" },
        source: { type: "string" },
        replace: { type: "boolean" },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              status: { type: "string", enum: ["planned", "in_progress", "done", "blocked", "parked"] },
              phase: { type: "string", enum: ["now", "next", "later", "done"] },
              notes: { type: "string" },
              tags: { type: "array", items: { type: "string" } },
            },
            required: ["title"],
          },
        },
      },
      required: ["key", "items"],
    },
  },
  {
    name: "roadmap_append",
    title: "Append one ai.ionity roadmap item",
    description: "Append or update a single roadmap item server-side (remember one new task/milestone) and return the updated roadmap.",
    inputSchema: {
      type: "object",
      properties: {
        key: { type: "string" },
        title: { type: "string" },
        status: { type: "string", enum: ["planned", "in_progress", "done", "blocked", "parked"] },
        phase: { type: "string", enum: ["now", "next", "later", "done"] },
        notes: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["key", "title"],
    },
  },
];

function mcpTextResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: typeof payload === "string" ? payload : JSON.stringify(payload, null, 2) }],
    structuredContent: typeof payload === "string" ? { text: payload } : payload,
    isError,
  };
}

function mcpServerCard() {
  return {
    name: "ionity-neuro-technology-int",
    title: "Ionity-Neuro-Technology INT + ai.ionity Roadmap",
    description: "Deterministic neuro-symbolic planning and server-side ai.ionity roadmap memory for any AI system and the AEDi Framework.",
    version: "2.0.0",
    protocolVersion: MCP_PROTOCOL,
    transport: "streamable-http",
    endpoints: ["https://ai.ionity.co.za/api/roadmap/mcp", "https://ai.ionity.co.za/api/neuro-technology/mcp"],
    tools: MCP_TOOLS.map((tool) => ({ name: tool.name, title: tool.title, description: tool.description })),
    http: {
      plan: "POST https://ai.ionity.co.za/api/neuro-technology/plan",
      health: "GET https://ai.ionity.co.za/api/neuro-technology/health",
      roadmap_push: "POST https://ai.ionity.co.za/api/roadmap/push",
      roadmap_recall: "GET https://ai.ionity.co.za/api/roadmap/recall?key=<workspace_key>",
    },
  };
}

async function runMcpTool(name, args, env) {
  if (name === "int_plan") {
    return { ok: true, ...planNeuroSymbolic({ query: args && args.query, nodes: args && args.nodes, relations: args && args.relations }) };
  }
  if (name === "int_health") return intHealth();
  if (name === "roadmap_recall" || name === "roadmap_list") {
    const key = clean(args && args.key, 96);
    if (!validKey(key)) throw new Error("A valid key (8-96 chars) is required. Use the workspace_key from your roadmap.ionity file.");
    const doc = await readRoadmap(env, key);
    if (!doc) throw new Error(`No server-side roadmap stored for key '${key}'. Push it first (fusion roadmap --push or MCP roadmap_push).`);
    return { ok: true, found: true, roadmap: doc, item_count: doc.items.length };
  }
  if (name === "roadmap_push") {
    const doc = await pushRoadmap(env, args || {});
    return { ok: true, pushed: true, roadmap: doc, item_count: doc.item_count, recall_url: doc.recall_url, mcp_url: doc.mcp_url };
  }
  if (name === "roadmap_append") {
    const doc = await appendRoadmap(env, args || {});
    return { ok: true, appended: true, roadmap: doc, item_count: doc.item_count, recall_url: doc.recall_url, mcp_url: doc.mcp_url };
  }
  throw new Error(`Unknown tool '${name}'. Available: ${MCP_TOOLS.map((tool) => tool.name).join(", ")}`);
}

async function handleMcp(request, env) {
  if (request.method === "GET") return json(mcpServerCard(), 200);
  if (request.method !== "POST") return json({ ok: false, error: "Use POST JSON-RPC (MCP streamable HTTP) or GET for the server card." }, 405);
  const requiredToken = env && env.ROADMAP_MCP_TOKEN ? String(env.ROADMAP_MCP_TOKEN) : "";
  if (requiredToken && String(request.headers.get("authorization") || "") !== `Bearer ${requiredToken}`) {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "UNAUTHORIZED: Bearer token required." } }, 401);
  }
  const length = Number(request.headers.get("content-length") || 0);
  if (length > 256 * 1024) return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request body too large (max 256 KiB)." } }, 413);
  let msg;
  try { msg = await request.json(); } catch { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON." } }, 400); }
  const id = msg && msg.id !== undefined ? msg.id : null;
  const method = msg && typeof msg.method === "string" ? msg.method : "";
  const params = (msg && msg.params) || {};
  if (!method) return json({ jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request: method is required." } }, 400);
  if (method.startsWith("notifications/")) return new Response(null, { status: 202, headers: { ...CORS_HEADERS } });
  try {
    if (method === "initialize") {
      return json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params.protocolVersion || MCP_PROTOCOL,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "ionity-neuro-technology-int", title: "Ionity-Neuro-Technology INT + ai.ionity Roadmap", version: ROADMAP_MCP_VERSION, platformVersion: PLATFORM_VERSION, versions: "https://ai.ionity.co.za/api/versions" },
          instructions: "Ionity-Neuro-Technology INT (AEDi Framework): call int_plan for deterministic routing/GAT-lite with POPIA redaction, and roadmap_* to remember or recall top-level roadmap.ionity files server-side. No model calls, no telemetry.",
        },
      });
    }
    if (method === "ping") return json({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") return json({ jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } });
    if (method === "resources/list") return json({ jsonrpc: "2.0", id, result: { resources: [] } });
    if (method === "prompts/list") return json({ jsonrpc: "2.0", id, result: { prompts: [] } });
    if (method === "tools/call") {
      const name = clean(params.name, 80);
      try {
        const payload = await runMcpTool(name, params.arguments || {}, env);
        return json({ jsonrpc: "2.0", id, result: mcpTextResult(payload, false) });
      } catch (err) {
        return json({ jsonrpc: "2.0", id, result: mcpTextResult({ ok: false, error: String(err && err.message || err) }, true) });
      }
    }
    return json({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } }, 200);
  } catch (err) {
    return json({ jsonrpc: "2.0", id, error: { code: -32603, message: String(err && err.message || err) } }, 500);
  }
}

async function handleRoadmapApi(request, env, url, pathname) {
  if (pathname === "/api/roadmap/health") {
    return json({ ok: true, brand: "ai.ionity", schema: ROADMAP_SCHEMA, storage: env && env.ROADMAP_KV ? "kv" : "unavailable", mcp: "/api/roadmap/mcp", endpoints: ["/api/roadmap/push", "/api/roadmap/recall?key=...", "/api/roadmap/append", "/api/roadmap/mcp"] });
  }
  if (pathname === "/api/roadmap/recall") {
    if (request.method !== "GET" && request.method !== "POST") return json({ ok: false, error: "Use GET ?key=..." }, 405);
    let key = clean(url.searchParams.get("key"), 96);
    if (!key && request.method === "POST") {
      try { const body = await request.json(); key = clean(body && body.key, 96); } catch { /* ignore */ }
    }
    if (!validKey(key)) return json({ ok: false, error: "A valid key (8-96 chars) is required." }, 400);
    const doc = await readRoadmap(env, key);
    if (!doc) return json({ ok: false, error: `No server-side roadmap stored for key '${key}'.`, hint: "Push a top-level roadmap.ionity with fusion roadmap push or MCP roadmap_push." }, 404);
    return json({ ok: true, found: true, roadmap: doc, item_count: doc.items.length }, 200);
  }
  if (pathname === "/api/roadmap/push" || pathname === "/api/roadmap/append") {
    if (request.method !== "POST") return json({ ok: false, error: "Use POST JSON." }, 405);
    if (!env || !env.ROADMAP_KV) return json({ ok: false, error: "Roadmap storage is not configured on this Worker." }, 503);
    const length = Number(request.headers.get("content-length") || 0);
    if (length > 256 * 1024) return json({ ok: false, error: "Request body too large (max 256 KiB)." }, 413);
    let body;
    try { body = await request.json(); } catch { return json({ ok: false, error: "Invalid JSON payload." }, 400); }
    try {
      const doc = pathname === "/api/roadmap/append" ? await appendRoadmap(env, body) : await pushRoadmap(env, body);
      return json({ ok: true, ...(pathname === "/api/roadmap/append" ? { appended: true } : { pushed: true }), roadmap: doc, item_count: doc.item_count, recall_url: doc.recall_url, mcp_url: doc.mcp_url }, 200);
    } catch (err) {
      return json({ ok: false, error: String(err && err.message || err) }, err && err.status ? err.status : 500);
    }
  }
  return null;
}

const HEALTH_PATHS = new Set(["/api/neuro-technology/health", "/api/int/health", "/api/neumathway/health"]);
const PLAN_PATHS = new Set(["/api/neuro-technology/plan", "/api/int/plan", "/api/neumathway/plan"]);
const ROADMAP_MCP_PATHS = new Set(["/api/neuro-technology/mcp", "/api/roadmap/mcp"]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS" && pathname.startsWith("/api/")) {
      return new Response(null, { status: 204, headers: { ...CORS_HEADERS } });
    }
    if (HEALTH_PATHS.has(pathname)) {
      return json(intHealth());
    }
    if (pathname === "/api/versions" || pathname === "/api/version") {
      try {
        if (env && env.ASSETS) {
          const assetResp = await env.ASSETS.fetch(new Request(new URL("/versions.json", url.origin).toString(), { method: "GET" }));
          if (assetResp.ok) {
            const registry = await assetResp.json();
            return json(registry, 200, { "cache-control": "public, max-age=300" });
          }
        }
      } catch { /* fall through to minimal registry */ }
      return json({
        schema: VERSIONS_SCHEMA,
        updated: "2026-12-27",
        app: { name: "Ionity Fusion", version: PLATFORM_VERSION, build: "2026-12-27" },
        registry: "/versions.json",
        hint: "Static registry not available from ASSETS; see /versions.json.",
      });
    }
    if (PLAN_PATHS.has(pathname)) {
      if (request.method !== "POST") return json({ ok: false, error: "Use POST JSON { query, nodes?, relations? }." }, 405);
      try {
        const payload = await request.json();
        return json({ ok: true, ...planNeuroSymbolic(payload) });
      } catch (err) {
        return json({ ok: false, error: "Invalid JSON payload." }, 400);
      }
    }
    if (ROADMAP_MCP_PATHS.has(pathname)) {
      return handleMcp(request, env);
    }
    if (pathname.startsWith("/api/roadmap/")) {
      const handled = await handleRoadmapApi(request, env, url, pathname);
      if (handled) return handled;
    }
    if (pathname.startsWith("/api/")) return json({ ok: false, error: "Unknown API route.", hint: "See /api/neuro-technology/health and /api/roadmap/health." }, 404);
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  },
};

export { ENGINE, LEGACY_ENGINE, SHORT_NAME, BRAND, planNeuroSymbolic, tokenize, stripPersonal, intHealth, normalizeRoadmapItem, mergeRoadmapItems, pushRoadmap, appendRoadmap, readRoadmap, handleMcp, runMcpTool, MCP_TOOLS };
