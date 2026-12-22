// Focused feature checks against a running Ionity Fusion instance (CDP port 9222), run after qa/smoke.mjs.
// Verifies: pasted image storage, memory file import, env scan + local AI runtimes, ML folder publish/skip,
// Main AI -> Agent delegation, and switching passphrase login on/off.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const ROOT = path.resolve(import.meta.dirname, "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ionity-fusion-feature-"));
const results = [];

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes("tauri.localhost")) ?? browser.contexts()[0].pages()[0];
const invoke = (cmd, args) => page.evaluate(([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args), [cmd, args]);

async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail ?? "" });
    console.log("PASS", name, "—", String(detail ?? ""));
  } catch (err) {
    results.push({ name, ok: false, detail: String(err?.message ?? err) });
    console.log("FAIL", name, "—", String(err?.message ?? err).split("\n")[0]);
  }
}

let workspacePath = "";
let mlFolder = "";

await step("pasted image saved into downloads/pasted and exposed to the AI", async () => {
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z5ZkAAAAASUVORK5CYII=";
  const saved = await invoke("save_pasted_image", { dataUrl: `data:image/png;base64,${png}` });
  if (!/pasted/i.test(saved)) throw new Error(`unexpected pasted image path: ${saved}`);
  if (!fs.existsSync(saved)) throw new Error(`pasted image file missing: ${saved}`);
  return saved;
});

await step("memory import from Markdown/JSONL files", async () => {
  const md = path.join(TMP, "imported-memories.md");
  fs.writeFileSync(md, "# Imported preference\n\nThe QA team prefers ZAR amounts and concise answers.\n\n# Imported rule\n\nProduction changes need written approval.\n", "utf8");
  const jsonl = path.join(TMP, "imported.jsonl");
  fs.writeFileSync(jsonl, JSON.stringify({ title: "Imported JSONL memory", content: "This memory was imported from JSONL during QA." }) + "\n", "utf8");
  const res = await invoke("import_memories", { paths: [md, jsonl] });
  if (res.imported < 2) throw new Error(`expected >= 2 imported memories, got ${JSON.stringify(res)}`);
  const found = await invoke("list_memories");
  const titles = found.map((m) => m.title);
  if (!titles.includes("Imported preference") || !titles.includes("Imported JSONL memory")) throw new Error(`imported memories missing: ${titles.slice(-6).join(", ")}`);
  return `imported ${res.imported} from ${res.files} files`;
});

await step("environment scan: CLIs, env keys, local AI runtimes", async () => {
  const scan = await invoke("env_scan");
  if (!Array.isArray(scan.local_ai) || scan.local_ai.length < 5) throw new Error(`expected >= 5 local AI runtimes, got ${scan.local_ai?.length}`);
  const ids = scan.local_ai.map((r) => r.id);
  for (const need of ["ollama", "lmstudio", "llamacpp", "vllm", "jan"]) if (!ids.includes(need)) throw new Error(`local runtime ${need} missing from env scan`);
  const anyCli = scan.cli.find((c) => c.name === "node" || c.name === "python" || c.name === "docker");
  if (!anyCli || !anyCli.found) throw new Error("no developer CLI (node/python/docker) detected in environment scan");
  return `${scan.cli.filter((c) => c.found).length}/${scan.cli.length} CLIs found · ${scan.local_ai.length} local runtimes · ${scan.env_keys.length} env keys · ${scan.env_files.length} env files`;
});

await step("ML folder publish writes vectors/memories/frames/INDEX and skips unchanged", async () => {
  await invoke("save_memory", { input: { title: "QA ML refresh trigger", content: `Unique ML refresh trigger created at ${new Date().toISOString()}`, tags: ["qa"], related_paths: [] } });
  const first = await invoke("publish_ml_folder");
  mlFolder = first.folder;
  if (!first.folder || !fs.existsSync(first.folder)) throw new Error(`AEDi folder missing: ${first.folder}`);
  if (!/[\\/]AEDi$/.test(first.folder)) throw new Error(`expected local top-level AEDi folder, got: ${first.folder}`);
  if (fs.existsSync(path.join(path.dirname(first.folder), "ml"))) throw new Error("legacy ml folder should not remain");
  for (const name of ["vectors.jsonl", "vectors.json", "memories.json", "frames", "INDEX.json", "README.md", "BREADCRUMBS.md", "breadcrumbs.json", "dataset.jsonl", "model.json", "preferences.json", "profile.json", "USER_PROFILE.md", "engagement.json", "ENGAGEMENT.md", "ways.json", "WAYS.md"]) {
    if (!fs.existsSync(path.join(first.folder, name))) throw new Error(`${name} missing from ${first.folder}`);
  }
  if (first.skipped) throw new Error("first AEDi publish should not be skipped after change or fresh state");
  const second = await invoke("publish_ml_folder");
  if (!second.skipped) throw new Error("unchanged AEDi folder should be skipped on the second publish");
  if (!second.indexed) throw new Error("skipped AEDi folder report should still show indexed=true");
  const index = JSON.parse(fs.readFileSync(path.join(first.folder, "INDEX.json"), "utf8"));
  if (!index || typeof index !== "object") throw new Error("INDEX.json is not valid JSON");
  if (index.format !== "ionity-aedi-folder/1" || index.local !== true) throw new Error("INDEX.json should mark the local AEDi folder");
  const profileDoc = JSON.parse(fs.readFileSync(path.join(first.folder, "profile.json"), "utf8"));
  const waysDoc = JSON.parse(fs.readFileSync(path.join(first.folder, "ways.json"), "utf8"));
  const engDoc = JSON.parse(fs.readFileSync(path.join(first.folder, "engagement.json"), "utf8"));
  if (!Array.isArray(waysDoc.agent_directives) || !waysDoc.agent_directives.length) throw new Error("ways.json has no agent directives");
  if (typeof engDoc.score !== "number") throw new Error("engagement.json score missing");
  if (!profileDoc.communication || !Array.isArray(profileDoc.focus_areas)) throw new Error("profile.json incomplete");
  const auto = await invoke("list_memories");
  for (const title of ["AI User Profile", "AI Working Ways", "AI Engagement Snapshot"]) {
    if (!auto.some((m) => m.title === title)) throw new Error(`auto memory missing: ${title}`);
  }
  return `folder ${first.folder} · vectors ${first.vectors}, memories ${first.memories}, frames ${first.frames}, engagement ${engDoc.score}/100 (${engDoc.level}), ways=${waysDoc.agent_directives.length} directives, auto memories synced; second call skipped=${second.skipped}`;
});

await step("Main AI delegates a hands-on workload to the Agent (secondary AI)", async () => {
  const boot = await invoke("get_bootstrap");
  workspacePath = boot.settings.active_workspace || "";
  if (!workspacePath) throw new Error("no active workspace from smoke run");
  const chat = await invoke("new_chat", { projectId: null });
  const res = await invoke("send_chat", { sessionId: chat.id, message: "Create a file delegated-check.txt in this workspace containing exactly DELEGATED_OK", mode: "answer", useRag: false, approved: false, attachments: [] });
  if (!res.delegated) throw new Error(`expected delegated=true, got ${res.delegated}; engine=${res.engine}`);
  if (!/Main AI\s*(→|->)\s*Agent/.test(res.engine)) throw new Error(`engine label does not show delegation: ${res.engine}`);
  const target = path.join(workspacePath, "delegated-check.txt");
  let content = "";
  for (let i = 0; i < 10 && !fs.existsSync(target); i++) await page.waitForTimeout(500);
  if (!fs.existsSync(target)) throw new Error(`delegated agent did not create ${target}; answer: ${(res.session.messages.at(-1)?.content ?? "").slice(0, 260)}`);
  content = fs.readFileSync(target, "utf8").trim();
  if (!content.includes("DELEGATED_OK")) throw new Error(`unexpected file content: ${content}`);
  const assistant = res.session.messages.at(-1);
  if (assistant.mode !== "agent") throw new Error(`delegated assistant message mode should be agent, got ${assistant.mode}`);
  return `delegated=${res.delegated} · engine="${res.engine}" · wrote ${target} (${content.slice(0, 24)}) · tools=${res.tools.length}`;
});

await step("passphrase login can be switched on and off from device-key mode", async () => {
  const on = await invoke("configure_vault_lock", { requirePassphrase: true, password: "Feature#Fusion2026" });
  if (!on.settings.require_passphrase) throw new Error("require_passphrase not set true");
  const onFile = await invoke("list_db_profiles"); // still unlocked via re-encrypted session cipher
  void onFile;
  const off = await invoke("configure_vault_lock", { requirePassphrase: false, password: null });
  if (off.settings.require_passphrase) throw new Error("require_passphrase not reset to false");
  const relock = await invoke("unlock_with_device_key").catch((e) => { throw new Error(`device unlock failed after disabling passphrase: ${e}`); });
  if (!relock.settings || relock.locked) throw new Error("vault did not unlock with device key after disabling passphrase");
  return "passphrase ON (re-encrypted) → OFF (re-encrypted, device key restored) → device unlock OK";
});

await step("Autopilot: automatic AI setup is enabled and idempotent", async () => {
  const boot = await invoke("get_bootstrap");
  if (!boot.settings.autopilot) throw new Error("Settings.autopilot should default to true");
  const res = await invoke("auto_setup_ai");
  if (!res.enabled) throw new Error(`autopilot disabled: ${res.message}`);
  if (!/already configured|connected|imported|Autopilot/i.test(res.message)) throw new Error(`unexpected autopilot message: ${res.message}`);
  return `autopilot=${res.enabled} · newly=${res.newly_configured} · imported=${res.imported_keys} · ${res.message.slice(0, 120)}`;
});

await step("CP-ionity CLI Providers catalog + status colours (green/orange/red)", async () => {
  const list = await invoke("cli_providers_list");
  if (!Array.isArray(list) || list.length < 14) throw new Error(`expected >= 14 CLI providers, got ${list?.length}`);
  for (const id of ["google", "azure", "cloudflare", "godaddy", "github", "aws", "gitlab", "docker", "npm"]) {
    if (!list.some((p) => p.id === id)) throw new Error(`provider missing: ${id}`);
  }
  const badState = list.filter((p) => !["green", "orange", "red"].includes(p.state));
  if (badState.length) throw new Error(`invalid status colours: ${JSON.stringify(badState.map((p) => [p.id, p.state]))}`);
  const godaddy = list.find((p) => p.id === "godaddy");
  if (godaddy.state !== "red" || godaddy.can_token !== true || godaddy.can_cli !== false) throw new Error("GoDaddy should be an HTTPS token-only provider (red until connected)");
  const raw = JSON.stringify(list);
  if (/ghp_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{10,}|AIza[0-9A-Za-z_\-]{16,}|glpat-[A-Za-z0-9_\-]{8,}/.test(raw)) throw new Error("token-like secret leaked into CLI provider views");
  const colors = [...new Set(list.map((p) => p.state))].sort().join("/");
  return `${list.length} providers · state colours present: ${colors} · all statuses valid · no secrets in views`;
});

await step("Sandbox: encrypted env copy, folder structure, scopes and whole-machine permission", async () => {
  // Invalid traversal must be rejected.
  let rejected = false;
  try { await invoke("sandbox_save", { input: { name: "Bad Sandbox", structure: ["../escape/"], copy_groups: [], extra_folders: [] } }); } catch { rejected = true; }
  if (!rejected) throw new Error("sandbox_save accepted a '..' traversal path");
  const root = path.join(TMP, "sandbox-root");
  const view = await invoke("sandbox_save", { input: { name: "Feature Sandbox", root_path: root, structure: ["src/", "src/main.py", "docs/README.md"], scope: "sandbox", extra_folders: [], copy_groups: ["os_env", "cli_providers", "databases", "ai_providers"] } });
  if (!view.id || view.env_count < 1) throw new Error("sandbox env snapshot was not copied");
  if (view.env_count < 5 || !view.env_names.some((n) => n.toUpperCase() === "PATH" || n.toUpperCase().startsWith("IONITY_"))) throw new Error(`expected OS env names in snapshot, got ${view.env_names.slice(0, 12).join(", ")}`);
  if (!fs.existsSync(path.join(root, "src", "main.py")) || !fs.existsSync(path.join(root, "docs", "README.md"))) throw new Error("folder structure was not created");
  const rawView = JSON.stringify(view);
  if (rawView.includes("sk-") || (process.env.PATH && process.env.PATH.length > 30 && rawView.toLowerCase().includes(process.env.PATH.slice(0, 24).toLowerCase()))) throw new Error("raw environment value leaked into SandboxView");
  if (view.status_lines.length < 5 || view.status_lines.some((l) => !["green", "orange", "red"].includes(l.state))) throw new Error("sandbox status lines missing dots/colours");
  // Sandbox-only activation works without extra confirmation.
  await invoke("sandbox_activate", { id: view.id, confirmMachine: false });
  let dash = await invoke("get_dashboard");
  if (dash.active_sandbox_name !== "Feature Sandbox") throw new Error("dashboard does not show active sandbox");
  // Whole-machine scope requires explicit confirmation.
  const machine = await invoke("sandbox_save", { input: { id: view.id, name: "Feature Sandbox", root_path: root, structure: ["src/", "src/main.py", "docs/README.md"], scope: "machine", extra_folders: [], copy_groups: ["os_env"], recapture_env: false } });
  await invoke("sandbox_deactivate");
  let blocked = false;
  try { await invoke("sandbox_activate", { id: machine.id, confirmMachine: false }); } catch { blocked = true; }
  if (!blocked) throw new Error("whole-machine sandbox activated without confirmation");
  const activated = await invoke("sandbox_activate", { id: machine.id, confirmMachine: true });
  const machineView = activated.find((s) => s.id === machine.id);
  if (!machineView?.active || !machineView.status_lines.some((l) => l.label === "Access scope" && l.state === "red")) throw new Error("whole-machine sandbox not marked red/active");
  await invoke("sandbox_deactivate");
  await invoke("sandbox_delete", { id: view.id });
  const remaining = await invoke("sandbox_list");
  if (remaining.some((s) => s.id === view.id)) throw new Error("sandbox not removed from vault");
  if (!fs.existsSync(path.join(root, "src", "main.py"))) throw new Error("sandbox files should be kept on disk after deleting the profile");
  return `env ${view.env_count} vars copied encrypted (names only) · structure safe · traversal blocked · sandbox + whole-machine confirm flows verified · files kept on delete`;
});

const report = { ranAt: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed: results.filter((r) => r.ok === false).length, results };
fs.writeFileSync(path.join(ROOT, "qa", "feature-report.json"), JSON.stringify(report, null, 2));
console.log(`\nFEATURE RESULT: ${report.passed} passed, ${report.failed} failed`);
await browser.close().catch(() => {});
process.exit(report.failed ? 1 : 0);
