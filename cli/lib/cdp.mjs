// CDP browser-agent verify loop.
// Launches headless Chromium/Edge with a loopback DevTools endpoint, drives
// actions through the Chrome DevTools Protocol, collects console/network
// errors, checks assertions and captures a screenshot as proof.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const BROWSER_CANDIDATES = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/microsoft-edge",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
].filter(Boolean);

export function findBrowser(explicit) {
  const list = explicit ? [explicit, ...BROWSER_CANDIDATES] : BROWSER_CANDIDATES;
  for (const p of list) {
    try { if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p; } catch { /* keep looking */ }
  }
  return null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForFile(file, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      if (fs.existsSync(file)) {
        const text = fs.readFileSync(file, "utf8").trim();
        if (text) return text;
      }
    } catch { /* file still being written */ }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${file}`);
}

async function waitForPageTarget(port, timeoutMs = 15000) {
  const start = Date.now();
  let lastErr = "";
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch (err) { lastErr = String(err); }
    await sleep(150);
  }
  throw new Error(`No CDP page target on port ${port}. ${lastErr}`);
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (err) => reject(new Error(`CDP WebSocket error: ${err?.message || "connection failed"}`)));
    });
    this.ws.addEventListener("message", (event) => {
      let msg;
      try { msg = JSON.parse(typeof event.data === "string" ? event.data : Buffer.from(event.data).toString("utf8")); } catch { return; }
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
        else p.resolve(msg.result || {});
      } else if (msg.method) {
        const set = this.listeners.get(msg.method);
        if (set) for (const fn of set) { try { fn(msg.params || {}); } catch { /* listener error */ } }
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out after 30s`)); }, 30000);
      this.pending.set(id, {
        method,
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(fn);
  }
  once(method, timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error(`Timed out waiting for CDP event ${method}`)); }, timeoutMs);
      const handler = (params) => { clearTimeout(timer); off(); resolve(params); };
      const off = () => { const set = this.listeners.get(method); if (set) set.delete(handler); };
      this.on(method, handler);
    });
  }
  async evaluate(expression) {
    const res = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Evaluation failed");
    return res.result?.value;
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

function selectorExpr(selector) {
  return `document.querySelector(${JSON.stringify(selector)})`;
}

function actionList(actions) {
  if (!actions) return [];
  if (Array.isArray(actions)) return actions;
  if (typeof actions === "string") {
    const text = actions.trim();
    if (!text) return [];
    const raw = text.startsWith("@") ? fs.readFileSync(text.slice(1), "utf8") : text;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : parsed.actions || [];
  }
  return [];
}

/**
 * Run the CDP verify loop.
 * @param {object} opts
 * @param {string} opts.url
 * @param {Array|string} [opts.actions]  [{kind:'click'|'fill'|'press'|'wait'|'waitFor'|'eval', selector?, value?, timeoutMs?}]
 * @param {string} [opts.screenshot]     path for the proof PNG
 * @param {string[]} [opts.expectText]   body text must contain each string (case-insensitive)
 * @param {string[]} [opts.expectSelector] selectors that must exist at the end
 * @param {string} [opts.expectNotText]  body text must not contain each string
 * @param {boolean} [opts.allowErrors]   do not fail on console/network errors
 * @param {number} [opts.width], [opts.height], [opts.timeoutMs], [opts.browser]
 */
export async function verifyWithCdp(opts = {}) {
  const url = String(opts.url || "").trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("verify requires an http:// or https:// --url.");
  if (typeof globalThis.WebSocket !== "function") throw new Error("CDP verify requires Node 22+ (global WebSocket).");
  const browserPath = findBrowser(opts.browser);
  if (!browserPath) throw new Error("No Chromium browser found. Set CHROME_PATH or install Edge/Chrome/Chromium.");
  const width = Number(opts.width) || 1366;
  const height = Number(opts.height) || 900;
  const timeoutMs = Number(opts.timeoutMs) || 25000;
  const actions = actionList(opts.actions);
  const expectText = (Array.isArray(opts.expectText) ? opts.expectText : opts.expectText ? [opts.expectText] : []).map(String).filter(Boolean);
  const expectNotText = (Array.isArray(opts.expectNotText) ? opts.expectNotText : opts.expectNotText ? [opts.expectNotText] : []).map(String).filter(Boolean);
  const expectSelector = (Array.isArray(opts.expectSelector) ? opts.expectSelector : opts.expectSelector ? [opts.expectSelector] : []).map(String).filter(Boolean);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "fusion-cdp-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--metrics-recording-only",
    "--hide-scrollbars",
    `--window-size=${width},${height}`,
    "about:blank",
  ];
  if (process.platform === "linux") args.unshift("--no-sandbox");
  const child = spawn(browserPath, args, { stdio: "ignore", windowsHide: true });
  let cdp = null;
  const consoleErrors = [];
  const networkErrors = [];
  const steps = [];
  const checks = [];
  const started = Date.now();
  try {
    const portFile = path.join(profileDir, "DevToolsActivePort");
    let devtoolsText;
    try {
      devtoolsText = await waitForFile(portFile, 15000);
    } catch (err) {
      throw new Error(`Browser did not expose a DevTools port. Is ${path.basename(browserPath)} able to start headless? ${err.message}`);
    }
    const [portLine] = devtoolsText.split(/\r?\n/);
    const port = Number(portLine);
    if (!port) throw new Error("DevToolsActivePort did not contain a port.");
    const target = await waitForPageTarget(port, 15000);
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type !== "error") return;
      const text = (p.args || []).map((a) => a.value ?? a.description ?? a.unserializableValue ?? "").join(" ").trim();
      if (text) consoleErrors.push(text.slice(0, 300));
    });
    cdp.on("Runtime.exceptionThrown", (p) => {
      const d = p.exceptionDetails || {};
      const text = d.exception?.description || d.text || "Uncaught exception";
      consoleErrors.push(String(text).slice(0, 300));
    });
    cdp.on("Log.entryAdded", (p) => {
      const e = p.entry || {};
      if (e.level === "error") consoleErrors.push(`${e.source || "log"}: ${String(e.text || "").slice(0, 260)}`);
    });
    cdp.on("Network.responseReceived", (p) => {
      const r = p.response || {};
      if (Number(r.status) >= 400) networkErrors.push(`HTTP ${r.status} ${r.url}`);
    });
    cdp.on("Network.loadingFailed", (p) => {
      if (p.canceled) return;
      networkErrors.push(`FAILED ${p.errorText || "load failed"} ${p.type || ""}`.trim());
    });

    const loaded = cdp.once("Page.loadEventFired", timeoutMs);
    const nav = await cdp.send("Page.navigate", { url });
    if (nav.errorText) throw new Error(`Navigation failed: ${nav.errorText}`);
    await loaded.catch(() => { /* load event can race with navigate on fast local pages */ });
    await sleep(Number(opts.settleMs) || 700);
    steps.push(`Navigated ${url}`);

    for (const act of actions) {
      const kind = String(act.kind || act.action || "").toLowerCase();
      if (kind === "click") {
        const sel = String(act.selector || "");
        const ok = await cdp.evaluate(`(()=>{const el=${selectorExpr(sel)}; if(!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true;})()`);
        if (!ok) throw new Error(`click: selector not found: ${sel}`);
        steps.push(`Clicked ${sel}`);
      } else if (kind === "fill") {
        const sel = String(act.selector || "");
        const value = String(act.value ?? "");
        const ok = await cdp.evaluate(`(()=>{const el=${selectorExpr(sel)}; if(!el) return false; el.focus(); const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype; const setter = Object.getOwnPropertyDescriptor(proto,'value')?.set; if(setter) setter.call(el, ${JSON.stringify(value)}); else el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
        if (!ok) throw new Error(`fill: selector not found: ${sel}`);
        steps.push(`Filled ${sel}`);
      } else if (kind === "press") {
        const key = String(act.value || act.key || "");
        const map = { Enter: { code: "Enter", keyCode: 13, text: "\r" }, Escape: { code: "Escape", keyCode: 27 }, Tab: { code: "Tab", keyCode: 9 }, ArrowDown: { code: "ArrowDown", keyCode: 40 }, ArrowUp: { code: "ArrowUp", keyCode: 38 } };
        const k = map[key] || { code: key, keyCode: 0 };
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode, text: k.text });
        await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: k.code, windowsVirtualKeyCode: k.keyCode, nativeVirtualKeyCode: k.keyCode });
        steps.push(`Pressed ${key}`);
      } else if (kind === "wait") {
        const ms = Math.min(15000, Math.max(50, Number(act.value ?? act.ms) || 500));
        await sleep(ms);
        steps.push(`Waited ${ms}ms`);
      } else if (kind === "waitfor") {
        const sel = String(act.selector || "");
        const limit = Number(act.timeoutMs) || 8000;
        const begin = Date.now();
        let found = false;
        while (Date.now() - begin < limit) {
          found = Boolean(await cdp.evaluate(`Boolean(${selectorExpr(sel)})`));
          if (found) break;
          await sleep(120);
        }
        if (!found) throw new Error(`waitFor: selector not found within ${limit}ms: ${sel}`);
        steps.push(`Found ${sel}`);
      } else if (kind === "eval") {
        const out = await cdp.evaluate(String(act.value ?? act.expression ?? ""));
        steps.push(`Eval -> ${JSON.stringify(out)?.slice(0, 200)}`);
      } else if (kind === "screenshot") {
        const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        const outPath = String(act.path || opts.screenshot || `fusion-proof-${Date.now()}.png`);
        fs.writeFileSync(outPath, Buffer.from(shot.data, "base64"));
        steps.push(`Screenshot -> ${outPath}`);
      } else {
        throw new Error(`Unknown action kind '${kind}'. Use click, fill, press, wait, waitFor, eval or screenshot.`);
      }
      await sleep(Number(opts.stepDelayMs) || 120);
    }

    const bodyText = String(await cdp.evaluate("document.body ? document.body.innerText : ''") || "");
    const finalUrl = await cdp.evaluate("location.href");
    const title = await cdp.evaluate("document.title");
    const lowerBody = bodyText.toLowerCase();
    for (const want of expectText) {
      const pass = lowerBody.includes(want.toLowerCase());
      checks.push({ kind: "text", expect: want, pass });
    }
    for (const unwanted of expectNotText) {
      const pass = !lowerBody.includes(unwanted.toLowerCase());
      checks.push({ kind: "notText", expect: unwanted, pass });
    }
    for (const sel of expectSelector) {
      const pass = Boolean(await cdp.evaluate(`Boolean(${selectorExpr(sel)})`));
      checks.push({ kind: "selector", expect: sel, pass });
    }
    let screenshotPath = opts.screenshot || null;
    if (screenshotPath) {
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(screenshotPath, Buffer.from(shot.data, "base64"));
      steps.push(`Screenshot -> ${screenshotPath}`);
    }
    const failedChecks = checks.filter((c) => !c.pass);
    const ok = failedChecks.length === 0 && (opts.allowErrors ? true : consoleErrors.length === 0 && networkErrors.length === 0);
    return {
      ok,
      success: ok,
      mode: "cdp-verify",
      url,
      final_url: String(finalUrl || url),
      title: String(title || ""),
      viewport: { width, height },
      steps,
      checks,
      console_errors: [...new Set(consoleErrors)].slice(0, 40),
      network_errors: [...new Set(networkErrors)].slice(0, 40),
      text_excerpt: bodyText.replace(/\s+/g, " ").trim().slice(0, 600),
      screenshot_path: screenshotPath,
      browser: path.basename(browserPath),
      duration_ms: Date.now() - started,
      ran_at: new Date().toISOString(),
    };
  } finally {
    if (cdp) cdp.close();
    try { child.kill(); } catch { /* ignore */ }
    await sleep(200);
    try { fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }); } catch { /* temp profile cleanup is best-effort */ }
  }
}
