// Ionity Fusion Capture — Chrome/Chromium extension end-to-end smoke test (offline OCR + native bridge).
// Prerequisites:
//   1. Register the native host for the packaged app: pwsh scripts\install-native-host.ps1 -ExePath ..\dist\IonityFusion.exe
//   2. Set IONITY_EXT_WORKSPACE to a throwaway workspace path and write %APPDATA%\com.ionity.fusion\settings.json
//      with {"active_workspace":"<that path>"} (the bridge reads settings.json; no vault unlock needed).
//   3. Optional: IONITY_CHROMIUM=<path to Chromium/Chrome executable that allows --load-extension>.
//      Playwright's bundled Chromium (npx playwright install chromium) is recommended.
import { chromium } from "playwright-core";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EXT = path.resolve("chrome-extension");
const EXT_ID = "opojoiifndlojbpiknledokhlcfinahn";
const SCREENS = path.join(os.tmpdir(), "ionity-extension-check");
fs.rmSync(SCREENS, { recursive: true, force: true });
fs.mkdirSync(SCREENS, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ionity-chrome-profile-"));
const ws = process.env.IONITY_EXT_WORKSPACE;
if (!ws) throw new Error("IONITY_EXT_WORKSPACE not set");

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Canva Brand Board — OCR Test</title></head>
<body style="margin:0;background:#ffffff;font-family:Arial,Helvetica,sans-serif;padding:48px;color:#0b1b33">
  <div style="max-width:1100px;border:6px solid #1565c0;padding:36px">
    <h1 style="font-size:86px;margin:0 0 18px;letter-spacing:2px">IONITY FUSION</h1>
    <p style="font-size:64px;margin:0 0 22px;font-weight:700">OCR TEST 2027</p>
    <p style="font-size:38px;margin:0">Canva design captured inside Chrome</p>
  </div>
</body></html>`;
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(html);
});
await new Promise((resolve) => server.listen(8765, "127.0.0.1", resolve));

let context;
const results = [];
async function check(name, fn) {
  try { const detail = await fn(); results.push({ name, ok: true }); console.log("PASS", name, "—", detail ?? ""); }
  catch (err) { results.push({ name, ok: false }); console.log("FAIL", name, "—", String(err?.message ?? err).split("\n")[0]); }
}

try {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.IONITY_CHROMIUM || "C:/Users/Johan PC/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe",
    headless: false,
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--window-size=1440,900",
    ],
  });
  const target = await context.newPage();
  await target.goto("http://127.0.0.1:8765/", { waitUntil: "domcontentloaded" });
  await target.waitForTimeout(800);

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`, { waitUntil: "domcontentloaded" });
  await panel.waitForFunction(() => document.getElementById("bridgeStatus")?.textContent !== "Checking…", null, { timeout: 15000 }).catch(() => {});
  await panel.waitForTimeout(300);

  await check("Extension loads at pinned ID and sees native bridge", async () => {
    const badge = await panel.locator("#bridgeStatus").textContent();
    if (!/Fusion connected/.test(badge || "")) throw new Error(`bridge status: ${badge}`);
    const title = await panel.title();
    if (!/Ionity Fusion Capture/.test(title)) throw new Error(`unexpected title ${title}`);
    return `sidepanel loaded · bridge: ${badge}`;
  });

  await target.bringToFront();
  await panel.evaluate(() => document.getElementById("captureBtn").click());

  await check("Capture page + screenshot from active tab", async () => {
    await panel.waitForFunction(() => {
      const title = document.getElementById("title")?.value || "";
      const shot = document.getElementById("shotWrap");
      const status = document.getElementById("status")?.textContent || "";
      return title.includes("Canva Brand Board") || /Captured/.test(status) || /failed/i.test(status);
    }, null, { timeout: 25000 });
    const data = await panel.evaluate(() => ({
      title: document.getElementById("title").value,
      url: document.getElementById("url").value,
      text: document.getElementById("text").value,
      shotVisible: !document.getElementById("shotWrap").classList.contains("hidden"),
      shotSrc: document.getElementById("shot").getAttribute("src") || "",
      status: document.getElementById("status").textContent,
    }));
    await panel.screenshot({ path: path.join(SCREENS, "ext-01-captured.png") });
    if (!data.title.includes("Canva Brand Board")) throw new Error(`title=${data.title}; status=${data.status}`);
    if (!data.text.includes("Canva design captured inside Chrome")) throw new Error("page text not extracted");
    if (!data.shotVisible || !data.shotSrc.startsWith("data:image/png;base64,")) throw new Error(`screenshot missing (status=${data.status})`);
    return `${data.title} · ${data.text.length} chars · screenshot ${Math.round(data.shotSrc.length / 1024)} KB`;
  });

  await check("Offline Tesseract OCR on screenshot", async () => {
    await panel.evaluate(() => document.getElementById("ocrBtn").click());
    await panel.waitForFunction(() => /OCR finished|OCR failed|found no text/.test(document.getElementById("status")?.textContent || ""), null, { timeout: 120000 });
    const data = await panel.evaluate(() => ({ status: document.getElementById("status").textContent, text: document.getElementById("text").value }));
    await panel.screenshot({ path: path.join(SCREENS, "ext-02-ocr.png") });
    if (!/OCR finished/.test(data.status)) throw new Error(data.status);
    if (!/IONITY|OCR TEST|2027|Canva/i.test(data.text)) throw new Error(`OCR text unexpected: ${data.text.slice(0, 120)}`);
    return `${data.status} · ${data.text.replace(/\s+/g, " ").slice(0, 80)}`;
  });

  await check("Send capture to Fusion native bridge (inbox + .ionity.ai)", async () => {
    await panel.evaluate(() => document.getElementById("sendBtn").click());
    await panel.waitForFunction(() => /Saved to|logged to|offline|bridge|error/i.test(document.getElementById("status")?.textContent || ""), null, { timeout: 20000 });
    const status = await panel.locator("#status").textContent();
    await panel.screenshot({ path: path.join(SCREENS, "ext-03-sent.png") });
    await new Promise((r) => setTimeout(r, 600));
    const inbox = path.join(ws, "inbox");
    const files = fs.existsSync(inbox) ? fs.readdirSync(inbox) : [];
    const notePath = path.join(ws, ".ionity.ai");
    const note = fs.existsSync(notePath) ? fs.readFileSync(notePath, "utf8") : "";
    if (!files.some((f) => f.endsWith(".md"))) throw new Error(`no markdown in inbox (${files.join(", ")}); status=${status}`);
    if (!files.some((f) => /\.(png|jpg)$/i.test(f))) throw new Error(`no screenshot in inbox (${files.join(", ")}); status=${status}`);
    if (!note.includes("Canva Brand Board")) throw new Error("capture was not logged to .ionity.ai");
    return `${status} · inbox: ${files.join(", ")}`;
  });

  await check("Save as files fallback buttons enabled", async () => {
    const disabled = await panel.evaluate(() => document.getElementById("saveBtn").disabled);
    if (disabled) throw new Error("Save as files is disabled");
    return "fallback available";
  });
} catch (err) {
  console.error("EXTENSION CHECK ERROR:", err?.message || err);
  results.push({ name: "harness", ok: false });
} finally {
  try { await Promise.race([context?.close(), new Promise((r) => setTimeout(r, 2500))]); } catch { /* ignore */ }
  try { server.close(); } catch { /* ignore */ }
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\nEXTENSION RESULT: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
