// Ionity Fusion — site smoke & visual-fit test across Android, iPhone, tablet, laptop and desktop viewports.
// Usage: node qa/site-smoke.mjs [url]
//   default url: https://ai.ionity.co.za/?v=smoke (or set SITE_URL / pass file:/// path)
// Screenshots are written to %TEMP%/ionity-site-smoke (or SITE_SCREENSHOTS_DIR).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const url = process.argv[2] || process.env.SITE_URL || "https://ai.ionity.co.za/?v=smoke";
const outDir = process.env.SITE_SCREENSHOTS_DIR || path.join(os.tmpdir(), "ionity-site-smoke");
fs.mkdirSync(outDir, { recursive: true });

const candidates = [
  process.env.CHROME_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/microsoft-edge",
].filter(Boolean);
const executablePath = candidates.find((p) => fs.existsSync(p));

const devices = [
  { name: "android-360x800", width: 360, height: 800, mobile: true },
  { name: "iphone-390x844", width: 390, height: 844, mobile: true },
  { name: "tablet-768x1024", width: 768, height: 1024, mobile: true },
  { name: "laptop-1440x900", width: 1440, height: 900, mobile: false },
  { name: "desktop-1920x1080", width: 1920, height: 1080, mobile: false },
];

const fail = [];
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-sandbox", "--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
});

for (const d of devices) {
  const ctx = await browser.newContext({ viewport: { width: d.width, height: d.height }, deviceScaleFactor: d.mobile ? 2 : 1, isMobile: d.mobile, hasTouch: d.mobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  await page.goto(url, { waitUntil: "load", timeout: 45000 });
  await page.waitForTimeout(1200);
  const m = await page.evaluate(() => {
    const de = document.documentElement;
    const h1 = document.getElementById("heroTitle");
    const fx = document.getElementById("heroFx");
    const burger = document.getElementById("navBurger");
    const tips = document.querySelectorAll(".dl-tile .tip").length;
    const overflowEls = Array.from(document.querySelectorAll("body *")).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && (r.right > window.innerWidth + 2 || r.left < -2) && getComputedStyle(el).position !== "fixed";
    }).slice(0, 5).map((el) => `${el.tagName}.${String(el.className).slice(0, 24)}`);
    return {
      scrollW: de.scrollWidth, innerW: window.innerWidth,
      overflowEls,
      heroTitleVisible: !!h1 && h1.getBoundingClientRect().height > 20,
      fx: fx ? `${fx.width}x${fx.height}` : null,
      burgerShown: !!burger && getComputedStyle(burger).display !== "none",
      dlCols: getComputedStyle(document.querySelector(".dl-row")).gridTemplateColumns.split(" ").length,
      featureIcons: document.querySelectorAll(".feature .ic svg").length,
      dlTips: tips,
      dlCount: document.querySelectorAll(".dl-tile").length,
    };
  });
  const ok = m.scrollW <= m.innerW + 1 && m.overflowEls.length === 0 && m.heroTitleVisible && m.featureIcons >= 10 && m.dlCount === 3 && m.dlTips === 3 && errors.length === 0;
  if (!ok) fail.push({ device: d.name, metrics: m, errors });
  console.log(`${ok ? "PASS" : "FAIL"} ${d.name}`, JSON.stringify(m), errors.length ? `errors=${JSON.stringify(errors)}` : "");
  await page.screenshot({ path: path.join(outDir, `${d.name}.png`), fullPage: false });

  if (d.name === "iphone-390x844" && m.burgerShown) {
    await page.locator("#navBurger").click();
    await page.waitForTimeout(200);
    const openLinks = await page.locator("#navMobile.open a").count();
    const menuOk = openLinks >= 4;
    if (!menuOk) fail.push({ device: d.name, mobileMenuLinks: openLinks });
    console.log(`${menuOk ? "PASS" : "FAIL"} mobile menu links=${openLinks}`);
  }

  if (!d.mobile) {
    const h1 = page.locator("#heroTitle");
    const b = await h1.boundingBox();
    await page.mouse.move(b.x + b.width * 0.45, b.y + b.height * 0.5);
    await page.waitForTimeout(650);
    const charMove = await page.locator("#heroTitle .mchar").nth(4).evaluate((el) => el.style.transform || "");
    if (!charMove.includes("translate3d") && !charMove.includes("matrix")) fail.push({ device: d.name, magneticHero: charMove });
    console.log(`${charMove ? "PASS" : "FAIL"} magnetic headline (${d.name}) ${charMove.slice(0, 70)}`);
    const h2 = page.locator(".sec-head h2").first();
    await h2.scrollIntoViewIfNeeded();
    await page.waitForTimeout(650);
    const hb = await h2.boundingBox();
    if (hb) {
      await page.mouse.move(hb.x + hb.width * 0.55, hb.y + hb.height * 0.5);
      await page.waitForTimeout(300);
      const near = await h2.evaluate((el) => el.classList.contains("near") || !!el.style.transform);
      if (!near) fail.push({ device: d.name, h2Follow: false });
      console.log(`${near ? "PASS" : "FAIL"} section headline 3D follow (${d.name})`);
    }
  }
  await ctx.close();
}

await browser.close();
if (fail.length) {
  console.error("SITE SMOKE FAILED:", JSON.stringify(fail, null, 2));
  process.exit(1);
}
console.log(`SITE SMOKE PASSED across ${devices.length} viewports · screenshots: ${outDir}`);
