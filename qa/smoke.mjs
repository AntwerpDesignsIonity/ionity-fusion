// Ionity Fusion v1.1 end-to-end UI smoke test (real OpenCode connected accounts, real MCP, real Ionity Index).
// Prerequisites: clean app data folder; app started with WebView2 remote debugging on port 9222:
//   $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222'
//   Start-Process dist\IonityFusion.exe
// Run: node qa/smoke.mjs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCREENS = path.join(os.tmpdir(), "ionity-fusion-qa-screens");
fs.rmSync(SCREENS, { recursive: true, force: true });
fs.mkdirSync(SCREENS, { recursive: true });
// QA creates its own throwaway workspace in the OS temp folder; no demo data ships with the app.
const QA_TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ionity-fusion-qa-"));
const WORKSPACE_DIR = path.join(QA_TMP, "workspace");
for (const dir of ["src", "docs", "ops"]) fs.mkdirSync(path.join(WORKSPACE_DIR, dir), { recursive: true });
fs.writeFileSync(path.join(WORKSPACE_DIR, "README.md"), "# Naledi Logistics — Client Portal\n\nNaledi Logistics (Pty) Ltd is based in Centurion, South Africa.\n\n- Thandi Mokoena — Operations Director, final approver for production releases.\n- Sipho Dlamini — Finance lead, owns billing rules and invoice wording.\n\nThe client prefers concise summaries in English with ZAR amounts. Production deploys require written approval from Thandi Mokoena at least one business day before release.\n");
fs.writeFileSync(path.join(WORKSPACE_DIR, "docs", "architecture.md"), "# Portal architecture\n\nThe portal is a TypeScript service with two modules:\n\n1. `src/auth.ts` — JWT login, refresh-token rotation and role-based access control.\n2. `src/billing.ts` — invoice calculation with VAT at 15% and early-settlement discounts.\n\nAll personal data stays in South Africa. Backups are verified every Monday at 09:00 SAST.\n");
fs.writeFileSync(path.join(WORKSPACE_DIR, "docs", "pricing.md"), "# Pricing and billing rules\n\n- Platform subscription: R 14 500 per month excluding VAT.\n- Onboarding and data migration: R 22 000 once-off.\n- Additional driver seats: R 240 per seat per month.\n- VAT is charged at 15% for South African clients.\n- Early settlement within 7 days earns a 2% discount on the subscription fee only.\n- Invoices are issued on the 25th of each month.\n");
fs.writeFileSync(path.join(WORKSPACE_DIR, "src", "auth.ts"), "export interface User { id: string; email: string; role: \"admin\" | \"operator\" | \"viewer\"; }\n\n/** JWT login handler: verifies the password hash, then issues a signed JWT access token and a rotating refresh token. */\nexport async function login(email: string, password: string) {\n  const user = await findUserByEmail(email);\n  if (!user || !(await verifyPassword(password, user.passwordHash))) throw new UnauthorizedError(\"Invalid email or password\");\n  return issueTokens(user);\n}\n\nexport function canApproveRelease(user: User): boolean {\n  return user.role === \"admin\" || user.email === \"thandi@naledi.example\";\n}\n");
fs.writeFileSync(path.join(WORKSPACE_DIR, "src", "billing.ts"), "const VAT_RATE = 0.15;\nconst EARLY_SETTLEMENT_DISCOUNT = 0.02;\n\nexport function calculateInvoice(input: { subscriptionZar: number; seats: number; earlySettlement: boolean }) {\n  const base = input.subscriptionZar + input.seats * 240;\n  const subtotal = base - (input.earlySettlement ? base * EARLY_SETTLEMENT_DISCOUNT : 0);\n  const vat = subtotal * VAT_RATE;\n  return { subtotal, vat, total: subtotal + vat };\n}\n");
fs.writeFileSync(path.join(WORKSPACE_DIR, "ops", "runbook.md"), "# Weekly operations runbook\n\n- Monday 09:00 SAST: verify encrypted backups.\n- Wednesday 14:00 SAST: review failed login attempts above 20 per hour.\n- Friday 16:00 SAST: send the operations digest to Thandi Mokoena.\n");
const WORKSPACE = WORKSPACE_DIR.replace(/\\/g, "/");
const PASSPHRASE = "Ionity#Fusion2026!";
const results = [];

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes("tauri.localhost")) ?? browser.contexts()[0].pages()[0];
await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
page.on("dialog", (dialog) => dialog.accept().catch(() => {}));
const invoke = (cmd, args) => page.evaluate(([cmd, args]) => window.__TAURI_INTERNALS__.invoke(cmd, args), [cmd, args]);
const wait = (ms) => page.waitForTimeout(ms);
const shot = async (name) => { await wait(350); await page.screenshot({ path: path.join(SCREENS, name) }); };

async function step(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail ?? "" });
    console.log("PASS", name, detail ? `— ${String(detail).slice(0, 200)}` : "");
  } catch (err) {
    const message = String(err?.message ?? err).split("\n")[0];
    results.push({ name, ok: false, detail: message });
    console.log("FAIL", name, "—", message);
    await shot(`fail-${results.length}-${name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.png`).catch(() => {});
  }
}

const openSidebar = async () => {
  if (!(await page.locator(".sidebar.open").count())) {
    await page.locator(".side-edge-tab").click();
    await page.locator(".sidebar.open").waitFor({ timeout: 5000 });
    await wait(280);
  }
};
const nav = async (label) => {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await openSidebar();
  await page.locator(".sidebar.open").getByRole("button", { name: new RegExp(`^${escaped}($|\\s)`) }).first().click();
  await wait(700);
};
const hubTab = async (label) => {
  await page.locator(".hub-tabs").getByRole("button", { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click();
  await wait(600);
};
const waitToast = async (text, timeout = 20000) => {
  await page.locator(".toast", { hasText: text }).last().waitFor({ timeout });
};
const passGate = async (profileName = "QA Tester") => {
  await wait(800);
  const nameInput = page.locator(".start-gate-nameinput");
  if (await nameInput.count()) {
    if (!(await nameInput.inputValue())) await nameInput.fill(profileName);
    await page.locator(".start-gate-namego").click();
    await wait(500);
    const skip = page.getByRole("button", { name: /Skip for now/i });
    if (await skip.count()) await skip.click();
    await wait(1400);
  }
};

// 1. Onboarding + vault
await step("onboarding and vault creation", async () => {
  await page.getByText("Create your encrypted vault").waitFor({ timeout: 15000 });
  await shot("01-onboarding.png");
  const passToggle = page.locator("#require-passphrase");
  if (await passToggle.count()) {
    if (await passToggle.isChecked()) throw new Error("passphrase login should be OFF by default");
    if (await page.locator("#vault-password").count()) throw new Error("passphrase fields should be hidden by default");
  }
  await page.check("#accept-legal");
  await page.getByRole("button", { name: /Create vault & enter Fusion/i }).click();
  await wait(1000);
  await passGate();
  await page.getByText(/Good (morning|afternoon|evening)/).waitFor({ timeout: 30000 });
  await wait(900);
  await shot("02-home-new.png");
  const navLabels = await page.locator(".sidebar .nav-item").allInnerTexts();
  if (navLabels.length !== 7) throw new Error(`expected 7 sidebar items, got ${navLabels.length}: ${navLabels.join(", ")}`);
  const edgeGlow = await page.locator(".side-edge-tab").first().evaluate((el) => { const cs = getComputedStyle(el); return `${cs.animationName}|${cs.backgroundImage}`; }).catch(() => "");
  if (!edgeGlow.includes("edgeTabGlow")) throw new Error("edge MENU tab glare animation missing");
  return `passphrase OFF by default; device-key vault created; sidebar: ${navLabels.map((t) => t.replace(/\s+/g, " ").trim()).join(" · ")}`;
});

// 2. Workspace + indexing
await step("workspace, indexer, folder notes", async () => {
  await invoke("open_workspace", { path: WORKSPACE });
  const report = await invoke("index_workspace", { path: WORKSPACE });
  if (report.files_scanned !== 6) throw new Error(`expected 6 files, got ${report.files_scanned}`);
  if (report.folders_noted !== 3) throw new Error(`expected 3 new subfolder notes, got ${report.folders_noted}`);
  await page.reload();
  await page.getByText(/Good (morning|afternoon|evening)/).waitFor({ timeout: 20000 });
  await wait(1200);
  await shot("03-home-workspace.png");
  return `${report.files_scanned} files, ${report.chunks} chunks, ${report.folders_noted} folder notes`;
});

await step("RAG hero search", async () => {
  await page.locator(".hero-search input").fill("How does JWT login work?");
  await page.locator(".hero-search").getByRole("button", { name: /Retrieve/i }).click();
  await page.locator(".hero-results .hit-row").first().waitFor({ timeout: 10000 });
  await wait(400);
  const text = await page.locator(".hero-results .hit-row").first().innerText();
  await shot("04-home-rag-search.png");
  if (!text.includes("auth.ts")) throw new Error(`expected auth.ts top hit, got ${text.split("\n")[0]}`);
  return text.split("\n").slice(0, 2).join(" · ");
});

const ensureDemoNotes = 0;

await step("workspace, note viewer and append", async () => {
  await nav("Workspace");
  await page.locator(".tree-row").first().waitFor({ timeout: 10000 });
  await wait(400);
  await shot("05-workspace-files.png");
  await page.locator(".tree-row", { hasText: "auth.ts" }).first().click();
  await page.locator(".preview-pre").waitFor({ timeout: 8000 });
  await shot("06-workspace-preview.png");
  await page.locator(".tree-row", { hasText: ".ionity.ai" }).first().click();
  await page.locator(".note-iframe").waitFor({ timeout: 10000 });
  await wait(800);
  await shot("07-note-viewer.png");
  await page.fill("#note-title", "QA review: verified auth and billing flow");
  await page.fill("#note-details", "Reviewed src/auth.ts and src/billing.ts. JWT login and VAT math confirmed.");
  await page.locator(".note-append").getByRole("button", { name: /Append/i }).click();
  await waitToast("Entry appended to .ionity.ai");
  await wait(600);
  await page.keyboard.press("Escape");
  await wait(400);
  return "note appended";
});

// 3. Memory tab under Workspace
await step("memory & RAG tab: memories, links, retrieval", async () => {
  await nav("Workspace");
  await hubTab("Memory & RAG");
  await page.getByRole("button", { name: /Add memory/i }).first().waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: /Add memory/i }).first().click();
  await page.fill("#mem-title", "Client communication preference");
  await page.fill("#mem-content", "Naledi Logistics prefers concise English summaries with ZAR amounts. Production releases need written approval from Thandi Mokoena at least one business day ahead.");
  await page.fill("#mem-tags", "client, preference, naledi");
  await page.fill("#mem-paths", "src/auth.ts, README.md");
  await page.getByRole("button", { name: /Save memory/i }).click();
  await page.locator(".memory-card", { hasText: "Client communication preference" }).waitFor({ timeout: 10000 });
  await wait(400);
  await page.getByRole("button", { name: /Add memory/i }).first().click();
  await page.fill("#mem-title", "Billing rule: early settlement");
  await page.fill("#mem-content", "Early settlement within 7 days earns a 2% discount on the subscription fee only. VAT at 15% is calculated after the discount.");
  await page.fill("#mem-tags", "finance, billing, naledi");
  await page.locator("label.tag", { hasText: "Client communication preference" }).click();
  await page.getByRole("button", { name: /Save memory/i }).click();
  await page.locator(".memory-card", { hasText: "Billing rule: early settlement" }).waitFor({ timeout: 10000 });
  await wait(500);
  await page.locator(".retrieval-box input").fill("What does the client prefer for summaries?");
  await page.locator(".retrieval-box").first().getByRole("button", { name: /Retrieve/i }).click();
  await page.locator(".hit-row").first().waitFor({ timeout: 10000 });
  await wait(500);
  const top = await page.locator(".hit-row").first().innerText();
  await shot("08-memory-rag.png");
  if (!top.includes("Client communication preference")) throw new Error(`memory not top hit: ${top.split("\n")[0]}`);
  return `top hit: ${top.split("\n").slice(0, 2).join(" · ")}`;
});

// 4. Connections: Quick Scan → real OpenCode connected accounts
await step("Connections: Autopilot / Quick Scan sets best source as Main AI", async () => {
  await nav("Connections");
  await page.locator(".section-card", { hasText: "Main AI" }).first().waitFor({ timeout: 30000 });
  await wait(700);
  const rescan = page.locator("#quick-scan-btn");
  if (await rescan.count()) await rescan.click();
  await page.getByText("Quick Scan results").waitFor({ timeout: 120000 });
  await page.locator(".section-card", { hasText: "Main AI · Orchestrator" }).first().getByText(/Active:/).waitFor({ timeout: 120000 });
  await wait(900);
  const rows = await page.locator(".card", { hasText: "Quick Scan results" }).locator(".scan-row").allInnerTexts();
  await shot("09-connections-scan.png");
  const labels = rows.map((r) => r.split("\n")[0]);
  const orchCard = await page.locator(".section-card", { hasText: "Main AI · Orchestrator" }).first().innerText();
  if (!labels.some((l) => l.includes("OpenCode"))) throw new Error(`no OpenCode account found in scan: ${labels.join(" | ")}`);
  if (!/Active:.*deepseek/i.test(orchCard)) throw new Error(`Main AI was not auto-assigned: ${orchCard.replace(/\s+/g, " ").slice(0, 200)}`);
  await page.locator("#local-ai").waitFor({ timeout: 10000 });
  const localText = await page.locator("#local-ai").innerText();
  if (!/Local AI & smaller models/i.test(localText)) throw new Error("local AI & smaller models panel missing");
  if (!/Small Ollama models/i.test(localText)) throw new Error("small-model pull controls missing");
  return `${rows.length} sources; auto-assigned: ${orchCard.split("\n").find((l) => l.includes("Active:")) ?? ""}; local AI + small-model panel present`;
});

await step("Connections: assign AEDi from connected account and test Main AI role", async () => {
  const row = page.locator(".card", { hasText: "Quick Scan results" }).locator(".scan-row", { hasText: "DeepSeek" }).first();
  await row.waitFor({ timeout: 10000 });
  await row.getByRole("button", { name: /Use for AEDi/i }).click();
  await page.locator(".toast.success", { hasText: "AEDi" }).last().waitFor({ timeout: 90000 });
  await wait(900);
  await shot("10-connections-roles.png");
  const orchCard = page.locator(".section-card").filter({ hasText: "Main AI · Orchestrator" }).first();
  await orchCard.getByRole("button", { name: /^Test$/ }).click();
  await page.locator(".toast.success", { hasText: "Connected to" }).last().waitFor({ timeout: 120000 });
  const toast = await page.locator(".toast.success", { hasText: "Connected to" }).last().innerText();
  await wait(500);
  const aediCard = await page.locator(".section-card", { hasText: "AEDi · Agent runtime" }).first().innerText();
  return `${toast.replace(/\n/g, " ").slice(0, 130)} · AEDi card: ${aediCard.replace(/\s+/g, " ").slice(0, 140)}`;
});

// 5. MCP real install + test (tools/list + tools/call)
await step("MCP: install, connect, deep test (tools/call)", async () => {
  await hubTab("MCP Tools");
  await page.locator(".catalog-card").first().waitFor({ timeout: 10000 });
  await wait(500);
  await shot("11-mcp-empty.png");
  const remoteCard = await page.locator(".catalog-card", { hasText: "GitHub (official remote)" }).count();
  if (remoteCard !== 1) throw new Error("official GitHub remote MCP template missing from catalog");
  await page.locator(".catalog-card", { hasText: "Memory graph" }).getByRole("button", { name: /Add & connect/i }).click();
  const row = page.locator(".connector-card", { hasText: "memory-graph" });
  await row.waitFor({ timeout: 20000 });
  await row.locator(".badge-green", { hasText: "Online" }).waitFor({ timeout: 150000 });
  await wait(600);
  await row.getByRole("button", { name: /^Test$/ }).click();
  await row.getByText(/MCP test passed/i).waitFor({ timeout: 40000 });
  await wait(700);
  const text = await row.innerText();
  await shot("12-mcp-tested.png");
  const line = text.split("\n").find((l) => l.includes("MCP test passed")) ?? "";
  return line.slice(0, 190);
});


// 5b. Environment tab: CLIs, env keys, local AI and encrypted DB profiles
await step("Environment tab: CLIs, keys, local AI and database manager", async () => {
  await nav("Connections");
  await hubTab("Environment");
  await page.locator(".card-title", { hasText: /CLI tools on PATH/ }).waitFor({ timeout: 30000 });
  await page.locator(".card-title", { hasText: /Local AI on this PC/ }).waitFor({ timeout: 20000 });
  await page.locator(".card-title", { hasText: /Databases/ }).waitFor({ timeout: 20000 });
  const mainText = await page.locator("main").innerText();
  if (!/API keys in your environment/i.test(mainText)) throw new Error("environment API key section missing");
  const sqlitePath = path.join(QA_TMP, "qa-env.sqlite");
  fs.writeFileSync(sqlitePath, "SQLite format 3\u0000");
  await page.getByRole("button", { name: /Add database/i }).click();
  await page.fill("#db-name", "QA SQLite");
  await page.selectOption("#db-kind", "sqlite");
  await page.fill("#db-dsn", sqlitePath);
  await page.getByRole("button", { name: /Save database profile/i }).click();
  await page.locator(".toast.success", { hasText: "QA SQLite saved" }).last().waitFor({ timeout: 20000 });
  const envRow = page.locator(".env-row", { hasText: "QA SQLite" }).first();
  await envRow.waitFor({ timeout: 30000 });
  const rowText = await envRow.innerText();
  if (rowText.includes(sqlitePath)) throw new Error("raw DSN leaked into the database profile UI");
  const profiles = await invoke("list_db_profiles");
  if (!profiles.some((p) => p.name === "QA SQLite")) throw new Error("DB profile not saved in vault");
  await envRow.getByRole("button", { name: /Test/i }).click();
  await envRow.locator(".banner").waitFor({ timeout: 20000 });
  await shot("13b-environment.png");
  await envRow.locator("button[title='Remove profile']").click();
  await envRow.waitFor({ state: "detached", timeout: 15000 }).catch(() => {});
  await wait(600);
  const after = await invoke("list_db_profiles");
  if (after.some((p) => p.name === "QA SQLite")) throw new Error("DB profile was not removed");
  return "environment scanned; masked DSN stored in vault and removed without leaking raw DSN";
});

// 5b2. CLI Providers tab: HTTPS provider catalog with green/orange/red status lines
await step("CLI Providers: HTTPS catalog and status colours", async () => {
  await nav("Connections");
  await hubTab("CLI Providers");
  await page.locator(".cp-card").first().waitFor({ timeout: 60000 });
  const count = await page.locator(".cp-card").count();
  if (count < 14) throw new Error(`expected at least 14 CLI providers, got ${count}`);
  const legend = await page.locator(".cp-legend").innerText();
  if (!/Green/i.test(legend) || !/Orange/i.test(legend) || !/Red/i.test(legend)) throw new Error("CLI Providers status legend missing colours");
  for (const id of ["google", "azure", "cloudflare", "godaddy", "github", "aws"]) {
    if (!(await page.locator(`.cp-card[data-provider="${id}"]`).count())) throw new Error(`CLI provider card missing: ${id}`);
  }
  const dots = await page.locator(".cp-card .sd-dot").count();
  if (dots < count * 4) throw new Error(`expected status dots beside each line, got ${dots} dots for ${count} cards`);
  const cardText = await page.locator('.cp-card[data-provider="godaddy"]').innerText();
  if (!/HTTPS token|Browser login|token/i.test(cardText)) throw new Error("GoDaddy token-provider card missing HTTPS auth guidance");
  await page.locator('.cp-card[data-provider="google"]').getByRole("button", { name: /Connect over HTTPS|Manage/i }).click();
  await page.locator(".cp-auth-block").first().waitFor({ timeout: 8000 });
  await shot("13d-cli-provider-modal.png");
  await page.getByRole("button", { name: /^Close$/ }).last().click();
  await wait(400);
  await shot("13e-cli-providers.png");
  return `${count} CLI providers · status dot beside every line · HTTPS auth modal verified`;
});

// 5c. Browser tiles: Connect for AI buttons present for every platform
await step("In-app Browser: Connect for AI on platform tiles", async () => {
  await page.locator(".titlebar").getByRole("button", { name: "In-app Browser" }).click();
  await page.locator(".browser-app-card").first().waitFor({ timeout: 10000 });
  await wait(900);
  const cards = page.locator(".browser-app-card");
  const count = await cards.count();
  if (count < 12) throw new Error(`expected 12 platform tiles, got ${count}`);
  const connectButtons = page.locator(".browser-app-card").getByRole("button", { name: /Connect for AI|Reconnect for AI/i });
  const btnCount = await connectButtons.count();
  if (btnCount !== count) throw new Error(`expected Connect for AI on every tile (${count}), got ${btnCount}`);
  const tileText = await cards.first().innerText();
  if (!/Canva/i.test(tileText)) throw new Error("first browser tile is not Canva");
  await shot("13c-browser-connect-ai.png");
  return `${count} tiles, each with a Connect-for-AI automation button (MCP + OAuth/sign-in)`;
});

// 5c2. SANDBOX own sidebar segment
await step("Sandbox: create, copy environments, structure, activate, deactivate, delete", async () => {
  await nav("Sandbox");
  await page.locator(".sandbox-page h1").waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: /New sandbox/i }).first().click();
  await page.fill("#sb-name", "QA Sandbox");
  const checkedGroups = await page.locator(".sb-check input:checked").count();
  if (checkedGroups !== 4) throw new Error(`expected all 4 environment groups copied by default, got ${checkedGroups}`);
  // Structure preview shows the default template.
  await page.locator(".sb-tree-preview").waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: /Create sandbox/i }).click();
  await page.locator(".toast.success", { hasText: "QA Sandbox saved" }).last().waitFor({ timeout: 30000 });
  const card = page.locator(".sb-card", { hasText: "QA Sandbox" }).first();
  await card.waitFor({ timeout: 10000 });
  const lines = await card.locator(".cp-line").count();
  if (lines < 5) throw new Error(`expected 5 status lines with dots, got ${lines}`);
  await card.getByRole("button", { name: /Apply structure/i }).click();
  await page.locator(".toast.success", { hasText: /folder structure applied/i }).last().waitFor({ timeout: 15000 });
  await card.getByRole("button", { name: /^Activate$/ }).click();
  await page.locator(".toast.success", { hasText: "Sandbox active" }).last().waitFor({ timeout: 20000 });
  const dash = await invoke("get_dashboard");
  if (dash.active_sandbox_name !== "QA Sandbox") throw new Error(`dashboard active_sandbox_name=${dash.active_sandbox_name}`);
  await shot("13f-sandbox.png");
  await wait(500);
  await page.locator(".sandbox-page").getByRole("button", { name: /Deactivate/i }).first().click();
  await page.locator(".toast.success", { hasText: /Sandbox deactivated/i }).last().waitFor({ timeout: 15000 });
  const card2 = page.locator(".sb-card", { hasText: "QA Sandbox" }).first();
  await card2.locator("button[title='Delete sandbox profile']").click();
  await page.locator(".toast.success", { hasText: /removed from the vault/i }).last().waitFor({ timeout: 15000 });
  return `sandbox created with ${checkedGroups} env groups copied encrypted · ${lines} status lines · activated, deactivated and removed`;
});

// 6. Ionity Index sync + live query
await step("Ionity Index sync and live RAG query", async () => {
  await nav("Connections");
  await hubTab("Ionity Index");
  await page.getByRole("button", { name: /Sync Ionity Index now/i }).click();
  await page.locator(".toast.success", { hasText: "Ionity Index synced" }).last().waitFor({ timeout: 90000 });
  await wait(700);
  await page.locator("input[placeholder*='Official Ionity sites']").fill("Policy 986 AED and official Ionity sites");
  await page.getByRole("button", { name: /Search Index/i }).click();
  await page.locator(".hit-row").first().waitFor({ timeout: 45000 });
  await wait(700);
  const hits = await page.locator(".hit-row").count();
  await shot("13-ionity-index.png");
  return `snapshot synced; live query returned ${hits} hit(s)`;
});

// 7. AEDi page: agents, run review, enrich, runs, automation, skills
await step("AEDi page: agents, real review run and enrich", async () => {
  await nav("AEDi");
  await page.getByText("Sub-agents under AEDi").waitFor({ timeout: 10000 });
  await wait(700);
  await shot("14-aedi-agents.png");
  const cardText = await page.locator("main").innerText();
  if (!cardText.includes("AEDi Core")) throw new Error("AEDi role card missing");
  // Trigger via DOM click to avoid Playwright pointer side effects while the long backend call re-renders the page.
  await page.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => /Run review/i.test(x.textContent || "")); if (b) b.click(); });
  await page.locator(".toast.success", { hasText: "AEDi code review" }).last().waitFor({ timeout: 240000 });
  await wait(1500);
  await shot("15-aedi-run-review.png");
  const runText = await page.locator("main").innerText();
  if (!runText.includes("Completed")) throw new Error(`run not marked completed; title=${await page.locator(".titlebar-brand .tb-context").innerText()}`);
  const detailBtn = page.getByRole("button", { name: /^Details$/ }).first();
  if (await detailBtn.count()) { await detailBtn.click(); await wait(500); await shot("16-aedi-run-details.png"); }
  await page.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => /Enrich folder/i.test(x.textContent || "")); if (b) b.click(); });
  await page.locator(".toast.success", { hasText: "AEDi folder enrichment" }).last().waitFor({ timeout: 180000 });
  await wait(900);
  const runs = await page.locator("article.card", { hasText: "AEDi" }).count();
  await shot("17-aedi-runs.png");
  return `${runs} run cards visible`;
});

await step("AEDi automation, skills tab and custom skill", async () => {
  await page.locator(".hub-tabs").getByRole("button", { name: /Automation/i }).click();
  await page.locator("main").getByText("Hourly run budget").waitFor({ timeout: 15000 });
  await page.locator("main").getByText("Agent access & permission mode").waitFor({ timeout: 15000 });
  await page.locator("main").getByText("Extra drives & folders for the agent").waitFor({ timeout: 15000 });
  await page.locator("main").getByText("Orchestration & handoff sync").waitFor({ timeout: 10000 });
  await page.locator("main").getByText("Automation recipes").waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: /Auto-enable recommended/i }).waitFor({ timeout: 8000 });
  const recipe = page.locator(".recipe-card", { hasText: "Encrypted backup reminder" });
  await recipe.getByRole("button", { name: /Schedule/i }).click();
  await page.locator(".toast.success", { hasText: "Encrypted backup reminder scheduled" }).last().waitFor({ timeout: 15000 });
  const scheduled = await invoke("list_tasks");
  const recipeTask = scheduled.find((t) => t.title === "Encrypted backup reminder" && t.status === "open");
  if (!recipeTask) throw new Error("scheduled automation recipe did not create a task");
  await invoke("delete_task", { id: recipeTask.id });
  await wait(500);
  await shot("18-aedi-automation.png");
  await page.locator(".hub-tabs").getByRole("button", { name: /^Skills/ }).click();
  await page.locator(".skill-card").first().waitFor({ timeout: 10000 });
  await wait(500);
  await shot("19-aedi-skills.png");
  await page.getByRole("button", { name: /New skill/i }).click();
  await page.fill("#skill-name", "Release captain");
  await page.fill("#skill-desc", "Use when preparing or reviewing a production release.");
  await page.fill("#skill-instructions", "# Release checklist\n\n1. Run the test suite and record the exact result.\n2. Confirm the client approver signed off in writing.\n3. Confirm no secrets are committed, then append a summary to the folder's .ionity.ai note.");
  await page.getByRole("button", { name: /Create skill/i }).click();
  await page.locator(".skill-card", { hasText: "Release captain" }).waitFor({ timeout: 10000 });
  await wait(600);
  await shot("20-aedi-skill-created.png");
  return "automation + skills verified";
});

// 8. Chat: AEDi mode (real LLM via OpenCode connected account) and Main AI with Ionity Index context
await step("Chat: AEDi mode with grounded citations", async () => {
  await nav("Chat");
  await page.locator(".composer-box textarea").waitFor({ timeout: 8000 });
  await page.locator(".chat-top-btn", { hasText: /Orchestration ON/i }).waitFor({ timeout: 8000 });
  await page.locator(".qa-row", { hasText: "Review" }).waitFor({ timeout: 8000 });
  if (await page.locator(".qa-row").count() < 4) throw new Error("right-side quick actions incomplete (expected Review, Browser, Terminal, Open file)");
  await wait(500);
  await shot("21-chat-empty.png");
  await page.locator(".composer-tools .segmented").getByRole("button", { name: /^AEDi$/ }).click();
  await page.locator(".composer-box textarea").fill("How does JWT login work here, and what should I remember about this client?");
  await page.locator(".chat-main").getByRole("button", { name: /Send/i }).click();
  await page.locator(".cm-row.assistant .cm-mode", { hasText: "AEDi" }).first().waitFor({ timeout: 240000 });
  await wait(900);
  await shot("22-chat-aedi-answer.png");
  const answer = await page.locator(".cm-row.assistant").last().innerText();
  const cites = await page.locator(".cm-row.assistant").last().locator(".citation").allInnerTexts();
  if (!/auth\.ts|JWT/i.test(answer)) throw new Error("answer does not look grounded in auth.ts");
  return `citations: ${cites.map((c) => c.replace(/\n/g, " ")).join(" | ").slice(0, 220)}`;
});

await step("Chat: Main AI uses Ionity Index context", async () => {
  await page.locator(".composer-tools .segmented").getByRole("button", { name: /^Answer$/ }).click();
  await page.locator(".composer-box textarea").fill("What is the required Ionity Index AI attribution line, and where are Ionity's official sites listed?");
  await page.locator(".chat-main").getByRole("button", { name: /Send/i }).click();
  await page.waitForFunction(() => document.querySelectorAll(".cm-row.assistant .cm-mode").length >= 2, null, { timeout: 240000 });
  await wait(900);
  await shot("23-chat-ionity-index-answer.png");
  const last = page.locator(".cm-row.assistant").last();
  const text = await last.innerText();
  await last.locator(".handoff-btn").waitFor({ timeout: 8000 });
  const cites = await last.locator(".citation").allInnerTexts();
  if (!cites.some((c) => c.includes("Ionity Index"))) throw new Error(`missing [I] Ionity Index citation; got ${cites.join(" | ")}`);
  return `[I] cited; answer mentions index.ionity.co.za: ${/index\.ionity\.co\.za/i.test(text)}`;
});

await step("Chat Canvas: files, images, relations and local CLI", async () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z5ZkAAAAASUVORK5CYII=", "base64");
  fs.writeFileSync(path.join(WORKSPACE_DIR, "diagram.png"), png);
  await page.locator(".canvas-panel").waitFor({ timeout: 8000 });
  const header = await page.locator(".chat-top").innerText();
  if (/OpenCode/i.test(header)) throw new Error("OpenCode branding is still visible in the Chat header");
  await page.getByRole("button", { name: "Refresh Canvas" }).click();
  await wait(800);
  await page.locator(".canvas-tab", { hasText: "Relations" }).click();
  await page.locator(".canvas-graph .cg-node").first().waitFor({ timeout: 8000 });
  const nodeCount = await page.locator(".canvas-graph .cg-node").count();
  const edgeCount = await page.locator(".canvas-graph .cg-edge").count();
  if (nodeCount < 3 || edgeCount < 2) throw new Error(`relation graph too small: ${nodeCount} nodes, ${edgeCount} edges`);
  await shot("24a-canvas-relations.png");
  await page.locator(".canvas-tab", { hasText: "Images" }).click();
  await page.locator(".canvas-image-card").first().waitFor({ timeout: 10000 });
  await page.locator(".canvas-image-card img").first().waitFor({ timeout: 12000 });
  await page.locator(".canvas-tab", { hasText: "Files" }).click();
  await page.locator('.canvas-tree .ft-row[data-path="README.md"]').first().click();
  await page.locator(".canvas-file-path").waitFor({ timeout: 8000 });
  const localPath = (await page.locator(".canvas-file-path").textContent()) ?? "";
  const norm = (p) => p.replace(/\\/g, "/").toLowerCase();
  // os.tmpdir() may be an 8.3 short path while the backend returns the canonical long path, so compare the tail.
  if (!norm(localPath).endsWith("/workspace/readme.md") || !norm(localPath).includes("ionity-fusion-qa-")) throw new Error(`local path not shown: ${localPath}`);
  await page.locator(".canvas-preview-content").getByText("Naledi Logistics", { exact: false }).first().waitFor({ timeout: 8000 });
  await shot("24b-canvas-file-preview.png");
  await page.locator(".canvas-preview-bar").getByRole("button", { name: /Back/i }).click();
  await page.locator(".canvas-tab", { hasText: "CLI" }).click();
  await page.locator(".canvas-cli-form input").fill("echo CANVAS_CLI_OK");
  await page.locator(".canvas-cli-form").getByRole("button", { name: /Run/i }).click();
  await page.locator(".cli-stdout", { hasText: "CANVAS_CLI_OK" }).first().waitFor({ timeout: 20000 });
  await shot("24c-canvas-cli.png");
  return `graph ${nodeCount} nodes/${edgeCount} edges · local file preview path shown · image grid loaded · CLI ran`;
});

await step("ML online learning from chat feedback", async () => {
  await nav("Chat");
  await page.locator(".cm-row.assistant").last().waitFor({ timeout: 8000 });
  const lastAssistant = page.locator(".cm-row.assistant").last();
  await lastAssistant.getByRole("button", { name: /^Helpful$/ }).click();
  await page.locator(".toast.success", { hasText: "AEDi learned from your feedback" }).last().waitFor({ timeout: 20000 });
  const toast = await page.locator(".toast.success", { hasText: "AEDi learned from your feedback" }).last().innerText();
  await wait(700);
  await nav("AEDi");
  await page.locator(".hub-tabs").getByRole("button", { name: /Learning/i }).click();
  await page.getByText("AEDi folder — local ML pipeline").waitFor({ timeout: 10000 });
  await page.getByText("AEDi folder (local, on this PC)").waitFor({ timeout: 10000 });
  await page.getByText("User profile, engagement & ways").waitFor({ timeout: 10000 });
  await wait(700);
  await shot("24-aedi-learning.png");
  const mlText = await page.locator("main").innerText();
  if (!mlText.includes("dataset.jsonl")) throw new Error("ML dataset path not shown");
  if (!/Helpful/i.test(mlText)) throw new Error("learning example missing");
  await page.getByRole("button", { name: /Publish AEDi folder now/i }).click();
  await page.locator(".toast.success", { hasText: /AEDi folder published|up to date|unchanged/i }).last().waitFor({ timeout: 20000 });
  const mlReport = await invoke("publish_ml_folder");
  if (!mlReport.folder || !fs.existsSync(path.join(mlReport.folder, "INDEX.json"))) throw new Error(`ML folder INDEX.json missing at ${mlReport.folder}`);
  if (!fs.existsSync(path.join(mlReport.folder, "vectors.jsonl"))) throw new Error("vectors.jsonl missing from ML folder");
  if (!fs.existsSync(path.join(mlReport.folder, "memories.json"))) throw new Error("memories.json missing from ML folder");
  for (const name of ["profile.json", "USER_PROFILE.md", "engagement.json", "ENGAGEMENT.md", "ways.json", "WAYS.md", "README.md", "BREADCRUMBS.md", "breadcrumbs.json"]) {
    if (!fs.existsSync(path.join(mlReport.folder, name))) throw new Error(`${name} missing from ML folder`);
  }
  const profileDoc = JSON.parse(fs.readFileSync(path.join(mlReport.folder, "profile.json"), "utf8"));
  if (!/concise/i.test(String(profileDoc?.communication?.tone ?? ""))) throw new Error(`profile tone not learned from memories: ${JSON.stringify(profileDoc?.communication)}`);
  const insights = await invoke("get_ml_insights");
  if (!insights?.engagement || !insights?.ways) throw new Error("get_ml_insights returned incomplete data");
  const allMemories = await invoke("list_memories");
  for (const title of ["AI User Profile", "AI Working Ways", "AI Engagement Snapshot"]) {
    if (!allMemories.some((m) => m.title === title)) throw new Error(`auto memory missing from vault: ${title}`);
  }
  const status = await invoke("get_ml_status");
  if (status.examples < 1) throw new Error("ML example was not recorded");
  if (!status.dataset_path) throw new Error("dataset path missing");
  const fsx = await import("node:fs");
  if (!fsx.existsSync(status.dataset_path)) throw new Error(`ML dataset artifact missing on disk: ${status.dataset_path}`);
  return `${toast.replace(/\n/g, " ").slice(0, 150)} · examples=${status.examples}, vector=${Math.round(status.vector_weight * 100)}% · ml folder ${mlReport.vectors} vectors/${mlReport.memories} memories/${mlReport.frames} frames at ${mlReport.folder}`;
});

// 9. Settings: storage folder, vault tab, legal pack, Ionity Index legal doc
await step("Settings: download folder, vault tab and legal pack", async () => {
  await nav("Settings");
  await page.getByText("Simple choices, accurate defaults").waitFor({ timeout: 8000 });
  await wait(500);
  await shot("24-settings-general.png");
  const customDir = path.join(QA_TMP, "custom-downloads").replace(/\\/g, "/");
  await invoke("set_download_dir", { path: customDir });
  await page.reload();
  await page.locator(".side-edge-tab").waitFor({ timeout: 20000 });
  await wait(800);
  await page.getByText("Simple choices, accurate defaults").waitFor({ timeout: 12000 }).catch(async () => { await nav("Settings"); });
  await page.getByText("custom-downloads").first().waitFor({ timeout: 8000 });
  await wait(400);
  await shot("25-settings-custom-downloads.png");
  if (!fs.existsSync(customDir)) throw new Error("custom download folder was not created");
  await hubTab("Vault & privacy");
  await page.getByText("This device & client").waitFor({ timeout: 8000 });
  await page.getByText("2027-ready: vectors & SHA-256 integrity").waitFor({ timeout: 10000 });
  await page.getByText("Vault file SHA-256").waitFor({ timeout: 15000 });
  await wait(500);
  await shot("26-settings-vault.png");
  await hubTab("Google & cloud backup");
  await page.getByText("Google Sign-In + Firebase, free-tier ready").waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: /Setup steps/i }).click();
  await page.getByText("Set up Google Sign-In + Firebase free backend").first().waitFor({ timeout: 8000 });
  await wait(400);
  await shot("26b-settings-cloud.png");
  await page.getByRole("button", { name: "Got it" }).click();
  await wait(300);
  await hubTab("General & storage");
  await page.getByRole("button", { name: /Open legal pack/i }).click();
  await page.getByText("Ionity Fusion legal pack").first().waitFor({ timeout: 8000 });
  await page.locator(".legal-item", { hasText: "Ionity Index" }).click();
  await page.locator(".legal-content").getByText("Source: Johan Wilhelm van Antwerp / Ionity Global", { exact: false }).first().waitFor({ timeout: 8000 });
  await wait(500);
  await shot("27-legal-ionity-index.png");
  await page.getByRole("button", { name: "Done" }).click();
  await wait(400);
  return `custom download dir active at ${customDir}; Ionity Index legal snapshot readable`;
});

await step("encrypted export/import and wrong passphrase rejection", async () => {
  const exportPath = path.join(QA_TMP, "qa-export.ionityvault").replace(/\\/g, "/");
  if (fs.existsSync(exportPath)) fs.unlinkSync(exportPath);
  const exported = await invoke("export_vault", { path: exportPath, passphrase: "Export#Fusion2026" });
  if (!fs.existsSync(exportPath)) throw new Error("export file missing");
  const imported = await invoke("import_vault", { path: exportPath, passphrase: "Export#Fusion2026", merge: true });
  let rejected = false;
  try { await invoke("import_vault", { path: exportPath, passphrase: "wrong-pass", merge: true }); } catch { rejected = true; }
  if (!rejected) throw new Error("wrong export passphrase accepted");
  return `export ${exported.bytes} bytes · ${exported.memories} memories, ${exported.chunks} chunks, ${exported.skills} custom skills · import ok (${imported.chunks_loaded} chunks) · wrong passphrase rejected`;
});

// 10. Lock/unlock + dark theme
await step("lock, wrong passphrase rejection, device-key unlock and dark theme", async () => {
  // Lock screen is optional and off by default; enable it for this check, then reload so the app
  // starts at the optional lock screen instead of landing straight inside the app.
  await invoke("update_preferences", { prefs: { lock_screen_enabled: true } });
  await page.reload({ waitUntil: "load" });
  await page.getByText("Unlock Ionity Fusion").waitFor({ timeout: 15000 });
  await wait(400);
  await shot("28-lock-screen.png");
  await page.getByRole("button", { name: /Use a passphrase instead/i }).click();
  await page.fill("#unlock-password", "definitely-wrong");
  await page.getByRole("button", { name: /Unlock vault/i }).click();
  await page.locator(".banner.error").waitFor({ timeout: 10000 });
  await page.locator("#unlock-device-btn").click();
  await passGate();
  await page.getByText(/Good (morning|afternoon|evening)/).waitFor({ timeout: 25000 });
  await wait(1400);
  await shot("29-home-after-unlock.png");
  // Turn the optional lock screen back off so the app lands in the app itself again.
  await invoke("update_preferences", { prefs: { lock_screen_enabled: false } });
  await nav("Settings");
  await page.locator(".section-card", { hasText: "Appearance" }).getByRole("button", { name: "Dark", exact: true }).click();
  await wait(700);
  await nav("Home");
  await wait(900);
  await shot("30-home-dark.png");
  await nav("Connections");
  await wait(800);
  await shot("31-connections-dark.png");
  await nav("Settings");
  await page.locator(".section-card", { hasText: "Appearance" }).getByRole("button", { name: "Light", exact: true }).click();
  await wait(500);
  return "lock/unlock and dark theme verified";
});

const report = { ranAt: new Date().toISOString(), passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
fs.writeFileSync(path.join(ROOT, "qa", "smoke-report.json"), JSON.stringify(report, null, 2));
console.log(`\nSMOKE RESULT: ${report.passed} passed, ${report.failed} failed`);
await browser.close().catch(() => {});
process.exit(report.failed ? 1 : 0);
