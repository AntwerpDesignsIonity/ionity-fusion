#!/usr/bin/env node
// Ionity Fusion CLI - fusion run / fusion --mini / fusion plan / fusion serve / fusion verify.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { CLI_VERSION, findEngine, runPrompt } from "../lib/engine.mjs";
import { getPlan } from "../lib/planner.mjs";
import { startServer } from "../lib/server.mjs";
import { verifyWithCdp } from "../lib/cdp.mjs";
import { addRoadmapItem, ensureRoadmap, FOLDER_BRAND, pushRoadmap, readRoadmap, recallRoadmap, ROADMAP_FILE, roadmapPath } from "../lib/roadmap.mjs";
import { formatVersionRegistry, loadVersionRegistry, readChangelog } from "../lib/versions.mjs";

const HELP = `Ionity Fusion CLI v${CLI_VERSION} - governed, local-first agentic development
Ionity-Neuro-Technology INT + ai.ionity folder system

USAGE
  fusion run "<prompt>" [options]          Headless governed run on the OpenCode engine
  fusion --mini ["<prompt>"]               Compact output (pipes, scripts, quick checks)
  fusion plan "<intent>" [--remote]        Ionity-Neuro-Technology INT plan (route + GAT-lite graph attention)
  fusion int "<intent>" [--remote]         Alias for fusion plan (INT branding)
  fusion roadmap [--add <title>] [--push|--recall]  Top-level roadmap.ionity + ai.ionity server memory (MCP)
  fusion serve [--port 8791]               Local HTTP + NDJSON streaming + WebSocket API
  fusion verify --url <url> [options]      CDP browser-agent verify loop with proof screenshot
  fusion versions [--json]                 Versions for Ionity domains, subdomains, MCP endpoints & components
  fusion changelog [domain]                Read the repo changelog (root CHANGELOG.md or a domain's changelog)

RUN OPTIONS
  -w, --workspace <dir>     Workspace folder (default: current directory)
  -m, --model <provider/model>  Model override for the OpenCode engine (or FUSION_MODEL)
      --engine <path>       Explicit opencode executable (or FUSION_OPENCODE)
      --auto                Auto-approve engine tools (use only in trusted workspaces)
      --local               Skip the engine; deterministic offline workspace analysis
      --strict              Fail instead of falling back to local analysis if the engine fails
      --json                Machine-readable JSON result
      --mini                Compact one-paragraph answer

INT PLAN OPTIONS (fusion plan / fusion int)
      --remote              Call https://ai.ionity.co.za/api/neumathway/plan instead of local engine
      --nodes <json>        JSON array of graph nodes (or @file.json)
      --relations <json>    JSON array of relations (or @file.json)
      --json                Pretty JSON (default)

SERVE OPTIONS
      --port <n>            Port (default 8791, or FUSION_PORT)
      --host <addr>         Bind host (default 127.0.0.1; loopback recommended)
      --token <token>       Require Authorization: Bearer <token> (or FUSION_SERVER_TOKEN)

VERIFY OPTIONS
      --url <url>           Page to verify (http/https)
      --actions <json|@file> JSON array of actions: click, fill, press, wait, waitFor, eval, screenshot
      --expect <text>       Body text must contain (repeatable, case-insensitive)
      --expect-not <text>   Body text must not contain (repeatable)
      --expect-selector <css>  Selector must exist at the end (repeatable)
      --screenshot <file>   Save proof PNG
      --size <WxH>          Viewport (default 1366x900)
      --allow-errors        Do not fail on console/network errors
      --browser <path>      Chromium/Edge/Chrome executable (or CHROME_PATH)
      --json                Machine-readable JSON (default when piped)

ENVIRONMENT
  FUSION_OPENCODE, FUSION_MODEL, FUSION_ENDPOINT (forward run to a running server),
  FUSION_SERVER_TOKEN, CHROME_PATH

EXAMPLES
  fusion run "Harden the APK release pipeline" --workspace . --json
  fusion --mini "Summarise this repository"
  fusion plan "build RAG over this folder and zip the docs"
  fusion serve --port 8791
  fusion roadmap --push --workspace .
  fusion verify --url https://ai.ionity.co.za/ --expect "Agentic Coding" --screenshot proof.png --json

ROADMAP OPTIONS (ai.ionity folder system)
  --add <title>         Add/update an item in the top-level roadmap.ionity
  --status <s>          planned | in_progress | done | blocked | parked
  --phase <p>           now | next | later | done
  --notes <text>        Item notes
  --push                Push roadmap.ionity to server-side ai.ionity memory + MCP
  --recall              Recall/merge the server-side roadmap into the local top-level file
  --key <workspace_key> Capability key (defaults to the key in roadmap.ionity)
  --api-base <url>      Override https://ai.ionity.co.za

Docs: https://ai.ionity.co.za/cli.html and /neuro-technology   MIT core (c) Ionity Global (Pty) Ltd
`;

const KNOWN_COMMANDS = new Set(["run", "serve", "plan", "int", "roadmap", "verify", "versions", "changelog", "help", "version", "mini"]);

function parseArgs(argv) {
  const flags = { _: [], expectText: [], expectNotText: [], expectSelector: [] };
  const multi = new Set(["expect", "expect-not", "expect-selector"]);
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (raw === "--") { flags._.push(...argv.slice(i + 1)); break; }
    if (!raw.startsWith("-") || raw === "-") { flags._.push(raw); continue; }
    if (raw === "-h") { flags.help = true; continue; }
    if (raw === "-w" || raw === "-m") {
      flags[raw === "-w" ? "workspace" : "model"] = argv[++i];
      continue;
    }
    if (!raw.startsWith("--")) { flags._.push(raw); continue; }
    const eq = raw.indexOf("=");
    const key = (eq === -1 ? raw.slice(2) : raw.slice(2, eq)).toLowerCase();
    let value = eq === -1 ? undefined : raw.slice(eq + 1);
    const boolKeys = new Set(["json", "mini", "help", "version", "remote", "local", "strict", "auto", "allow-errors", "no-color", "push", "recall"]);
    if (boolKeys.has(key)) {
      if (value === undefined) flags[key] = true;
      else flags[key] = !/^(0|false|no)$/i.test(value);
      continue;
    }
    if (value === undefined) value = argv[++i];
    if (multi.has(key)) {
      const target = key === "expect" ? flags.expectText : key === "expect-not" ? flags.expectNotText : flags.expectSelector;
      target.push(value);
    } else {
      flags[key] = value;
    }
  }
  return flags;
}

function readJsonArg(value, label) {
  if (!value) return undefined;
  try {
    const raw = String(value).trim();
    return JSON.parse(raw.startsWith("@") ? fs.readFileSync(raw.slice(1), "utf8") : raw);
  } catch (err) {
    throw new Error(`Invalid ${label} JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function printJson(data) { process.stdout.write(`${JSON.stringify(data, null, 2)}\n`); }

async function readStdin() {
  if (process.stdin.isTTY) return "";
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data.trim();
}

async function cmdRun(positionals, flags, { mini = false } = {}) {
  let prompt = positionals.join(" ").trim();
  if (!prompt) prompt = await readStdin();
  if (!prompt) {
    if (mini && process.stdin.isTTY) return miniRepl(flags);
    throw new Error("A prompt is required. Try: fusion run \"Summarise this repository\"");
  }
  // Optional forwarding to a running `fusion serve` instance.
  if (process.env.FUSION_ENDPOINT && !flags.local) {
    const endpoint = process.env.FUSION_ENDPOINT.replace(/\/+$/, "");
    const headers = { "content-type": "application/json" };
    if (process.env.FUSION_SERVER_TOKEN) headers.authorization = `Bearer ${process.env.FUSION_SERVER_TOKEN}`;
    const res = await fetch(`${endpoint}/v1/run`, {
      method: "POST",
      headers,
      body: JSON.stringify({ prompt, workspace: flags.workspace || process.cwd(), model: flags.model, mini: mini || flags.mini, auto: Boolean(flags.auto), local: Boolean(flags.local) }),
    });
    const data = await res.json();
    if (!res.ok || data.ok === false) throw new Error(data.error || `Fusion endpoint returned HTTP ${res.status}`);
    if (flags.json) return printJson(data);
    process.stdout.write(`${data.answer || ""}\n`);
    return undefined;
  }
  const result = runPrompt({
    prompt,
    workspace: flags.workspace || process.cwd(),
    model: flags.model,
    mini: mini || Boolean(flags.mini),
    auto: Boolean(flags.auto),
    engine: flags.engine,
    local: Boolean(flags.local),
    allowFallback: !flags.strict,
  });
  if (flags.json) return printJson(result);
  process.stdout.write(`${result.answer || ""}\n`);
  return undefined;
}

async function miniRepl(flags) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: "fusion> " });
  process.stdout.write(`Ionity Fusion mini (${findEngine(flags.engine) ? "OpenCode engine" : "offline workspace analyst"}). Ctrl+C to exit.\n`);
  rl.prompt();
  for await (const line of rl) {
    const q = line.trim();
    if (q) {
      try {
        const result = runPrompt({ prompt: q, workspace: flags.workspace || process.cwd(), model: flags.model, mini: true, engine: flags.engine, local: Boolean(flags.local), allowFallback: true });
        process.stdout.write(`${result.answer}\n`);
      } catch (err) {
        process.stdout.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
      }
    }
    rl.prompt();
  }
  return undefined;
}

async function cmdPlan(positionals, flags) {
  const query = positionals.join(" ").trim() || (await readStdin());
  if (!query) throw new Error("A plan query is required. Try: fusion int \"build RAG over this folder\"");
  const nodes = readJsonArg(flags.nodes, "nodes") || [];
  const relations = readJsonArg(flags.relations, "relations") || [];
  const plan = await getPlan({ query, nodes, relations }, { remote: Boolean(flags.remote) });
  if (flags.json || process.stdout.isTTY) return printJson(plan);
  printJson(plan);
  return undefined;
}

async function cmdServe(flags) {
  const port = Number(flags.port || process.env.FUSION_PORT || 8791);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port must be an integer between 0 and 65535.");
  const host = flags.host || "127.0.0.1";
  const token = flags.token || process.env.FUSION_SERVER_TOKEN || "";
  const started = await startServer({ host, port, token });
  const engine = findEngine(flags.engine);
  process.stdout.write(`Ionity Fusion server v${CLI_VERSION} listening on ${started.url}\n`);
  process.stdout.write(`  Engine: ${engine ? `${engine.source} (${engine.path})` : "not found - deterministic workspace analyst fallback"}\n`);
  process.stdout.write(`  Endpoints: GET /health | POST /v1/plan | POST /v1/run | POST /v1/run/stream (NDJSON) | WS /v1/ws\n`);
  process.stdout.write(`  Auth: ${token ? "Bearer token required" : "none (keep loopback binding)"}\n`);
  await new Promise((resolve) => {
    const stop = () => { started.server.close(() => resolve()); setTimeout(() => resolve(), 1500).unref(); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  return undefined;
}

async function cmdRoadmap(positionals, flags) {
  const ws = path.resolve(flags.workspace || process.cwd());
  const apiBase = flags["api-base"];
  if (flags.push) {
    const res = await pushRoadmap(ws, { apiBase, key: flags.key });
    return printJson(res);
  }
  if (flags.recall) {
    const doc = readRoadmap(ws);
    const key = flags.key || (doc && doc.workspace_key);
    if (!key) throw new Error("No local roadmap.ionity with a workspace_key found. Push once or pass --key <workspace_key>.");
    const res = await recallRoadmap(ws, { apiBase, key });
    return printJson(res);
  }
  let doc = ensureRoadmap(ws);
  const additions = [];
  if (flags.add) additions.push(String(flags.add));
  if (positionals.length) additions.push(positionals.join(" "));
  for (const title of additions) {
    let tags = [];
    if (flags.tags) { try { tags = JSON.parse(String(flags.tags).startsWith("@") ? fs.readFileSync(String(flags.tags).slice(1), "utf8") : String(flags.tags)); } catch { tags = String(flags.tags).split(",").map((t) => t.trim()).filter(Boolean); } }
    doc = addRoadmapItem(ws, title, { status: flags.status, phase: flags.phase, notes: flags.notes || "", tags });
  }
  const result = {
    ok: true,
    brand: FOLDER_BRAND,
    folder_system: "ai.ionity folder system (top-level roadmap.ionity + append-only .ionity.ai memory)",
    file: ROADMAP_FILE,
    path: roadmapPath(ws),
    workspace_key: doc.workspace_key,
    name: doc.name,
    updated_at: doc.updated_at,
    server_synced_at: doc.server_synced_at || null,
    item_count: doc.items.length,
    items: doc.items,
    next: { push: `fusion roadmap push --workspace "${ws}"`, mcp: "https://ai.ionity.co.za/api/roadmap/mcp", recall: `https://ai.ionity.co.za/api/roadmap/recall?key=${doc.workspace_key}` },
  };
  return printJson(result);
}

async function cmdVerify(flags) {
  if (!flags.url) throw new Error("verify requires --url <http(s)://...>.");
  const actions = flags.actions ? readJsonArg(flags.actions, "actions") : [];
  const [w, h] = String(flags.size || "1366x900").toLowerCase().split("x").map(Number);
  const result = await verifyWithCdp({
    url: flags.url,
    actions,
    screenshot: flags.screenshot,
    expectText: flags.expectText,
    expectNotText: flags.expectNotText,
    expectSelector: flags.expectSelector,
    allowErrors: Boolean(flags["allow-errors"]),
    width: w || 1366,
    height: h || 900,
    browser: flags.browser,
  });
  if (flags.json || !process.stdout.isTTY) printJson(result);
  else {
    process.stdout.write(`${result.ok ? "PASS" : "FAIL"} ${result.final_url} - "${result.title}" (${result.duration_ms}ms)\n`);
    for (const c of result.checks) process.stdout.write(`  [${c.pass ? "ok" : "FAIL"}] ${c.kind}: ${c.expect}\n`);
    if (result.console_errors.length) process.stdout.write(`  console errors: ${result.console_errors.join(" | ")}\n`);
    if (result.network_errors.length) process.stdout.write(`  network errors: ${result.network_errors.join(" | ")}\n`);
    if (result.screenshot_path) process.stdout.write(`  screenshot: ${result.screenshot_path}\n`);
  }
  if (!result.ok) process.exitCode = 1;
  return undefined;
}

async function cmdVersions(flags) {
  const registry = loadVersionRegistry();
  if (flags.json) return process.stdout.write(JSON.stringify(registry, null, 2) + "\n");
  return process.stdout.write(formatVersionRegistry(registry) + "\n");
}

async function cmdChangelog(positionals, flags) {
  const query = (positionals || []).join(" ").trim();
  const entry = readChangelog(query);
  if (flags.json) {
    return process.stdout.write(JSON.stringify({ title: entry.title, file: entry.file, domain: entry.domain, content: entry.text }, null, 2) + "\n");
  }
  return process.stdout.write(`${entry.title}\n${entry.file}\n\n${entry.text}\n`);
}

async function main() {
  const argv = process.argv.slice(2);
  const flags = parseArgs(argv);
  if (flags.version) { process.stdout.write(`${CLI_VERSION}\n`); return; }
  if (flags.help || argv.length === 0) {
    if (argv.length === 0) process.stdout.write(HELP);
    else process.stdout.write(HELP);
    return;
  }
  const [first, ...rest] = flags._;
  let command;
  let positionals;
  if (first && KNOWN_COMMANDS.has(first)) {
    command = first === "help" ? "help" : first === "version" ? "version" : first;
    positionals = rest;
  } else if (flags.mini) {
    command = "run";
    positionals = flags._;
  } else if (first && !first.startsWith("-")) {
    // Bare prompt: `fusion "summarise this repo"` behaves like `fusion run`.
    command = "run";
    positionals = flags._;
    if (!flags.mini) flags.mini = false;
  } else {
    throw new Error(`Unknown command '${first || ""}'. Run 'fusion --help'.`);
  }
  if (command === "help") { process.stdout.write(HELP); return; }
  if (command === "version") { process.stdout.write(`${CLI_VERSION}\n`); return; }
  if (command === "run") return cmdRun(positionals, flags);
  if (command === "mini") return cmdRun(positionals, flags, { mini: true });
  if (command === "plan" || command === "int") return cmdPlan(positionals, flags);
  if (command === "roadmap") return cmdRoadmap(positionals, flags);
  if (command === "serve") return cmdServe(flags);
  if (command === "verify") return cmdVerify(flags);
  if (command === "versions") return cmdVersions(flags);
  if (command === "changelog") return cmdChangelog(positionals, flags);
  throw new Error(`Unknown command '${command}'.`);
}

main().catch((err) => {
  process.stderr.write(`fusion: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
