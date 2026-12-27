// Local HTTP + NDJSON + WebSocket server for Ionity Fusion.
// Binds loopback by default. No external dependencies; WebSocket framing is
// implemented with node:crypto so it works on Node 20+.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import { getPlan, PUBLIC_HEALTH_ENDPOINT } from "./planner.mjs";
import { CLI_VERSION, findEngine, normalizeWorkspace, runPrompt, streamPrompt } from "./engine.mjs";
import { fimComplete, resolveFimConfig } from "./fim.mjs";
import { ensureRoadmap, FOLDER_BRAND, pushRoadmap, recallRoadmap, ROADMAP_FILE, roadmapPath } from "./roadmap.mjs";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_BODY = 1024 * 1024;

function corsHeaders(req) {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-max-age": "600",
  };
}

function sendJson(res, status, data, req) {
  const body = JSON.stringify(data, null, 2);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-length": Buffer.byteLength(body),
    ...corsHeaders(req),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("Request body exceeds 1 MiB."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});
      } catch {
        reject(Object.assign(new Error("Invalid JSON body."), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function authorized(req, token) {
  if (!token) return true;
  const h = String(req.headers.authorization || "");
  return h === `Bearer ${token}`;
}

function runOptions(payload) {
  return {
    prompt: String(payload.prompt ?? payload.input ?? payload.query ?? ""),
    workspace: payload.workspace || process.cwd(),
    model: payload.model || undefined,
    mini: Boolean(payload.mini),
    auto: Boolean(payload.auto),
    engine: payload.engine || undefined,
    local: Boolean(payload.local || payload.offline),
    allowFallback: payload.allow_fallback !== false && payload.allowFallback !== false,
  };
}

export function createFusionServer({ host = "127.0.0.1", port = 8791, token = process.env.FUSION_SERVER_TOKEN || "" } = {}) {
  const startedAt = new Date().toISOString();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }
    if (pathname === "/" || pathname === "/v1") {
      return sendJson(res, 200, {
        ok: true,
        name: "ionity-fusion",
        version: CLI_VERSION,
        description: "Ionity Fusion local API: governed agent runs, deterministic Neumathway plans and NDJSON/WebSocket streaming.",
        endpoints: {
          health: "GET /health",
          plan: "POST /v1/plan",
          run: "POST /v1/run",
          stream: "POST /v1/run/stream (application/x-ndjson)",
          fim: "POST /v1/fim  ->  { prefix, suffix?, model?, endpoint?, style? } (local runtimes only)",
          int_plan: "POST /v1/int/plan  ->  Ionity-Neuro-Technology INT plan (alias of /v1/plan)",
          roadmap: "GET /v1/roadmap?workspace=... | POST /v1/roadmap/push | POST /v1/roadmap/recall",
          websocket: "WS /v1/ws  ->  { id, action: 'plan' | 'run', ... }",
        },
        auth: token ? "Bearer token required (FUSION_SERVER_TOKEN)" : "loopback only, no token configured",
        docs: "https://ai.ionity.co.za/cli.html",
      }, req);
    }
    if (pathname === "/health" || pathname === "/v1/health") {
      const engine = findEngine();
      return sendJson(res, 200, {
        ok: true,
        name: "ionity-fusion",
        version: CLI_VERSION,
        started_at: startedAt,
        engine: engine ? { available: true, source: engine.source } : { available: false, source: "not-found", fallback: "local-workspace-analyst" },
        capabilities: ["plan", "int", "run", "stream", "websocket", "verify", "fim", "roadmap"],
        fim: (() => { try { const c = resolveFimConfig(); return { configured: Boolean(c.model), model: c.model || null, endpoint: c.endpoint, style: c.style }; } catch { return { configured: false }; } })(),
        token_required: Boolean(token),
      }, req);
    }
    if (!authorized(req, token)) {
      return sendJson(res, 401, { ok: false, error: "Unauthorized. Send Authorization: Bearer <FUSION_SERVER_TOKEN>." }, req);
    }
    try {
      if (pathname === "/v1/plan" || pathname === "/v1/int/plan" || pathname === "/v1/neuro-technology/plan") {
        let payload;
        if (req.method === "GET") {
          payload = { query: url.searchParams.get("q") || url.searchParams.get("query") || "" };
          for (const key of ["nodes", "relations"]) {
            if (url.searchParams.has(key)) { try { payload[key] = JSON.parse(url.searchParams.get(key)); } catch { /* ignore invalid graph */ } }
          }
        } else if (req.method === "POST") {
          payload = await readBody(req);
        } else {
          return sendJson(res, 405, { ok: false, error: "Use GET ?q=... or POST JSON." }, req);
        }
        const remote = payload.remote === true || url.searchParams.get("remote") === "1";
        const plan = await getPlan(payload, { remote });
        return sendJson(res, 200, plan, req);
      }
      if (pathname === "/v1/roadmap") {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "Use GET /v1/roadmap?workspace=..." }, req);
        const ws = url.searchParams.get("workspace") || process.cwd();
        const doc = ensureRoadmap(ws);
        return sendJson(res, 200, { ok: true, brand: FOLDER_BRAND, folder_system: "ai.ionity folder system (top-level roadmap.ionity + append-only .ionity.ai memory)", file: ROADMAP_FILE, path: roadmapPath(ws), workspace_key: doc.workspace_key, name: doc.name, items: doc.items, updated_at: doc.updated_at, server_synced_at: doc.server_synced_at || null, mcp_url: "https://ai.ionity.co.za/api/roadmap/mcp" }, req);
      }
      if (pathname === "/v1/roadmap/push" || pathname === "/v1/roadmap/recall") {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST JSON { workspace, key? }." }, req);
        const payload = await readBody(req);
        const ws = payload.workspace || process.cwd();
        if (pathname === "/v1/roadmap/push") {
          const out = await pushRoadmap(ws, { apiBase: payload.apiBase || payload.api_base, key: payload.key });
          return sendJson(res, 200, out, req);
        }
        let key = payload.key || "";
        if (!key) { try { key = ensureRoadmap(ws).workspace_key || ""; } catch { /* ignore */ } }
        if (!key) return sendJson(res, 400, { ok: false, error: "key is required (or call /v1/roadmap/push first)." }, req);
        const out = await recallRoadmap(ws, { apiBase: payload.apiBase || payload.api_base, key });
        return sendJson(res, 200, { ok: true, item_count: out.item_count, remote_items: out.remote_items, workspace_key: out.workspace_key, local_path: out.local_path }, req);
      }
      if (pathname === "/v1/fim") {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST JSON { prefix, suffix?, language?, model?, endpoint?, style? }." }, req);
        const payload = await readBody(req);
        const result = await fimComplete(payload);
        return sendJson(res, 200, result, req);
      }
      if (pathname === "/v1/run") {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST JSON { prompt, workspace?, model?, mini? }." }, req);
        const payload = await readBody(req);
        const opts = runOptions(payload);
        if (!opts.prompt.trim()) return sendJson(res, 400, { ok: false, error: "prompt is required." }, req);
        const result = runPrompt(opts);
        return sendJson(res, 200, result, req);
      }
      if (pathname === "/v1/run/stream") {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "Use POST JSON with Accept: application/x-ndjson." }, req);
        const payload = await readBody(req);
        const opts = runOptions(payload);
        if (!opts.prompt.trim()) return sendJson(res, 400, { ok: false, error: "prompt is required." }, req);
        res.writeHead(200, {
          "content-type": "application/x-ndjson; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          ...corsHeaders(req),
        });
        let closed = false;
        req.on("close", () => { closed = true; });
        const write = (obj) => { if (!closed && !res.writableEnded) res.write(`${JSON.stringify(obj)}\n`); };
        write({ type: "start", timestamp: new Date().toISOString(), workspace: normalizeWorkspace(opts.workspace) });
        const result = await streamPrompt(opts, (event) => {
          if (event?.type === "text" && event.part?.text) write({ type: "text", text: String(event.part.text) });
          else if (event?.type === "tool_use") write({ type: "tool", tool: event.part?.tool || event.part?.name || "tool", status: event.part?.state?.status || "unknown", title: event.part?.state?.title || "" });
          else if (event?.type === "step_start") write({ type: "step", phase: "start" });
          else if (event?.type === "fallback") write({ type: "fallback", engine: event.engine, reason: event.reason });
          else write({ type: "event", event });
        });
        write({ type: "result", result });
        if (!res.writableEnded) res.end();
        return;
      }
      if (pathname === "/v1/ws") {
        return sendJson(res, 426, { ok: false, error: "WebSocket upgrade required. Connect ws://127.0.0.1:<port>/v1/ws and send JSON { id, action }." }, req);
      }
      if (pathname === "/v1/remote-health") {
        const r = await fetch(PUBLIC_HEALTH_ENDPOINT, { headers: { "user-agent": "ionity-fusion-cli/1.0" } });
        return sendJson(res, r.ok ? 200 : 502, await r.json().catch(() => ({ ok: false })), req);
      }
      return sendJson(res, 404, { ok: false, error: "Not found.", endpoints: ["/health", "/v1/plan", "/v1/int/plan", "/v1/roadmap", "/v1/roadmap/push", "/v1/roadmap/recall", "/v1/run", "/v1/run/stream", "/v1/ws"] }, req);
    } catch (err) {
      const status = err?.status || 500;
      return sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) }, req);
    }
  });

  server.on("upgrade", (req, socket) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    if (pathname !== "/v1/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!authorized(req, token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const key = req.headers["sec-websocket-key"];
    if (!key) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const accept = crypto.createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    socket.setNoDelay(true);
    let buffer = Buffer.alloc(0);
    let fragments = [];
    let fragmentOpcode = 0;

    const sendText = (text) => {
      if (socket.destroyed) return;
      const payload = Buffer.from(text, "utf8");
      let header;
      if (payload.length < 126) {
        header = Buffer.from([0x81, payload.length]);
      } else if (payload.length < 65536) {
        header = Buffer.alloc(4);
        header[0] = 0x81; header[1] = 126; header.writeUInt16BE(payload.length, 2);
      } else {
        header = Buffer.alloc(10);
        header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(payload.length), 2);
      }
      socket.write(Buffer.concat([header, payload]));
    };
    const sendJson = (obj) => sendText(JSON.stringify(obj));
    const handleMessage = async (text) => {
      let msg;
      try { msg = JSON.parse(text); } catch { return sendJson({ type: "error", error: "Invalid JSON message." }); }
      const id = msg.id ?? null;
      const action = String(msg.action || "").toLowerCase();
      try {
        if (action === "ping" || action === "health") {
          const engine = findEngine();
          return sendJson({ id, type: "pong", ok: true, version: CLI_VERSION, engine: engine ? engine.source : "local-workspace-analyst", timestamp: new Date().toISOString() });
        }
        if (action === "plan") {
          const plan = await getPlan(msg, { remote: msg.remote === true });
          return sendJson({ id, type: "result", action: "plan", ...plan });
        }
        if (action === "fim") {
          const result = await fimComplete(msg);
          return sendJson({ id, type: "result", action: "fim", ...result });
        }
        if (action === "run") {
          const opts = runOptions(msg);
          if (!opts.prompt.trim()) return sendJson({ id, type: "error", error: "prompt is required." });
          sendJson({ id, type: "start", action: "run", timestamp: new Date().toISOString() });
          const result = await streamPrompt(opts, (event) => {
            if (event?.type === "text" && event.part?.text) sendJson({ id, type: "text", text: String(event.part.text) });
            else if (event?.type === "tool_use") sendJson({ id, type: "tool", tool: event.part?.tool || event.part?.name || "tool", status: event.part?.state?.status || "unknown", title: event.part?.state?.title || "" });
            else if (event?.type === "fallback") sendJson({ id, type: "fallback", engine: event.engine, reason: event.reason });
          });
          return sendJson({ id, type: "result", action: "run", ...result });
        }
        return sendJson({ id, type: "error", error: `Unknown action '${action}'. Use 'plan', 'run', 'ping' or 'health'.` });
      } catch (err) {
        return sendJson({ id, type: "error", error: err instanceof Error ? err.message : String(err) });
      }
    };

    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 2) {
        const b0 = buffer[0];
        const b1 = buffer[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (buffer.length < 4) return;
          len = buffer.readUInt16BE(2); offset = 4;
        } else if (len === 127) {
          if (buffer.length < 10) return;
          const big = buffer.readBigUInt64BE(2);
          if (big > BigInt(MAX_BODY)) { socket.destroy(); return; }
          len = Number(big); offset = 10;
        }
        const maskLen = masked ? 4 : 0;
        if (buffer.length < offset + maskLen + len) return;
        const mask = masked ? buffer.subarray(offset, offset + 4) : null;
        const data = Buffer.from(buffer.subarray(offset + maskLen, offset + maskLen + len));
        buffer = buffer.subarray(offset + maskLen + len);
        if (mask) for (let i = 0; i < data.length; i += 1) data[i] ^= mask[i % 4];
        if (opcode === 0x8) { // close
          try { socket.write(Buffer.from([0x88, 0x00])); } catch { /* ignore */ }
          socket.end();
          return;
        }
        if (opcode === 0x9) { // ping -> pong
          const pong = Buffer.concat([Buffer.from([0x8a, Math.min(data.length, 125)]), data.subarray(0, 125)]);
          socket.write(pong);
          continue;
        }
        if (opcode === 0xa) continue; // pong
        if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
          if (opcode === 0x0) {
            if (!fragments.length) continue;
            fragments.push(data);
            if (data.length + fragments.reduce((a, b) => a + b.length, 0) > MAX_BODY) { socket.destroy(); return; }
            if (fin) {
              const full = Buffer.concat(fragments).toString("utf8");
              fragments = []; fragmentOpcode = 0;
              if (full.length <= MAX_BODY) void handleMessage(full);
            }
          } else if (!fin) {
            fragments = [data]; fragmentOpcode = opcode;
          } else if (data.length <= MAX_BODY) {
            if (opcode === 0x1) void handleMessage(data.toString("utf8"));
          }
        }
      }
    });
    socket.on("error", () => { /* client vanished */ });
  });

  return server;
}

export function startServer({ host = "127.0.0.1", port = 8791, token = process.env.FUSION_SERVER_TOKEN || "" } = {}) {
  return new Promise((resolve, reject) => {
    const server = createFusionServer({ host, port, token });
    server.once("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({ server, host, port: typeof addr === "object" && addr ? addr.port : port, url: `http://${host}:${typeof addr === "object" && addr ? addr.port : port}` });
    });
  });
}
