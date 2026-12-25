// Ionity Fusion — Cloudflare Worker (Static Assets + deterministic Neumathway neuro-symbolic API)
// Free tier only: no external paid services, no secrets, no telemetry collection.
// Routes:
//   GET  /api/neumathway/health   → engine metadata
//   POST /api/neumathway/plan     → { query, nodes?, relations? } → deterministic symbolic route + GAT-lite graph attention
//   everything else               → static assets (site/)

const ENGINE = "Neumathway/1";
const POLICY = "POL 986 AED - Licence AED 900 - MIT core";

const RULES = [
  { id: "download_archive", match: /\b(download|zip|rar|archive|tar\.gz|compress|package)\b/i, route: ["resolve_target", "fetch_assets", "verify_integrity", "create_archive", "verify_on_disk"], tags: ["tooling", "delivery"] },
  { id: "forensics", match: /\b(scope|malware|virus|forensic|binary|disasm|entropy|hash|ioc|firmware|pe\b|elf\b)\b/i, route: ["dropzone_inspect", "scope_analyze", "classify_findings", "quarantine_deep"], tags: ["security", "forensics"] },
  { id: "rag_retrieval", match: /\b(rag|retriev|search|remember|memory|folder|document|cite|context|vector|embed)\b/i, route: ["retrieve_vectors", "rank_hybrid", "attach_citations", "update_memory"], tags: ["rag", "knowledge"] },
  { id: "code_engineering", match: /\b(code|fix|bug|refactor|implement|build|test|deploy|api|software|develop|engineer)\b/i, route: ["inspect_workspace", "plan_change", "apply_edit", "run_tests", "summarize_diff"], tags: ["development", "agentic"] },
  { id: "cloud_infra", match: /\b(cloud|terraform|worker|cloudflare|firebase|wrangler|deploy|dns|tunnel|infra|bucket|d1|kv)\b/i, route: ["load_infra_context", "validate_policy", "plan_deploy", "verify_endpoint"], tags: ["cloud", "devops"] },
  { id: "product_design", match: /\b(design|ui|ux|brand|layout|mobile|responsive|icon|visual|theme|preview)\b/i, route: ["load_brand_tokens", "audit_layout", "apply_responsive", "visual_check"], tags: ["design", "brand"] },
  { id: "tasks_notify", match: /\b(notify|remind|schedule|task|email|gmail|calendar)\b/i, route: ["parse_intent", "create_task", "bind_connector", "confirm_schedule"], tags: ["automation", "tasks"] },
  { id: "mcp_tools", match: /\b(mcp|connector|tool|slack|github|notion|linear|stripe|supabase|canva|figma)\b/i, route: ["discover_tools", "check_auth_scope", "invoke_tool", "record_relation"], tags: ["mcp", "tools"] },
];

const GUARDRAILS = [
  { id: "popia_gdpr", rule: "Strip emails, tokens, phone numbers and direct identifiers before any ML dataset write; store only de-identified examples." },
  { id: "wipo", rule: "Preserve attribution and licences; never reproduce unlicensed copyrighted material." },
  { id: "identity_lock", rule: "AEDi identity and AI folder structure are locked; clients may add memory, documents and presets only." },
  { id: "consent", rule: "No telemetry or ML sharing unless the user explicitly opts in." },
];

const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "into", "your", "you", "are", "was", "how", "what", "can", "please", "make", "need", "want", "about", "using", "use", "all"]);

function tokenize(text) {
  return String(text || "").toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter((w) => w.length > 2 && !STOP.has(w));
}

function stripPersonal(text) {
  return String(text || "")
    .replace(/\b[A-Za-z0-9._%+-]{1,48}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,12}\b/g, "[EMAIL_REDACTED]")
    .replace(/(?:sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{16,}|ghp_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{12,})/g, "[TOKEN_REDACTED]")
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
    policy: POLICY,
    deterministic: true,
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

const json = (data, status = 200) => new Response(JSON.stringify(data, null, 2), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  },
});

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/neumathway/health") {
      return json({ ok: true, engine: ENGINE, policy: POLICY, rules: RULES.map((r) => r.id), endpoints: ["/api/neumathway/health", "/api/neumathway/plan"] });
    }
    if (url.pathname === "/api/neumathway/plan") {
      if (request.method !== "POST") return json({ ok: false, error: "Use POST JSON { query, nodes?, relations? }." }, 405);
      try {
        const payload = await request.json();
        return json({ ok: true, ...planNeuroSymbolic(payload) });
      } catch (err) {
        return json({ ok: false, error: "Invalid JSON payload." }, 400);
      }
    }
    if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "Unknown API route." }, 404);
    if (env && env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  },
};

export { planNeuroSymbolic, tokenize, stripPersonal };
