#!/usr/bin/env node
// Ionity-Neuro-Technology INT - deterministic neuro-symbolic layer + GAT-lite graph attention.
// Works with the AEDi Framework and any AI system. Legacy name "Neumathway" is kept as an alias.
// Runs anywhere Node 18+ runs: a VM as a permanent agent worker, or locally for tests.
//
// Usage:
//   node tools/neuro-technology-worker.mjs                      # HTTP server on 127.0.0.1:8790
//   node tools/neuro-technology-worker.mjs --port 8790
//   node tools/neuro-technology-worker.mjs --once '{"query":"zip my docs"}'
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const workerPath = path.resolve(here, "..", "cloudflare", "worker", "worker.mjs");
const mod = await import(pathToFileURL(workerPath).href);
const { planNeuroSymbolic, stripPersonal, intHealth, ENGINE } = mod;

const args = process.argv.slice(2);
const onceIdx = args.indexOf("--once");
if (onceIdx !== -1) {
  const raw = args[onceIdx + 1] || "{}";
  let payload;
  try { payload = JSON.parse(raw); } catch { payload = { query: raw }; }
  console.log(JSON.stringify({ ok: true, ...planNeuroSymbolic(payload) }, null, 2));
  process.exit(0);
}
const portIdx = args.indexOf("--port");
const port = Number(portIdx !== -1 ? args[portIdx + 1] : process.env.INT_PORT || process.env.NEUMATHWAY_PORT || 8790);

const send = (res, code, data) => {
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "access-control-allow-origin": "*",
  });
  res.end(JSON.stringify(data, null, 2));
};

const HEALTH = new Set(["/health", "/api/neuro-technology/health", "/api/int/health", "/api/neumathway/health"]);
const PLAN = new Set(["/plan", "/api/neuro-technology/plan", "/api/int/plan", "/api/neumathway/plan"]);

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (HEALTH.has(pathname)) {
    return send(res, 200, { ...intHealth(), mode: "vm-agent-worker", worker: "tools/neuro-technology-worker.mjs" });
  }
  if (PLAN.has(pathname)) {
    if (req.method !== "POST") return send(res, 405, { ok: false, error: "POST JSON { query, nodes?, relations? }" });
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 512 * 1024) req.destroy(); });
    req.on("end", () => {
      try {
        const payload = JSON.parse(body || "{}");
        send(res, 200, { ok: true, engine: ENGINE, ...planNeuroSymbolic(payload) });
      } catch {
        send(res, 400, { ok: false, error: "Invalid JSON payload." });
      }
    });
    return;
  }
  send(res, 404, {
    ok: false,
    error: "Not found",
    endpoints: ["/health", "/plan", "/api/neuro-technology/health", "/api/neuro-technology/plan"],
    note: "The standalone VM worker is stateless; roadmap memory (ROADMAP_KV) and MCP run on the deployed Worker at https://ai.ionity.co.za/api/roadmap/mcp.",
  });
});

const invoked = process.argv[1] ? path.basename(process.argv[1]) : "";
if (["neuro-technology-worker.mjs", "neumathway-worker.mjs"].includes(invoked)) {
  server.listen(port, "127.0.0.1", () => {
    console.log(`${ENGINE} VM agent worker listening on http://127.0.0.1:${port} (health: /health, plan: POST /plan)`);
    console.log(`Legacy aliases: /api/neumathway/health and /api/neumathway/plan. Privacy: de-identification preview active (${stripPersonal("a@b.co").slice(0, 20)}).`);
  });
}
export { server, planNeuroSymbolic };
