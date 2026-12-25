#!/usr/bin/env node
// Neumathway — deterministic static neuro-symbolic engine + GAT-lite graph attention.
// Runs anywhere Node 18+ runs: a VM as a permanent agent worker, or locally for tests.
// Usage:
//   node tools/neumathway-worker.mjs                      # HTTP server on 127.0.0.1:8790
//   node tools/neumathway-worker.mjs --port 8790
//   node tools/neumathway-worker.mjs --once '{"query":"zip my docs"}'
import http from "node:http";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const workerPath = path.resolve(here, "..", "cloudflare", "worker", "worker.mjs");
const mod = await import(pathToFileURL(workerPath).href);
const { planNeuroSymbolic, stripPersonal } = mod;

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
const port = Number(portIdx !== -1 ? args[portIdx + 1] : process.env.NEUMATHWAY_PORT || 8790);

const send = (res, code, data) => {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(JSON.stringify(data, null, 2));
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/health" || url.pathname === "/api/neumathway/health") {
    return send(res, 200, { ok: true, engine: "Neumathway/1", mode: "vm-agent-worker", policy: "POL 986 AED · License AED 900 · MIT core" });
  }
  if (url.pathname === "/plan" || url.pathname === "/api/neumathway/plan") {
    if (req.method !== "POST") return send(res, 405, { ok: false, error: "POST JSON { query, nodes?, relations? }" });
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 512 * 1024) req.destroy(); });
    req.on("end", () => {
      try {
        const payload = JSON.parse(body || "{}");
        send(res, 200, { ok: true, ...planNeuroSymbolic(payload) });
      } catch {
        send(res, 400, { ok: false, error: "Invalid JSON payload." });
      }
    });
    return;
  }
  send(res, 404, { ok: false, error: "Not found", endpoints: ["/health", "/plan"] });
});

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  server.listen(port, "127.0.0.1", () => {
    console.log(`Neumathway VM agent worker listening on http://127.0.0.1:${port} (health: /health, plan: POST /plan)`);
    console.log(`Privacy: de-identification preview helper active (${stripPersonal("a@b.co").slice(0, 20)}…)`);
  });
}
export { server, planNeuroSymbolic };
