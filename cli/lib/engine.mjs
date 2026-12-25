// Engine bridge: runs prompts through the bundled/local OpenCode engine and
// falls back to a deterministic, offline workspace analyst when no engine is
// available or --local is requested.
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "..", "..");
export const CLI_VERSION = "1.0.0";

function whichSync(cmd) {
  const exe = process.platform === "win32" ? "where" : "which";
  const res = spawnSync(exe, [cmd], { encoding: "utf8", windowsHide: true });
  if (res.status !== 0) return null;
  const first = String(res.stdout || "").split(/\r?\n/).map((s) => s.trim()).find(Boolean);
  if (!first) return null;
  // On Windows `where` may return a .cmd shim; keep it for shell-based spawns.
  return first;
}

/** Locate the OpenCode engine: flag -> env -> bundled repo -> installed app -> PATH. */
export function findEngine(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.FUSION_OPENCODE) candidates.push(process.env.FUSION_OPENCODE);
  const names = process.platform === "win32" ? ["opencode.exe", "opencode"] : ["opencode", "opencode.exe"];
  for (const n of names) candidates.push(path.join(REPO_ROOT, "src-tauri", "resources", "opencode", n));
  for (const n of names) {
    candidates.push(path.join(process.cwd(), "src-tauri", "resources", "opencode", n));
    candidates.push(path.join(process.cwd(), "resources", "opencode", n));
  }
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA;
    if (base) {
      for (const n of names) candidates.push(path.join(base, "Ionity Fusion", "resources", "opencode", n));
      for (const n of names) candidates.push(path.join(base, "Programs", "Ionity Fusion", "resources", "opencode", n));
    }
  } else {
    candidates.push("/usr/lib/ionity-fusion/resources/opencode/opencode", "/opt/Ionity Fusion/resources/opencode/opencode");
  }
  for (const c of candidates) {
    if (c && fs.existsSync(c) && fs.statSync(c).isFile()) return { path: c, source: c === explicit ? "flag" : c === process.env.FUSION_OPENCODE ? "env" : "bundled" };
  }
  const fromPath = whichSync("opencode");
  if (fromPath) return { path: fromPath, source: "path" };
  return null;
}

export function normalizeWorkspace(input) {
  const target = path.resolve(input || process.cwd());
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) {
    throw new Error(`Workspace is not a directory: ${target}`);
  }
  return target;
}

function sha256Short(text) {
  // Synchronous, dependency-free content fingerprint for local fallback reports.
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return ((h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0")).slice(0, 12);
}

function walkFiles(root, limit = 220) {
  const out = [];
  const skip = new Set(["node_modules", ".git", "target", "dist", ".next", ".venv", "venv", "__pycache__", ".wrangler", "src-tauri"]);
  const queue = [{ dir: root, rel: "", depth: 0 }];
  while (queue.length && out.length < limit) {
    const { dir, rel, depth } = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (ent.name.startsWith(".") && ent.name !== ".gitignore" && ent.name !== ".github") continue;
      const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth < 2 && !skip.has(ent.name)) queue.push({ dir: abs, rel: childRel, depth: depth + 1 });
      } else if (ent.isFile()) {
        let size = 0;
        try { size = fs.statSync(abs).size; } catch { /* ignore */ }
        out.push({ rel: childRel, size });
        if (out.length >= limit) break;
      }
    }
  }
  return out;
}

function readText(file, max = 12000) {
  try {
    const buf = fs.readFileSync(file);
    if (buf.includes(0)) return "";
    return buf.subarray(0, max).toString("utf8");
  } catch { return ""; }
}

/**
 * Deterministic local workspace answer. Never calls the network; useful in
 * air-gapped environments and as an explicit fallback when the engine fails.
 */
export function localAnalyze(prompt, workspace, { mini = false } = {}) {
  const root = normalizeWorkspace(workspace);
  const files = walkFiles(root);
  const pkgPath = path.join(root, "package.json");
  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")); } catch { /* no package.json */ }
  const readme = ["README.md", "readme.md", "README.txt"].map((n) => path.join(root, n)).find((p) => fs.existsSync(p)) || "";
  const readmeText = readme ? readText(readme, 5000) : "";
  const totalBytes = files.reduce((a, f) => a + f.size, 0);
  const extCounts = {};
  for (const f of files) {
    const ext = path.extname(f.rel).toLowerCase() || "(none)";
    extCounts[ext] = (extCounts[ext] || 0) + 1;
  }
  const topExts = Object.entries(extCounts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([e, n]) => `${e} x${n}`).join(", ");
  const q = String(prompt || "").trim();
  const fingerprint = sha256Short(`${q}\n${files.map((f) => f.rel + f.size).join("|")}`);
  const summary = readmeText
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*/, "").replace(/[`*_>#]/g, "").trim())
    .filter((l) => l && !/^!\[/.test(l) && !/^http/.test(l))
    .slice(0, mini ? 2 : 5)
    .join(" ");
  const listing = files.slice(0, mini ? 6 : 24).map((f) => f.rel).join(", ");
  const headline = `Offline workspace analyst [${fingerprint}]`;
  if (mini) {
    return `${headline}: ${pkg?.name ? `${pkg.name}@${pkg.version || "0.0.0"}` : path.basename(root)} has ${files.length}+ files (${topExts || "no files"}). Asked: "${q.slice(0, 120)}". ${summary.slice(0, 180)}`;
  }
  const lines = [
    `${headline}`,
    "",
    `Workspace: ${root}`,
    `Project: ${pkg?.name ? `${pkg.name}@${pkg.version || "0.0.0"}` : path.basename(root)}`,
    `Files scanned: ${files.length}${files.length >= 220 ? "+" : ""} (${totalBytes} bytes on disk before the 220-file cap)`,
    `File types: ${topExts || "none"}`,
    "",
    `Prompt: ${q || "(empty)"}`,
    "",
    "Findings from local files only (no network, no model call):",
    readmeText ? `- README: ${summary}` : "- No README found at the workspace root.",
    pkg?.scripts ? `- npm scripts: ${Object.keys(pkg.scripts).join(", ")}` : "- No package.json scripts detected.",
    `- Top-level / early files: ${listing || "(none)"}`,
    "",
    "This answer was produced by the deterministic offline fallback. To use a model, run with the OpenCode engine configured:",
    "  fusion run \"<prompt>\" --workspace .            # uses bundled/local opencode engine",
    "",
    "Nothing was sent over the network and no files were modified.",
  ];
  return lines.join("\n");
}

function compactMini(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > 600 ? `${clean.slice(0, 597)}...` : clean;
}

function parseEngineEvents(stdout) {
  const events = [];
  const texts = [];
  let fallback = "";
  for (const raw of String(stdout || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { fallback += raw; continue; }
    events.push(ev);
    if (ev.type === "text" && ev.part?.text) {
      const t = String(ev.part.text).trim();
      if (t && texts[texts.length - 1] !== t) texts.push(t);
    }
  }
  let text = texts.join("\n\n").trim();
  if (!text) text = fallback.trim();
  return { text, events };
}

function isShim(enginePath) {
  return process.platform === "win32" && /\.(cmd|bat)$/i.test(enginePath);
}

function engineArgs({ prompt, model, auto, format = "json", mini }) {
  const args = ["run", "--standalone"];
  if (auto) args.push("--auto");
  if (model) args.push("--model", model);
  args.push("--format", format);
  args.push("--", mini ? `${prompt}\n\nAnswer as compactly as possible (one short paragraph, no preamble).` : prompt);
  return args;
}

function engineEnv() {
  return { ...process.env, OPENCODE_CLIENT: "ionity-fusion-cli", IONITY_FUSION_CLI: CLI_VERSION };
}

/**
 * Run a prompt synchronously. Engine is preferred; deterministic local fallback
 * is used when no engine exists, `local` is true, or the engine fails and
 * `allowFallback` is true (default for `--mini`, false for strict `--engine`).
 */
export function runPrompt({ prompt, workspace, model, mini = false, auto = false, engine, local = false, allowFallback = true, timeoutMs = 180000 }) {
  const started = Date.now();
  const ws = normalizeWorkspace(workspace);
  const q = String(prompt || "").trim();
  if (!q) throw new Error("A prompt is required.");
  const meta = {
    ok: true,
    name: "ionity-fusion",
    version: CLI_VERSION,
    mode: mini ? "mini" : "run",
    workspace: ws,
    prompt: q,
    timestamp: new Date().toISOString(),
  };
  const found = local ? null : findEngine(engine);
  if (!found) {
    const answer = localAnalyze(q, ws, { mini });
    return { ...meta, engine: "local-workspace-analyst", engine_source: local ? "disabled" : "not-found", model: null, answer, tools: [], duration_ms: Date.now() - started };
  }
  const args = engineArgs({ prompt: q, model: model || process.env.FUSION_MODEL || "", auto, mini });
  const res = spawnSync(found.path, args, {
    cwd: ws,
    env: engineEnv(),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
    shell: isShim(found.path),
  });
  if (!res.error && res.status === 0) {
    const { text, events } = parseEngineEvents(res.stdout);
    if (text.trim()) {
      const tools = events
        .filter((e) => e.type === "tool_use")
        .map((e) => ({ tool: e.part?.tool || e.part?.name || "tool", status: e.part?.state?.status || "unknown", title: e.part?.state?.title || "" }));
      const answer = mini ? compactMini(text) : text;
      return { ...meta, engine: "opencode", engine_source: found.source, engine_path: found.path, model: model || process.env.FUSION_MODEL || null, answer, tools, event_count: events.length, duration_ms: Date.now() - started };
    }
  }
  const detail = String(res.stderr || res.error?.message || res.stdout || `exit ${res.status}`).replace(/\s+/g, " ").trim().slice(0, 500);
  if (!allowFallback) {
    throw new Error(`OpenCode engine failed (${detail || "no output"}). Use --local for the offline workspace analyst.`);
  }
  const answer = localAnalyze(q, ws, { mini });
  return {
    ...meta,
    engine: "local-workspace-analyst",
    engine_source: found.source,
    engine_error: detail || "engine returned no text",
    model: null,
    answer,
    tools: [],
    duration_ms: Date.now() - started,
  };
}

/**
 * Streaming variant for `fusion serve`: spawns the engine and emits parsed
 * JSONL events as they arrive, then a final result. Falls back to local text.
 */
export function streamPrompt({ prompt, workspace, model, mini = false, auto = false, engine, local = false, allowFallback = true, timeoutMs = 180000 }, onEvent) {
  const started = Date.now();
  const ws = normalizeWorkspace(workspace);
  const q = String(prompt || "").trim();
  if (!q) return Promise.reject(new Error("A prompt is required."));
  const emit = (ev) => { try { onEvent(ev); } catch { /* client disconnected */ } };
  const found = local ? null : findEngine(engine);
  if (!found) {
    const answer = localAnalyze(q, ws, { mini });
    emit({ type: "text", part: { type: "text", text: answer } });
    return Promise.resolve({ ok: true, engine: "local-workspace-analyst", engine_source: local ? "disabled" : "not-found", model: null, answer, tools: [], workspace: ws, duration_ms: Date.now() - started });
  }
  return new Promise((resolve) => {
    const args = engineArgs({ prompt: q, model: model || process.env.FUSION_MODEL || "", auto, mini });
    let child;
    try {
      child = spawn(found.path, args, { cwd: ws, env: engineEnv(), windowsHide: true, shell: isShim(found.path) });
    } catch (err) {
      const answer = localAnalyze(q, ws, { mini });
      emit({ type: "text", part: { type: "text", text: answer } });
      return resolve({ ok: true, engine: "local-workspace-analyst", engine_error: String(err), model: null, answer, tools: [], workspace: ws, duration_ms: Date.now() - started });
    }
    let buf = "";
    let stderr = "";
    const texts = [];
    const tools = [];
    let sawText = false;
    const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, timeoutMs);
    const handleLine = (raw) => {
      const line = raw.trim();
      if (!line) return;
      let ev;
      try { ev = JSON.parse(line); } catch { return; }
      emit(ev);
      if (ev.type === "text" && ev.part?.text) {
        const t = String(ev.part.text);
        if (t.trim()) { sawText = true; texts.push(t.trim()); }
      } else if (ev.type === "tool_use") {
        tools.push({ tool: ev.part?.tool || ev.part?.name || "tool", status: ev.part?.state?.status || "unknown", title: ev.part?.state?.title || "" });
      }
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n")) !== -1) { handleLine(buf.slice(0, idx)); buf = buf.slice(idx + 1); }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; if (stderr.length > 16000) stderr = stderr.slice(-8000); });
    child.on("error", (err) => { stderr += ` ${err.message}`; });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (buf.trim()) handleLine(buf);
      const text = texts.join("\n\n").trim();
      if (code === 0 && sawText && text) {
        const answer = mini ? compactMini(text) : text;
        return resolve({ ok: true, engine: "opencode", engine_source: found.source, engine_path: found.path, model: model || process.env.FUSION_MODEL || null, answer, tools, workspace: ws, duration_ms: Date.now() - started });
      }
      if (!allowFallback) {
        return resolve({ ok: false, engine: "opencode", error: `OpenCode engine failed (exit ${code}). ${stderr.slice(-500)}`, workspace: ws, duration_ms: Date.now() - started });
      }
      const answer = localAnalyze(q, ws, { mini });
      const engineError = (stderr || `exit ${code}`).replace(/\s+/g, " ").trim().slice(0, 500);
      emit({ type: "fallback", engine: "local-workspace-analyst", reason: engineError });
      resolve({ ok: true, engine: "local-workspace-analyst", engine_source: found.source, engine_error: engineError, model: null, answer, tools: [], workspace: ws, duration_ms: Date.now() - started });
    });
  });
}

export function homeDir() {
  return os.homedir();
}
