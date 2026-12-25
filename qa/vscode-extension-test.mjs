// Smoke test for the VS Code extension: activation with a mocked vscode API,
// command registration, webview HTML, CLI resolution and diff-fence stripping.
import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
process.env.FUSION_CLI_ENTRY = path.join(root, "cli", "bin", "fusion.mjs");

const commands = new Map();
const messages = [];
let inlineProvider = null;
const fakePanel = {
  webview: { html: "", options: {}, postMessage: (m) => messages.push(m), onDidReceiveMessage: () => {} },
  onDidDispose: () => {},
  reveal: () => {},
  iconPath: null,
};
const fakeVscode = {
  workspace: {
    workspaceFolders: [{ uri: { fsPath: root } }],
    getWorkspaceFolder: () => ({ uri: { fsPath: root } }),
    getConfiguration: () => ({ get: (key, fallback) => ({ cliEntry: "", endpoint: "http://127.0.0.1:8791", model: "", autoApprove: false, token: "", fimEnabled: true, fimModel: "", fimEndpoint: "http://127.0.0.1:11434", fimStyle: "ollama" }[key] ?? fallback) }),
    asRelativePath: (p) => String(p),
    fs: {},
  },
  window: {
    createOutputChannel: () => ({ appendLine: () => {}, show: () => {}, dispose: () => {} }),
    createWebviewPanel: () => fakePanel,
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => undefined,
    showErrorMessage: async () => undefined,
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => undefined,
    createStatusBarItem: () => ({ text: "", tooltip: "", command: "", show: () => {}, dispose: () => {} }),
    onDidChangeActiveTextEditor: () => ({ dispose: () => {} }),
    activeTextEditor: { document: { uri: { path: "x.ts", fsPath: "x.ts" } } },
  },
  commands: { registerCommand: (id, fn) => { commands.set(id, fn); return { dispose: () => {} }; } },
  languages: {
    registerInlineCompletionItemProvider: (_selector, provider) => { inlineProvider = provider; return { dispose: () => {} }; },
    getDiagnostics: () => [{ severity: 0, message: "mock error", range: { start: { line: 0, character: 0 } }, source: "mock-lsp" }],
    onDidChangeDiagnostics: () => ({ dispose: () => {} }),
  },
  DiagnosticSeverity: { Error: 0, Warning: 1, Information: 2, Hint: 3 },
  StatusBarAlignment: { Left: 1, Right: 2 },
  InlineCompletionItem: class InlineCompletionItem { constructor(insertText, range) { this.insertText = insertText; this.range = range; } },
  Range: class Range { constructor(start, end) { this.start = start; this.end = end; } },
  Uri: { joinPath: (...parts) => ({ fsPath: path.join(...parts.map((p) => (typeof p === "string" ? p : p.fsPath || ""))) }), file: (p) => ({ fsPath: p }) },
  ViewColumn: { One: 1, Beside: -2 },
  ProgressLocation: { Notification: 15 },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "vscode") return fakeVscode;
  return originalLoad.call(this, request, parent, isMain);
};
const { createRequire } = Module;
const requireExt = createRequire(import.meta.url);
const ext = requireExt("../extensions/vscode/extension.js");
const context = { subscriptions: [], extensionUri: { fsPath: path.join(root, "extensions", "vscode") }, globalStorageUri: { fsPath: path.join(root, "qa", ".vscode-test-storage") } };
ext.activate(context);
for (const id of ["ionityFusion.openChat", "ionityFusion.runPrompt", "ionityFusion.explainSelection", "ionityFusion.proposePatch", "ionityFusion.verifyPage", "ionityFusion.showDiagnostics", "ionityFusion.serverHealth"]) {
  assert.ok(commands.has(id), `missing command ${id}`);
}
await commands.get("ionityFusion.openChat")();
assert.ok(fakePanel.webview.html.includes("Ionity <span>Fusion</span>"), "webview html should render brand");
assert.ok(fakePanel.webview.html.includes("Agent (edit + verify)"), "webview should expose agent toggle");
assert.ok(fakePanel.webview.html.includes("Content-Security-Policy"), "webview should include CSP");
assert.equal(ext._test.stripFences("```ts\nconst x = 1;\n```"), "const x = 1;");
assert.equal(ext._test.stripFences("plain code"), "plain code");
assert.equal(ext._test.resolveCliEntry(), path.join(root, "cli", "bin", "fusion.mjs"));
assert.equal(ext._test.escapeHtml("<b>&\"'"), "&lt;b&gt;&amp;&quot;&#39;");
// FIM: local-only endpoint guard, no request without a model, inline provider registered.
assert.ok(inlineProvider && typeof inlineProvider.provideInlineCompletionItems === "function", "inline completion provider must be registered");
assert.equal(ext._test.isLocalEndpoint("http://127.0.0.1:11434"), true);
assert.equal(ext._test.isLocalEndpoint("https://api.example.com/v1"), false);
assert.equal((await ext._test.requestLocalFim({ prefix: "const a = ", suffix: "", language: "typescript" })).ok, false);
const noFim = await inlineProvider.provideInlineCompletionItems({ offsetAt: () => 10, getText: () => "const a = 1;", languageId: "typescript" }, {}, {}, { isCancellationRequested: false });
assert.deepEqual(noFim, []);
ext.deactivate();
console.log("VS CODE EXTENSION SMOKE PASSED", JSON.stringify({ commands: [...commands.keys()].length, webviewBytes: fakePanel.webview.html.length, cli: "cli/bin/fusion.mjs", fimProvider: true }));
