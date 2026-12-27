// End-to-end checks for the Fusion CLI, local server, Python + TypeScript SDKs and CDP verify loop.
// No external services or model calls: run/stream use --local deterministic analysis on the repo.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { startServer } from "../cli/lib/server.mjs";
import { verifyWithCdp } from "../cli/lib/cdp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
process.chdir(root);

const srv = await startServer({ host: "127.0.0.1", port: 0 });
const base = srv.url;
const wsUrl = base.replace(/^http/, "ws") + "/v1/ws";
try {
  // --- HTTP ---
  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.name, "ionity-fusion");
  assert.ok(Array.isArray(health.capabilities) && health.capabilities.includes("websocket") && health.capabilities.includes("int") && health.capabilities.includes("roadmap"));

  const planRes = await fetch(`${base}/v1/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "Build a RAG index over my folder and zip the docs", nodes: [{ id: "n1", label: "RAG folder vectors" }, { id: "n2", label: "Zip docs archive" }], relations: [{ from: "n1", to: "n2" }] }) });
  assert.equal(planRes.status, 200);
  const plan = await planRes.json();
  assert.equal(plan.engine, "Ionity-Neuro-Technology INT/1");
  assert.equal(plan.legacy_engine, "Neumathway/1");
  assert.ok(plan.route.includes("retrieve_vectors") && plan.route.includes("create_archive"));
  assert.ok(plan.symbols.some((s) => s.id === "rag_retrieval"));
  assert.ok(plan.graph_attention.length === 2);

  const intPlan = await (await fetch(`${base}/v1/int/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: "zip my folder memory docs" }) })).json();
  assert.equal(intPlan.engine, "Ionity-Neuro-Technology INT/1");
  const tmpRoadmapWs = fs.mkdtempSync(path.join(os.tmpdir(), "fusion-roadmap-ws-"));
  const localRoadmap = await (await fetch(`${base}/v1/roadmap?workspace=${encodeURIComponent(tmpRoadmapWs)}`)).json();
  assert.equal(localRoadmap.ok, true);
  assert.equal(localRoadmap.brand, "ai.ionity");
  assert.ok(localRoadmap.workspace_key.startsWith("ws_"));
  assert.ok(fs.existsSync(path.join(tmpRoadmapWs, "roadmap.ionity")), "roadmap.ionity must be created at the workspace root");
  assert.ok(localRoadmap.items.length >= 2);
  // CLI roadmap local add/read + deterministic INT plan (no network)
  const cliRoadmap = JSON.parse(execFileSync(process.execPath, [path.join(root, "cli", "bin", "fusion.mjs"), "roadmap", "--workspace", tmpRoadmapWs, "--add", "CLI roadmap item", "--phase", "now", "--status", "in_progress"], { cwd: root, encoding: "utf8", timeout: 30000 }));
  assert.equal(cliRoadmap.ok, true);
  assert.ok(cliRoadmap.items.some((i) => i.title === "CLI roadmap item" && i.status === "in_progress"));
  const cliInt = JSON.parse(execFileSync(process.execPath, [path.join(root, "cli", "bin", "fusion.mjs"), "int", "build RAG over my folder"], { cwd: root, encoding: "utf8", timeout: 30000 }));
  assert.equal(cliInt.engine, "Ionity-Neuro-Technology INT/1");
  fs.rmSync(tmpRoadmapWs, { recursive: true, force: true });

  const runRes = await fetch(`${base}/v1/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "Summarise this repository", workspace: root, local: true, mini: true }) });
  assert.equal(runRes.status, 200);
  const run = await runRes.json();
  assert.equal(run.ok, true);
  assert.equal(run.engine, "local-workspace-analyst");
  assert.ok(run.answer.includes("Offline workspace analyst"));

  const badRes = await fetch(`${base}/v1/run`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "" }) });
  assert.equal(badRes.status, 400);

  // --- FIM (local model only; mocked Ollama endpoint) ---
  const fimMock = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      const parsed = JSON.parse(body || "{}");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ response: parsed.suffix && parsed.suffix.includes("return") ? "  return a + b;\n" : "const ok = true;" }));
    });
  });
  await new Promise((resolve) => fimMock.listen(0, "127.0.0.1", resolve));
  try {
    const fim = await (await fetch(`${base}/v1/fim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefix: "export function add(a: number, b: number) {\n", suffix: "\n  return a + b;\n}\n", model: "qwen2.5-coder:1.5b", style: "ollama", endpoint: `http://127.0.0.1:${fimMock.address().port}` }) })).json();
    assert.equal(fim.ok, true);
    assert.equal(fim.completion, "  return a + b;");
    assert.equal(fim.style, "ollama");
    const remote = await fetch(`${base}/v1/fim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefix: "const x = ", model: "m", endpoint: "https://example.com" }) });
    assert.equal(remote.status, 400, "non-local FIM endpoints must be refused");
    const noModel = await fetch(`${base}/v1/fim`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prefix: "const x = " }) });
    assert.equal(noModel.status, 400, "missing FIM model must be reported as 400");
  } finally {
    fimMock.close();
  }

  // --- NDJSON stream ---
  const streamRes = await fetch(`${base}/v1/run/stream`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "What scripts exist?", workspace: root, local: true }) });
  assert.equal(streamRes.status, 200);
  assert.match(streamRes.headers.get("content-type") || "", /ndjson/);
  const streamEvents = (await streamRes.text()).trim().split(/\r?\n/).map((l) => JSON.parse(l));
  assert.equal(streamEvents[0].type, "start");
  assert.ok(streamEvents.some((e) => e.type === "text" && e.text.includes("Offline workspace analyst")));
  const streamResult = streamEvents.find((e) => e.type === "result");
  assert.ok(streamResult && streamResult.result.ok === true);

  // --- WebSocket ---
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve, { once: true }); ws.addEventListener("error", () => reject(new Error("WS open failed")), { once: true }); });
  const wsMessages = [];
  const waiters = new Map();
  ws.addEventListener("message", (ev) => {
    const msg = JSON.parse(String(ev.data));
    wsMessages.push(msg);
    const key = `${msg.id}:${msg.type}`;
    if (waiters.has(key)) { waiters.get(key)(msg); waiters.delete(key); }
    if (msg.type === "result" && waiters.has(`${msg.id}:result`)) { waiters.get(`${msg.id}:result`)(msg); waiters.delete(`${msg.id}:result`); }
  });
  const waitFor = (id, type, ms = 15000) => new Promise((resolve, reject) => {
    const found = wsMessages.find((m) => m.id === id && m.type === type);
    if (found) return resolve(found);
    const timer = setTimeout(() => reject(new Error(`WS timeout waiting for ${id}:${type}`)), ms);
    waiters.set(`${id}:${type}`, (msg) => { clearTimeout(timer); resolve(msg); });
  });
  ws.send(JSON.stringify({ id: "p1", action: "ping" }));
  const pong = await waitFor("p1", "pong");
  assert.equal(pong.ok, true);
  ws.send(JSON.stringify({ id: "pl1", action: "plan", query: "zip my docs" }));
  const wsPlan = await waitFor("pl1", "result");
  assert.ok(wsPlan.route.includes("create_archive"));
  ws.send(JSON.stringify({ id: "r1", action: "run", prompt: "Summarise README", workspace: root, local: true, mini: true }));
  const wsRun = await waitFor("r1", "result");
  assert.equal(wsRun.engine, "local-workspace-analyst");
  assert.ok(wsRun.answer.length > 20);
  ws.close();

  // --- Python SDK ---
  const pyScript = "import json,sys; sys.path.insert(0, 'sdk/python'); from ionity_fusion import FusionClient; c=FusionClient(sys.argv[1]); plan=c.plan('zip my docs'); run=c.run('Summarise README', workspace='.', local=True, mini=True); events=list(c.stream('Summarise README', workspace='.', local=True, mini=True)); print(json.dumps({'health': c.health()['ok'], 'route': plan['route'], 'engine': run['engine'], 'answer': run['answer'][:40], 'stream_result': any(e.get('type')=='result' for e in events), 'ws': c.ws_url()}))";
  let pyStdout = "";
  try {
    ({ stdout: pyStdout } = await promisify(execFile)("python", ["-c", pyScript, base], { cwd: root, encoding: "utf8", timeout: 60000 }));
  } catch (err) {
    throw new Error(`Python SDK failed: ${err.stderr || err.message}`);
  }
  const pyOut = JSON.parse(pyStdout.trim().split(/\r?\n/).pop());
  assert.equal(pyOut.health, true);
  assert.ok(pyOut.route.includes("create_archive"));
  assert.equal(pyOut.engine, "local-workspace-analyst");
  assert.equal(pyOut.stream_result, true);
  assert.ok(pyOut.ws.endsWith("/v1/ws"));

  // --- TypeScript SDK ---
  const { FusionClient, FusionError } = await import("../sdk/typescript/dist/index.js");
  const client = new FusionClient(base);
  assert.equal((await client.health()).ok, true);
  assert.ok((await client.plan("zip my docs")).route.includes("create_archive"));
  assert.equal((await client.run("Summarise README", { workspace: root, local: true, mini: true })).engine, "local-workspace-analyst");
  let tsResult = null;
  let tsSawText = false;
  for await (const ev of client.stream("Summarise README", { workspace: root, local: true, mini: true })) {
    if (ev.type === "text") tsSawText = true;
    if (ev.type === "result") tsResult = ev.result;
  }
  assert.ok(tsSawText && tsResult && tsResult.engine === "local-workspace-analyst");
  assert.ok(client.wsUrl().endsWith("/v1/ws"));
  await assert.rejects(() => new FusionClient({ endpoint: base }).run("x", { workspace: path.join(root, "__does_not_exist__"), local: true }), (err) => err instanceof FusionError);

  // --- CDP verify loop (local fixture page) ---
  const fixture = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><title>Fusion CDP Proof</title></head><body><h1 id="head">Browser agent verify loop</h1><button id="go" onclick="document.getElementById('out').textContent='Verified by Fusion CDP'">Run check</button><div id="out">pending</div></body></html>`);
  });
  await new Promise((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  const fixtureUrl = `http://127.0.0.1:${fixture.address().port}/`;
  const shot = path.join(os.tmpdir(), `fusion-cdp-test-${Date.now()}.png`);
  try {
    const verified = await verifyWithCdp({
      url: fixtureUrl,
      actions: [{ kind: "click", selector: "#go" }, { kind: "wait", value: 150 }],
      expectText: ["Verified by Fusion CDP"],
      expectNotText: ["pending"],
      expectSelector: ["#out"],
      screenshot: shot,
    });
    assert.equal(verified.ok, true, `CDP verify failed: ${JSON.stringify({ checks: verified.checks, console: verified.console_errors, network: verified.network_errors })}`);
    assert.equal(verified.mode, "cdp-verify");
    assert.ok(fs.existsSync(shot) && fs.statSync(shot).size > 1000);
    assert.equal(verified.checks.length, 3);
    // Failing expectation must return ok=false, not throw.
    const failed = await verifyWithCdp({ url: fixtureUrl, expectText: ["this text is not present"], allowErrors: true });
    assert.equal(failed.ok, false);
    console.log("CLI + server + WS + Python/TS SDK + CDP verify: ALL PASSED", JSON.stringify({ planRoute: plan.route.length, wsMessages: wsMessages.length, cdpDurationMs: verified.duration_ms, cdpBrowser: verified.browser }));
  } finally {
    fixture.close();
    try { fs.rmSync(shot, { force: true }); } catch { /* ignore */ }
    console.log("(CDP fixture created screenshot in temp; removed)");
  }
} finally {
  await new Promise((resolve) => srv.server.close(resolve));
}
