import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const EXT = path.resolve("chrome-extension");
const EXT_ID = "opojoiifndlojbpiknledokhlcfinahn";
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "ionity-chrome-profile-"));
const context = await chromium.launchPersistentContext(profile, {
  executablePath: "C:/Users/Johan PC/AppData/Local/ms-playwright/chromium-1248/chrome-win64/chrome.exe",
  headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run", "--no-default-browser-check"],
});
const panel = await context.newPage();
panel.on("console", (m) => console.log("CONSOLE", m.type(), m.text()));
panel.on("pageerror", (e) => console.log("PAGEERROR", e.message));
await panel.goto(`chrome-extension://${EXT_ID}/sidepanel.html`, { waitUntil: "domcontentloaded" });
await panel.waitForTimeout(1000);
console.log("badge:", await panel.locator("#bridgeStatus").textContent());
const result = await panel.evaluate(() => new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ timeout: true }), 8000);
  try {
    chrome.runtime.sendNativeMessage("com.ionity.fusion.bridge", { action: "ping" }, (resp) => {
      clearTimeout(timer);
      resolve({ resp, err: chrome.runtime.lastError?.message || null });
    });
  } catch (e) { clearTimeout(timer); resolve({ thrown: String(e) }); }
}));
console.log("native:", JSON.stringify(result));
const sw = context.serviceWorkers();
console.log("service workers:", sw.length, sw.map((w) => w.url()).join(", "));
await context.close();
fs.rmSync(profile, { recursive: true, force: true });
