// Ionity Fusion - VS Code extension (first-class IDE client).
// Works with the installed `fusion` CLI entry (cli/bin/fusion.mjs) or a running
// local `fusion serve` API. Includes an agent webview, selection explain,
// inline diff review with an explicit Apply/Reject approval gate, CDP page
// verification and local server health.
const vscode = require("vscode");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

let output;
let panel;

function cfg() {
  return vscode.workspace.getConfiguration("ionityFusion");
}

function workspaceRoot() {
  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
    if (folder) return folder.uri.fsPath;
  }
  const folders = vscode.workspace.workspaceFolders;
  return folders && folders.length ? folders[0].uri.fsPath : process.cwd();
}

function resolveCliEntry() {
  const explicit = String(cfg().get("cliEntry") || process.env.FUSION_CLI_ENTRY || "").trim();
  if (explicit && fs.existsSync(explicit)) return explicit;
  const candidates = [];
  for (const folder of vscode.workspace.workspaceFolders || []) candidates.push(path.join(folder.uri.fsPath, "cli", "bin", "fusion.mjs"));
  // VSIX layout bundles cli/ next to the extension/ folder.
  candidates.push(path.join(__dirname, "..", "cli", "bin", "fusion.mjs"));
  // The developer build often opens this repository or a parent workspace.
  candidates.push(path.join(__dirname, "..", "..", "cli", "bin", "fusion.mjs"));
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch { /* ignore */ }
  }
  return null;
}

function endpoint() {
  return String(cfg().get("endpoint") || process.env.FUSION_ENDPOINT || "http://127.0.0.1:8791").replace(/\/+$/, "");
}

function serverToken() {
  return String(cfg().get("token") || process.env.FUSION_SERVER_TOKEN || "");
}

function runCli(args, cwd, timeoutMs = 240000) {
  const entry = resolveCliEntry();
  if (!entry) return Promise.reject(new Error("Fusion CLI entry not found. Set ionityFusion.cliEntry to <repo>/cli/bin/fusion.mjs or install the fusion CLI."));
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [entry, ...args], { cwd: cwd || workspaceRoot(), timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return reject(new Error(String(stderr || err.message || err).trim().slice(0, 900)));
      try { resolve(JSON.parse(String(stdout).trim())); } catch { resolve({ ok: true, answer: String(stdout).trim() }); }
    });
  });
}

function serverRequest(method, pathname, payload, timeoutMs = 240000) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(endpoint() + pathname); } catch { return reject(new Error("Invalid ionityFusion.endpoint.")); }
    const lib = url.protocol === "https:" ? https : http;
    const body = payload === undefined ? null : Buffer.from(JSON.stringify(payload));
    const headers = { accept: "application/json" };
    if (body) { headers["content-type"] = "application/json"; headers["content-length"] = body.length; }
    if (serverToken()) headers.authorization = `Bearer ${serverToken()}`;
    const req = lib.request(url, { method, headers, timeout: timeoutMs }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { data += c; });
      res.on("end", () => {
        let parsed;
        try { parsed = data ? JSON.parse(data) : {}; } catch { parsed = { error: data.slice(0, 400) }; }
        if (res.statusCode >= 400) return reject(new Error(parsed.error || `Fusion server HTTP ${res.statusCode}`));
        resolve(parsed);
      });
    });
    req.on("timeout", () => { req.destroy(new Error("Fusion server request timed out.")); });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

/** Run a prompt through the CLI, or fall back to a running `fusion serve`. */
async function runFusion({ prompt, agent = false, mini = false, model = "" }) {
  const cwd = workspaceRoot();
  const args = ["run", prompt, "--workspace", cwd, "--json"];
  if (mini) args.push("--mini");
  const chosenModel = String(model || cfg().get("model") || "").trim();
  if (chosenModel) args.push("--model", chosenModel);
  if (agent || cfg().get("autoApprove")) args.push("--auto");
  if (resolveCliEntry()) {
    const res = await runCli(args, cwd);
    if (res && res.ok === false) throw new Error(res.error || "Fusion run failed.");
    return res;
  }
  const res = await serverRequest("POST", "/v1/run", { prompt, workspace: cwd, mini, auto: agent || Boolean(cfg().get("autoApprove")), model: chosenModel || undefined });
  if (res.ok === false) throw new Error(res.error || "Fusion run failed.");
  return res;
}

function stripFences(text) {
  const raw = String(text || "").trim();
  const m = raw.match(/^```[a-zA-Z0-9_+.-]*\r?\n([\s\S]*?)\r?\n```\s*$/);
  return m ? m[1] : raw;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------------------------------------------------------------------------
// Local FIM inline completions (Tab to accept ghost text; LSP comes from VS Code)
// ---------------------------------------------------------------------------
function isLocalEndpoint(value) {
  try {
    const u = new URL(value);
    return /^https?:$/.test(u.protocol) && ["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"].includes(u.hostname);
  } catch { return false; }
}

function requestLocalFim({ prefix, suffix, language }) {
  return new Promise((resolve) => {
    const model = String(cfg().get("fimModel") || "").trim();
    const endpoint = String(cfg().get("fimEndpoint") || "http://127.0.0.1:11434").replace(/\/+$/, "");
    const style = String(cfg().get("fimStyle") || "ollama").toLowerCase();
    if (!model || !isLocalEndpoint(endpoint)) return resolve({ ok: false, completion: "", error: "no local FIM model configured" });
    let url;
    if (style === "ollama") {
      url = /\/api\/generate$/i.test(endpoint) ? endpoint : `${endpoint}/api/generate`;
    } else {
      url = /\/completions$/i.test(endpoint) ? endpoint : /\/v1$/i.test(endpoint) ? `${endpoint}/completions` : `${endpoint}/v1/completions`;
    }
    const payload = style === "ollama"
      ? { model, prompt: prefix, suffix, stream: false, options: { temperature: 0.1, num_predict: 96 } }
      : { model, prompt: prefix, suffix, max_tokens: 96, temperature: 0.1, stream: false };
    const body = Buffer.from(JSON.stringify(payload));
    const lib = url.startsWith("https:") ? https : http;
    const req = lib.request(url, { method: "POST", headers: { "content-type": "application/json", "content-length": body.length, "user-agent": "ionity-fusion-vscode/1.0.0" }, timeout: 9000 }, (res) => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (c) => { raw += c; });
      res.on("end", () => {
        if (res.statusCode >= 400) return resolve({ ok: false, completion: "", error: `local FIM HTTP ${res.statusCode}` });
        try {
          const data = JSON.parse(raw);
          const rawText = style === "ollama" ? (data.response ?? data.message?.content ?? "") : (data.choices?.[0]?.text ?? data.choices?.[0]?.message?.content ?? "");
          const completion = String(rawText).replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n+$/, "").slice(0, 4000);
          resolve({ ok: Boolean(completion), completion, model, language });
        } catch { resolve({ ok: false, completion: "", error: "invalid local FIM JSON" }); }
      });
    });
    req.on("timeout", () => { req.destroy(new Error("local FIM timeout")); });
    req.on("error", (err) => resolve({ ok: false, completion: "", error: err instanceof Error ? err.message : String(err) }));
    req.write(body);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Agent panel
// ---------------------------------------------------------------------------
class FusionPanel {
  static show(context) {
    const column = vscode.window.activeTextEditor ? vscode.ViewColumn.Beside : vscode.ViewColumn.One;
    if (panel) { panel.reveal(column); return; }
    panel = new FusionPanel(context, column);
  }
  constructor(context, column) {
    this.context = context;
    this.panel = vscode.window.createWebviewPanel("ionityFusion.agent", "Ionity Fusion", column, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [context.extensionUri] });
    this.panel.iconPath = vscode.Uri.joinPath(context.extensionUri, "icon.png");
    this.panel.webview.html = this.html();
    this.panel.onDidDispose(() => { panel = undefined; });
    this.panel.webview.onDidReceiveMessage(async (msg) => {
      if (!msg || msg.type !== "run") return;
      const prompt = String(msg.prompt || "").trim();
      if (!prompt) return;
      this.post({ type: "status", text: msg.agent ? "Agent running in workspace..." : "Main AI thinking..." });
      try {
        const res = await runFusion({ prompt, agent: Boolean(msg.agent), model: String(msg.model || "") });
        this.post({ type: "result", answer: String(res.answer || ""), engine: res.engine || "", engineSource: res.engine_source || "", model: res.model || "", tools: res.tools || [], durationMs: res.duration_ms || 0, workspace: res.workspace || workspaceRoot() });
        output.appendLine(`[${new Date().toISOString()}] ${msg.agent ? "agent" : "ask"} via ${res.engine || "?"} (${res.duration_ms || 0}ms): ${prompt.slice(0, 140)}`);
      } catch (err) {
        this.post({ type: "error", text: err instanceof Error ? err.message : String(err) });
      }
    });
  }
  post(message) { this.panel.webview.postMessage(message); }
  html() {
    const nonce = crypto.randomBytes(16).toString("base64");
    const ws = escapeHtml(path.basename(workspaceRoot()));
    const cfgModel = escapeHtml(String(cfg().get("model") || ""));
    const csp = `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="${csp}" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Ionity Fusion</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 0; font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); background: var(--vscode-sideBar-background, transparent); }
  .shell { display: flex; flex-direction: column; min-height: 100vh; max-width: 920px; margin: 0 auto; padding: 14px 16px 18px; box-sizing: border-box; gap: 10px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .brand { font-weight: 700; letter-spacing: -0.02em; font-size: 15px; }
  .brand span { color: var(--vscode-textLink-foreground); }
  .meta { font-size: 11px; opacity: .72; font-family: var(--vscode-editor-font-family); }
  .card { border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.3)); border-radius: 10px; padding: 10px 12px; background: var(--vscode-editor-background); }
  .hint { font-size: 12px; opacity: .78; line-height: 1.5; }
  textarea { width: 100%; box-sizing: border-box; min-height: 110px; resize: vertical; border-radius: 8px; padding: 10px 11px; font: inherit; line-height: 1.5; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, rgba(128,128,128,.4)); outline: none; }
  textarea:focus { border-color: var(--vscode-focusBorder); }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
  .grow { flex: 1; }
  button { font: inherit; font-weight: 600; border-radius: 7px; padding: 6px 12px; cursor: pointer; border: 1px solid transparent; color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button:disabled { opacity: .55; cursor: default; }
  input[type=text] { font: inherit; padding: 5px 8px; border-radius: 6px; border: 1px solid var(--vscode-input-border, rgba(128,128,128,.4)); background: var(--vscode-input-background); color: var(--vscode-input-foreground); min-width: 0; flex: 1; }
  label.check { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; cursor: pointer; }
  .out { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.58; font-size: 13px; min-height: 80px; }
  .out:empty::before { content: "Ask about this workspace, or switch on Agent to let it edit and verify."; opacity: .55; }
  .status { font-size: 11.5px; opacity: .8; min-height: 16px; font-family: var(--vscode-editor-font-family); }
  .err { color: var(--vscode-errorForeground); }
  .tools { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .chip { font-size: 10.5px; font-family: var(--vscode-editor-font-family); padding: 2px 7px; border-radius: 99px; border: 1px solid var(--vscode-panel-border, rgba(128,128,128,.35)); opacity: .85; }
</style></head>
<body><div class="shell">
  <header><div class="brand">Ionity <span>Fusion</span></div><div class="meta">workspace: ${ws || "none"}</div></header>
  <div class="card">
    <textarea id="prompt" placeholder="Ask Main AI, or switch on Agent to edit, run tests and verify..." spellcheck="false"></textarea>
    <div class="row">
      <label class="check" title="Agent can edit files and run tools in the workspace (passes --auto to the engine)"><input type="checkbox" id="agent" /> Agent (edit + verify)</label>
      <input type="text" id="model" placeholder="Model override (optional)" value="${cfgModel}" />
      <span class="grow"></span>
      <button id="clear" class="secondary" type="button">Clear</button>
      <button id="send" type="button">Send</button>
    </div>
  </div>
  <div class="card"><div id="out" class="out"></div><div id="tools" class="tools"></div></div>
  <div id="status" class="status"></div>
  <div class="hint">Runs through the local Fusion CLI or <code>fusion serve</code>. Review proposed edits in the diff before applying. Selection commands: <b>Explain Selection</b>, <b>Propose Patch (diff review)</b>; page checks: <b>Verify Page (CDP)</b>.</div>
</div>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const out = $("out"), status = $("status"), tools = $("tools"), send = $("send"), promptEl = $("prompt");
  let busy = false;
  function setBusy(v) { busy = v; send.disabled = v; send.textContent = v ? "Running..." : "Send"; }
  function submit() {
    const prompt = promptEl.value.trim();
    if (!prompt || busy) return;
    vscode.postMessage({ type: "run", prompt, agent: $("agent").checked, model: $("model").value.trim() });
  }
  send.addEventListener("click", submit);
  promptEl.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); submit(); } });
  $("clear").addEventListener("click", () => { promptEl.value = ""; out.textContent = ""; tools.textContent = ""; status.textContent = ""; status.className = "status"; promptEl.focus(); });
  window.addEventListener("message", (event) => {
    const m = event.data || {};
    if (m.type === "status") { setBusy(true); status.className = "status"; status.textContent = m.text; }
    else if (m.type === "result") {
      setBusy(false); out.textContent = m.answer || "(no text)";
      status.className = "status"; status.textContent = [m.engine, m.engineSource, m.model, m.durationMs ? (m.durationMs + "ms") : ""].filter(Boolean).join(" · ");
      tools.textContent = "";
      for (const t of (m.tools || [])) { const el = document.createElement("span"); el.className = "chip"; el.textContent = (t.tool || "tool") + (t.status ? " · " + t.status : ""); tools.appendChild(el); }
    } else if (m.type === "error") { setBusy(false); status.className = "status err"; status.textContent = m.text; }
  });
  promptEl.focus();
</script></body></html>`;
  }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
async function cmdRunPrompt() {
  const prompt = await vscode.window.showInputBox({ title: "Ionity Fusion - Run prompt", placeHolder: "e.g. Explain the release workflow in this repository", ignoreFocusOut: true });
  if (!prompt) return;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Ionity Fusion: running prompt..." }, async () => {
    try {
      const res = await runFusion({ prompt, mini: true });
      output.show(true);
      output.appendLine(`\n=== fusion run (${res.engine || "engine"}) ===\n${res.answer || ""}\n`);
    } catch (err) { vscode.window.showErrorMessage(`Ionity Fusion: ${err instanceof Error ? err.message : String(err)}`); }
  });
}

async function cmdExplainSelection() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return vscode.window.showWarningMessage("Open a file and select code to explain.");
  const selection = editor.document.getText(editor.selection);
  if (!selection.trim()) return vscode.window.showWarningMessage("Select some code first.");
  const rel = vscode.workspace.asRelativePath(editor.document.uri);
  const prompt = `Explain the following selection from ${rel}. Be concise: purpose, control/data flow, risks or bugs, and one concrete improvement if relevant. Do not modify files.\n\n\`\`\`${editor.document.languageId}\n${selection.slice(0, 12000)}\n\`\`\``;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Ionity Fusion: explaining selection..." }, async () => {
    try {
      const res = await runFusion({ prompt });
      output.show(true);
      output.appendLine(`\n=== Explain selection · ${rel} (${res.engine || "engine"}) ===\n${res.answer || ""}\n`);
      const doc = await vscode.workspace.openTextDocument({ language: "markdown", content: `# Explanation · \`${rel}\`\n\n${res.answer || ""}\n` });
      await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.Beside, preview: true });
    } catch (err) { vscode.window.showErrorMessage(`Ionity Fusion: ${err instanceof Error ? err.message : String(err)}`); }
  });
}

async function cmdProposePatch(context) {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return vscode.window.showWarningMessage("Open a file and select code to patch.");
  const original = editor.document.getText(editor.selection);
  if (!original.trim()) return vscode.window.showWarningMessage("Select some code first.");
  const instruction = await vscode.window.showInputBox({ title: "Ionity Fusion - Propose patch (diff review)", prompt: "Describe the change for the selected code", placeHolder: "e.g. Add error handling and input validation", ignoreFocusOut: true });
  if (!instruction) return;
  const language = editor.document.languageId;
  const prompt = `You are editing selected code inside ${vscode.workspace.asRelativePath(editor.document.uri)}. Rewrite ONLY the selected code to satisfy this instruction: ${instruction}\n\nRules: preserve behaviour unrelated to the instruction; return ONLY the complete replacement code for the selection, with no markdown fences and no explanation.\n\nSelected code:\n${original}`;
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Ionity Fusion: drafting proposed edit..." }, async () => {
    try {
      const res = await runFusion({ prompt });
      const replacement = stripFences(res.answer || "");
      if (!replacement.trim()) throw new Error("The AI returned no replacement code.");
      if (replacement.trim() === original.trim()) { vscode.window.showInformationMessage("Ionity Fusion: the proposal is identical to the selection - nothing to apply."); return; }
      const dir = vscode.Uri.joinPath(context.globalStorageUri, "proposals");
      await vscode.workspace.fs.createDirectory(dir);
      const ext = (editor.document.uri.path.match(/\.[A-Za-z0-9]+$/) || [".txt"])[0];
      const stamp = Date.now();
      const origUri = vscode.Uri.joinPath(dir, `original-${stamp}${ext}`);
      const propUri = vscode.Uri.joinPath(dir, `proposed-${stamp}${ext}`);
      await vscode.workspace.fs.writeFile(origUri, Buffer.from(original, "utf8"));
      await vscode.workspace.fs.writeFile(propUri, Buffer.from(replacement, "utf8"));
      await vscode.commands.executeCommand("vscode.diff", origUri, propUri, `Fusion proposed edit · review before applying (${language})`, { preview: true });
      const choice = await vscode.window.showInformationMessage(
        "Apply the AI-proposed edit to your selection?",
        { modal: true, detail: `File: ${vscode.workspace.asRelativePath(editor.document.uri)}\nSelection: ${original.length} chars -> ${replacement.length} chars\n\nReview the diff first. Nothing is changed until you choose Apply. (${res.engine || "engine"})` },
        "Apply",
        "Reject"
      );
      if (choice !== "Apply") { output.appendLine(`[patch] Rejected proposal for ${vscode.workspace.asRelativePath(editor.document.uri)}`); return; }
      const current = editor.document.getText(editor.selection);
      if (current !== original) {
        const overwrite = await vscode.window.showWarningMessage("The selection changed while the diff was open. Replace the current selection with the proposed code?", { modal: true }, "Replace");
        if (overwrite !== "Replace") return;
      }
      const ok = await editor.edit((builder) => builder.replace(editor.selection, replacement));
      if (ok) {
        output.appendLine(`[patch] Applied proposal to ${vscode.workspace.asRelativePath(editor.document.uri)} (${original.length} -> ${replacement.length} chars)`);
        vscode.window.showInformationMessage("Ionity Fusion: proposed edit applied. Review and save (Ctrl+S) when ready.");
      } else {
        vscode.window.showWarningMessage("Ionity Fusion: the editor rejected the edit. The file was not changed.");
      }
    } catch (err) { vscode.window.showErrorMessage(`Ionity Fusion: ${err instanceof Error ? err.message : String(err)}`); }
  });
}

async function cmdVerifyPage() {
  const url = await vscode.window.showInputBox({ title: "Ionity Fusion - CDP browser verify", prompt: "Page URL to verify headlessly", value: "https://ai.ionity.co.za/", ignoreFocusOut: true, validateInput: (v) => (/^https?:\/\//i.test(v.trim()) ? null : "Enter an http:// or https:// URL") });
  if (!url) return;
  if (!resolveCliEntry()) return vscode.window.showErrorMessage("CDP verify needs the Fusion CLI entry. Set ionityFusion.cliEntry to <repo>/cli/bin/fusion.mjs.");
  const expect = await vscode.window.showInputBox({ title: "Text expected on the page (optional)", placeHolder: "e.g. Agentic Coding", ignoreFocusOut: true });
  const shot = path.join(os.tmpdir(), `fusion-vscode-verify-${Date.now()}.png`);
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Ionity Fusion: running CDP verify loop..." }, async () => {
    try {
      const args = ["verify", "--url", url.trim(), "--screenshot", shot, "--json"];
      if (expect && expect.trim()) args.push("--expect", expect.trim());
      const res = await runCli(args, workspaceRoot(), 120000);
      output.show(true);
      output.appendLine(`\n=== CDP verify · ${res.final_url || url} · ${res.ok ? "PASS" : "FAIL"} ===\n${(res.checks || []).map((c) => `[${c.pass ? "ok" : "FAIL"}] ${c.kind}: ${c.expect}`).join("\n")}\nconsole errors: ${(res.console_errors || []).join(" | ") || "none"}\nnetwork errors: ${(res.network_errors || []).join(" | ") || "none"}\n`);
      if (res.ok) {
        const action = await vscode.window.showInformationMessage(`CDP verify passed: ${res.title || url} (${res.duration_ms} ms, ${res.browser || "browser"})`, "Open screenshot");
        if (action === "Open screenshot" && res.screenshot_path && fs.existsSync(res.screenshot_path)) await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(res.screenshot_path));
      } else {
        vscode.window.showWarningMessage(`CDP verify failed: ${(res.console_errors || []).join(" | ") || (res.checks || []).filter((c) => !c.pass).map((c) => `missing ${c.expect}`).join(" | ") || "see Output panel"}`);
      }
    } catch (err) { vscode.window.showErrorMessage(`Ionity Fusion: ${err instanceof Error ? err.message : String(err)}`); }
  });
}

// LSP diagnostics come from VS Code's installed language extensions (TypeScript,
// Python/Pylance, rust-analyzer, etc.). The extension surfaces them without
// shipping or downloading a language server.
let lspStatus = null;
function diagnosticsFor(uri) {
  try { return vscode.languages.getDiagnostics(uri) || []; } catch { return []; }
}
function updateLspStatus() {
  if (!lspStatus) return;
  const editor = vscode.window.activeTextEditor;
  if (!editor) { lspStatus.text = "$(pulse) Fusion LSP"; lspStatus.tooltip = "Open a file to see language-server diagnostics"; return; }
  const diags = diagnosticsFor(editor.document.uri);
  const errors = diags.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length;
  const warnings = diags.filter((d) => d.severity === vscode.DiagnosticSeverity.Warning).length;
  lspStatus.text = `$(pulse) Fusion LSP ${errors}E ${warnings}W`;
  lspStatus.tooltip = `${vscode.workspace.asRelativePath(editor.document.uri)}: ${errors} errors, ${warnings} warnings from VS Code language servers. Click to print details.`;
}
async function cmdShowDiagnostics() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return vscode.window.showWarningMessage("Open a file to inspect language-server diagnostics.");
  const diags = diagnosticsFor(editor.document.uri);
  const rel = vscode.workspace.asRelativePath(editor.document.uri);
  output.show(true);
  output.appendLine(`\n=== LSP diagnostics · ${rel} (${diags.length}) ===`);
  if (!diags.length) output.appendLine("No diagnostics reported. Install the matching VS Code language extension (TypeScript, Pylance, rust-analyzer...) if this file type has no language server.");
  for (const d of diags) {
    const sev = d.severity === vscode.DiagnosticSeverity.Error ? "ERROR" : d.severity === vscode.DiagnosticSeverity.Warning ? "WARN" : d.severity === vscode.DiagnosticSeverity.Information ? "INFO" : "HINT";
    output.appendLine(`[${sev}] line ${d.range.start.line + 1}:${d.range.start.character + 1} ${d.message}${d.source ? ` (${d.source})` : ""}`);
  }
  vscode.window.showInformationMessage(`LSP diagnostics for ${rel}: ${diags.length} item${diags.length === 1 ? "" : "s"} (see Output → Ionity Fusion).`);
}

async function cmdServerHealth() {
  try {
    const res = await serverRequest("GET", "/health", undefined, 5000);
    output.show(true);
    output.appendLine(`\n=== Fusion server health ===\n${JSON.stringify(res, null, 2)}\n`);
    vscode.window.showInformationMessage(`Fusion server ${res.version || ""}: engine ${res.engine && res.engine.available ? res.engine.source : "offline fallback"} (${endpoint()})`);
  } catch (err) {
    vscode.window.showWarningMessage(`No Fusion server at ${endpoint()}. Start one with: fusion serve --port 8791. (${err instanceof Error ? err.message : String(err)})`);
  }
}

function activate(context) {
  output = vscode.window.createOutputChannel("Ionity Fusion");
  context.subscriptions.push(output);
  context.subscriptions.push(
    vscode.languages.registerInlineCompletionItemProvider({ pattern: "**/*" }, {
      async provideInlineCompletionItems(document, position, _context, token) {
        if (!cfg().get("fimEnabled", true)) return [];
        if (!String(cfg().get("fimModel") || "").trim()) return [];
        if (token && token.isCancellationRequested) return [];
        const offset = document.offsetAt(position);
        const text = document.getText();
        const prefix = text.slice(Math.max(0, offset - 3000), offset);
        const suffix = text.slice(offset, offset + 1500);
        if (!prefix.trim()) return [];
        const res = await requestLocalFim({ prefix, suffix, language: document.languageId });
        if (!res.ok || !res.completion || (token && token.isCancellationRequested)) return [];
        return [new vscode.InlineCompletionItem(res.completion, new vscode.Range(position, position))];
      },
    }),
    vscode.commands.registerCommand("ionityFusion.openChat", () => FusionPanel.show(context)),
    vscode.commands.registerCommand("ionityFusion.runPrompt", cmdRunPrompt),
    vscode.commands.registerCommand("ionityFusion.explainSelection", cmdExplainSelection),
    vscode.commands.registerCommand("ionityFusion.proposePatch", () => cmdProposePatch(context)),
    vscode.commands.registerCommand("ionityFusion.verifyPage", cmdVerifyPage),
    vscode.commands.registerCommand("ionityFusion.showDiagnostics", cmdShowDiagnostics),
    vscode.commands.registerCommand("ionityFusion.serverHealth", cmdServerHealth)
  );
  if (typeof vscode.window.createStatusBarItem === "function" && vscode.StatusBarAlignment) {
    lspStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 40);
    lspStatus.command = "ionityFusion.showDiagnostics";
    context.subscriptions.push(lspStatus);
    lspStatus.show();
    updateLspStatus();
    if (typeof vscode.languages.onDidChangeDiagnostics === "function") {
      context.subscriptions.push(vscode.languages.onDidChangeDiagnostics(() => updateLspStatus()));
    }
    if (typeof vscode.window.onDidChangeActiveTextEditor === "function") {
      context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => updateLspStatus()));
    }
  }
  output.appendLine("Ionity Fusion extension activated. CLI entry: " + (resolveCliEntry() || "not found (HTTP fallback)"));
}

function deactivate() { panel = undefined; }

module.exports = { activate, deactivate, _test: { stripFences, resolveCliEntry, escapeHtml, isLocalEndpoint, requestLocalFim } };
