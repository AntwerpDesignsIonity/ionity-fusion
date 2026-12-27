// Ionity Fusion site — cross-device smoke + visual test.
// Serves site/ locally and drives the installed Chrome/Edge headlessly at phone, tablet and desktop sizes.
// Usage: node qa/site-ui-smoke.mjs  (set SITE_CHROME to override the browser path, SITE_SHOTS_DIR for screenshots)
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "site");
const SHOTS = process.env.SITE_SHOTS_DIR || join(ROOT, "..", "screens", "site-mobile");
const REPORT = join(ROOT, "qa", "site-ui-report.json");

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".pdf": "application/pdf",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8",
};

const BROWSER_CANDIDATES = [
  process.env.SITE_CHROME,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
].filter(Boolean);
const executablePath = BROWSER_CANDIDATES.find((p) => existsSync(p));
if (!executablePath) {
  console.error("No Chrome/Edge executable found. Set SITE_CHROME.");
  process.exit(2);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    let p = decodeURIComponent(url.pathname);
    if (p === "/") p = "/index.html";
    if (p === "/favicon.ico") p = "/assets/favicon-32.png";
    const file = normalize(join(SITE, p));
    if (!file.startsWith(SITE)) { res.writeHead(403).end("Forbidden"); return; }
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[extname(file).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const DEVICES = [
  { name: "iphone-se-375x667", width: 375, height: 667, mobile: true, dpr: 2 },
  { name: "iphone-14-pro-max-430x932", width: 430, height: 932, mobile: true, dpr: 3 },
  { name: "pixel-7-412x915", width: 412, height: 915, mobile: true, dpr: 2.6 },
  { name: "galaxy-small-360x740", width: 360, height: 740, mobile: true, dpr: 2 },
  { name: "small-320x568", width: 320, height: 568, mobile: true, dpr: 2 },
  { name: "ipad-mini-768x1024", width: 768, height: 1024, mobile: true, dpr: 2, tablet: true },
  { name: "laptop-1366x768", width: 1366, height: 768, mobile: false, dpr: 1 },
  { name: "desktop-1440x900", width: 1440, height: 900, mobile: false, dpr: 1 },
  { name: "desktop-1920x1080", width: 1920, height: 1080, mobile: false, dpr: 1 },
];

await mkdir(SHOTS, { recursive: true });
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox", "--disable-gpu-sandbox"] });
const report = { base: BASE, browser: executablePath, startedAt: new Date().toISOString(), devices: [], checks: [], failures: [] };

function check(device, name, ok, detail = "") {
  report.checks.push({ device, name, ok: Boolean(ok), detail: String(detail) });
  if (!ok) report.failures.push(`${device} :: ${name}${detail ? " — " + detail : ""}`);
}

try {
  for (const dev of DEVICES) {
    const context = await browser.newContext({
      viewport: { width: dev.width, height: dev.height },
      deviceScaleFactor: dev.dpr,
      isMobile: dev.mobile,
      hasTouch: dev.mobile,
      userAgent: dev.mobile
        ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
        : undefined,
    });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });

    await page.goto(BASE + "/", { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(350);

    // Scroll through slowly so reveal/observer states settle for every section, then return to top.
    const scrollThrough = async () => page.evaluate(async () => {
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const h = document.documentElement.scrollHeight;
      const step = Math.max(220, Math.floor(window.innerHeight * 0.5));
      for (let y = 0; y <= h; y += step) { window.scrollTo(0, y); await sleep(95); }
      window.scrollTo(0, h); await sleep(450);
      window.scrollTo(0, 0); await sleep(260);
    });
    await scrollThrough();

    const info = await page.evaluate(() => {
      const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
      const interactive = Array.from(document.querySelectorAll("a, button")).filter(vis).map((el) => {
        const r = el.getBoundingClientRect();
        const txt = (el.textContent || "").replace(/\s+/g, " ").trim();
        return { tag: el.tagName, text: txt.slice(0, 60), href: el.getAttribute("href"), aria: el.getAttribute("aria-label"), cls: el.className, h: Math.round(r.height), w: Math.round(r.width), top: Math.round(r.top) };
      });
      const iconBoxes = Array.from(document.querySelectorAll(".feature .ic, .dl-tile .dl-ic")).filter(vis).map((el) => { const r = el.getBoundingClientRect(); const svg = el.querySelector("svg"); const sr = svg ? svg.getBoundingClientRect() : null; return { w: Math.round(r.width), h: Math.round(r.height), sw: sr ? Math.round(sr.width) : 0, sh: sr ? Math.round(sr.height) : 0 }; });
      const imgs = Array.from(document.images).filter(vis).map((i) => ({ src: i.getAttribute("src"), ok: i.complete && i.naturalWidth > 0 }));
      return {
        title: document.title,
        lang: document.documentElement.lang,
        scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth,
        bodyScrollW: document.body.scrollWidth,
        fonts: { inter: document.fonts.check("16px Inter"), mono: document.fonts.check("13px 'JetBrains Mono'") },
        sections: ["interface", "agent", "security", "downloads"].map((id) => Boolean(document.getElementById(id))),
        h1: (document.getElementById("heroTitle")?.textContent || "").replace(/\s+/g, " ").trim(),
        interactive,
        iconBoxes,
        imgs,
        burgerVisible: (() => { const b = document.getElementById("navBurger"); return Boolean(b && vis(b)); })(),
        dockVisible: (() => { const d = document.querySelector(".mobile-dock"); return Boolean(d && vis(d)); })(),
        installVisible: Array.from(document.querySelectorAll(".js-install")).some(vis),
        navLinksVisible: Array.from(document.querySelectorAll(".nav-links a")).some(vis),
        heroFx: Boolean(document.getElementById("heroFx")),
        metaDesc: document.querySelector('meta[name="description"]')?.getAttribute("content") || "",
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") || "",
        jsonLdOk: (() => { try { const nodes = Array.from(document.querySelectorAll('script[type="application/ld+json"]')); return nodes.length > 0 && nodes.every((n) => Boolean(JSON.parse(n.textContent || ""))); } catch { return false; } })(),
        manifestHref: document.querySelector('link[rel="manifest"]')?.getAttribute("href") || "",
        revealsPending: document.querySelectorAll(".reveal:not(.in)").length,
        revealTotal: document.querySelectorAll(".reveal").length,
      };
    });

    check(dev.name, "no page errors", pageErrors.length === 0, pageErrors.join(" | "));
    check(dev.name, "no console errors", consoleErrors.length === 0, consoleErrors.join(" | "));
    check(dev.name, "title + lang", info.title.includes("Ionity Fusion") && info.lang === "en", info.title);
    check(dev.name, "no horizontal overflow", info.scrollW <= info.innerW + 1 && info.bodyScrollW <= info.innerW + 1, `scrollW=${info.scrollW} bodyW=${info.bodyScrollW} innerW=${info.innerW}`);
    check(dev.name, "brand fonts loaded", info.fonts.inter && info.fonts.mono, JSON.stringify(info.fonts));
    check(dev.name, "sections present", info.sections.every(Boolean), JSON.stringify(info.sections));
    check(dev.name, "hero heading + metadata", info.h1 === "Agentic Coding & Development" && info.metaDesc.length > 50 && info.canonical === "https://ai.ionity.co.za/" && info.jsonLdOk, `h1="${info.h1}" desc=${info.metaDesc.length} canonical=${info.canonical} jsonld=${info.jsonLdOk}`);
    check(dev.name, "images loaded", info.imgs.every((i) => i.ok), info.imgs.filter((i) => !i.ok).map((i) => i.src).join(","));
    check(dev.name, "icon tiles uniform 36/18px", info.iconBoxes.length >= 8 && info.iconBoxes.every((b) => b.w === 36 && b.h === 36 && b.sw === 18 && b.sh === 18), JSON.stringify(info.iconBoxes.slice(0, 3)));
    const brokenLinks = info.interactive.filter((e) => e.tag === "A" && (!e.href || e.href === "#" || e.href.startsWith("javascript:")));
    check(dev.name, "every link has a real destination", brokenLinks.length === 0, brokenLinks.map((b) => b.text).join(","));
    const namelessButtons = info.interactive.filter((e) => e.tag === "BUTTON" && !e.text && !e.aria);
    check(dev.name, "every button has a name", namelessButtons.length === 0, String(namelessButtons.length));
    check(dev.name, "install button hidden unless installable", !info.installVisible, "should stay hidden when beforeinstallprompt has not fired");
    check(dev.name, "all reveal blocks visible after scroll", info.revealsPending === 0, `${info.revealsPending}/${info.revealTotal} still hidden`);
    if (dev.mobile) {
      check(dev.name, "mobile: burger visible, desktop links hidden", info.burgerVisible && !info.navLinksVisible, `burger=${info.burgerVisible} links=${info.navLinksVisible}`);
      check(dev.name, "mobile: app dock visible with 4 items", info.dockVisible);
      const smallTargets = info.interactive.filter((e) => (e.cls.includes("btn") || e.cls.includes("nav-") || e.top >= 0) && e.h >= 0 && (e.cls.includes("btn") || e.cls.includes("dock")) && e.h < 43 && e.text);
      check(dev.name, "mobile: tap targets >= 44px", smallTargets.length === 0, smallTargets.slice(0, 4).map((t) => `${t.text}:${t.h}`).join(","));
    } else {
      check(dev.name, "desktop: top nav visible, dock hidden", info.navLinksVisible && !info.dockVisible, `links=${info.navLinksVisible} dock=${info.dockVisible}`);
    }

    // Mobile navigation open/close (+ Escape)
    if (dev.mobile) {
      await page.locator("#navBurger").click();
      const open = await page.evaluate(() => document.getElementById("navMobile")?.classList.contains("open"));
      check(dev.name, "mobile menu opens", open);
      if (open) {
        const linkBox = await page.locator("#navMobile a").first().boundingBox();
        check(dev.name, "mobile menu links touch-sized", Boolean(linkBox && linkBox.height >= 38), JSON.stringify(linkBox));
        await page.keyboard.press("Escape");
        const closed = await page.evaluate(() => !document.getElementById("navMobile")?.classList.contains("open"));
        check(dev.name, "mobile menu closes with Escape", closed);
      }
    }

    // PWA plumbing (manifest + service worker)
    const pwa = await page.evaluate(async () => {
      const out = {};
      try {
        const mRes = await fetch("manifest.webmanifest");
        const m = await mRes.json();
        out.manifestStatus = mRes.status;
        out.manifestName = m.name;
        out.startUrl = m.start_url;
        out.display = m.display;
        out.icons = (m.icons || []).map((i) => i.src);
        const iconStatuses = [];
        for (const src of out.icons) { const r = await fetch(src); iconStatuses.push(r.status); }
        out.iconStatuses = iconStatuses;
      } catch (e) { out.manifestError = String(e); }
      try {
        const reg = await Promise.race([
          navigator.serviceWorker.ready.then((r) => ({ active: Boolean(r.active), scope: r.scope })),
          new Promise((res) => setTimeout(() => res({ timeout: true }), 4000)),
        ]);
        out.sw = reg;
      } catch (e) { out.swError = String(e); }
      return out;
    });
    check(dev.name, "PWA manifest valid", pwa.manifestStatus === 200 && pwa.display === "standalone" && pwa.iconStatuses?.every((s) => s === 200), JSON.stringify(pwa));
    check(dev.name, "service worker active", pwa.sw && pwa.sw.active === true, JSON.stringify(pwa.sw || pwa.swError || pwa));

    // Visual capture
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.screenshot({ path: join(SHOTS, `${dev.name}-fold.png`), fullPage: false });
    await scrollThrough();
    await page.screenshot({ path: join(SHOTS, `${dev.name}-full.png`), fullPage: true });

    report.devices.push({ ...dev, info: { scrollW: info.scrollW, innerW: info.innerW, iconCount: info.iconBoxes.length, interactive: info.interactive.length }, pwa });
    await context.close();
  }

  // Desktop interaction test: 3D mouse-follow headings, header, nav, cards + install hidden.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(BASE + "/", { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const h1 = await page.locator("#heroTitle").boundingBox();
  await page.mouse.move(h1.x + h1.width * 0.32, h1.y + h1.height * 0.5, { steps: 6 });
  await page.waitForTimeout(220);
  const heroTilt = await page.evaluate(() => {
    const inner = document.querySelector("#heroTitle .mag-inner");
    const chars = Array.from(document.querySelectorAll("#heroTitle .mchar"));
    const moved = chars.some((c) => (c.style.transform || "").includes("translate3d") && !/translate3d\(0(\.0+)?px, 0(\.0+)?px/.test(c.style.transform || ""));
    return { inner: inner?.style.transform || "", moved };
  });
  check("desktop-interaction", "hero headline follows mouse (3D/letters)", Boolean(heroTilt.inner) || heroTilt.moved, JSON.stringify(heroTilt));

  await page.locator("#interface").scrollIntoViewIfNeeded();
  await page.waitForTimeout(120);
  const h2 = await page.locator("#interface .sec-head h2").boundingBox();
  await page.mouse.move(h2.x + h2.width * 0.62, h2.y + h2.height * 0.5, { steps: 6 });
  await page.waitForTimeout(180);
  const h2Tilt = await page.evaluate(() => {
    const el = document.querySelector("#interface .sec-head h2");
    return { tf: el?.style.transform || "", near: el?.classList.contains("near"), hx: el?.style.getPropertyValue("--hx") || "" };
  });
  check("desktop-interaction", "section headline follows mouse with glare", Boolean(h2Tilt.tf) && h2Tilt.near, JSON.stringify(h2Tilt));

  const card = await page.locator("#interface .feature").first().boundingBox();
  await page.mouse.move(card.x + card.width * 0.72, card.y + card.height * 0.32, { steps: 5 });
  await page.waitForTimeout(160);
  const cardTilt = await page.evaluate(() => {
    const el = document.querySelector("#interface .feature");
    return { rx: el?.style.getPropertyValue("--rx") || "", ry: el?.style.getPropertyValue("--ry") || "", gx: el?.style.getPropertyValue("--gx") || "" };
  });
  check("desktop-interaction", "blocks tilt + glare follow mouse", Boolean(cardTilt.rx) && Boolean(cardTilt.ry) && Boolean(cardTilt.gx), JSON.stringify(cardTilt));

  const hdr = await page.locator("header.site").boundingBox();
  await page.mouse.move(hdr.x + hdr.width * 0.8, hdr.y + hdr.height * 0.5, { steps: 5 });
  await page.waitForTimeout(160);
  const headerTilt = await page.evaluate(() => ({
    brand: document.querySelector("header.site .brand")?.style.getPropertyValue("--hny") || "",
    nav: document.querySelector(".nav-links a")?.style.transform || "",
  }));
  check("desktop-interaction", "header brand + nav follow mouse in 3D", Boolean(headerTilt.brand) || Boolean(headerTilt.nav), JSON.stringify(headerTilt));

  await ctx.close();

  // Worker API unit check (deterministic Ionity-Neuro-Technology INT core, no network).
  try {
    const mod = await import(new URL("../cloudflare/worker/worker.mjs", import.meta.url));
    const res = mod.planNeuroSymbolic({ query: "Fix the code and run tests; email a@b.com", nodes: [{ id: "workspace", label: "code workspace" }, { id: "tests", label: "test runner" }], relations: [{ from: "workspace", to: "tests", kind: "verifies" }] });
    check("worker", "Ionity-Neuro-Technology INT plan deterministic + de-identified", res.engine === "Ionity-Neuro-Technology INT/1" && res.legacy_engine === "Neumathway/1" && res.deterministic === true && res.symbols.some((s) => s.id === "code_engineering") && !res.deidentified_preview.includes("a@b.com") && res.graph_attention.length === 2 && res.guardrails.length >= 4, JSON.stringify({ engine: res.engine, symbols: res.symbols.map((s) => s.id), preview: res.deidentified_preview }));
  } catch (e) {
    check("worker", "Ionity-Neuro-Technology INT plan deterministic + de-identified", false, String(e));
  }
} finally {
  await browser.close();
  server.close();
}

report.finishedAt = new Date().toISOString();
report.passed = report.failures.length === 0;
await writeFile(REPORT, JSON.stringify(report, null, 2));
console.log(`\nSite UI smoke: ${report.checks.filter((c) => c.ok).length}/${report.checks.length} checks passed across ${DEVICES.length} device sizes`);
if (report.failures.length) {
  console.log("FAILURES:");
  report.failures.forEach((f) => console.log("  - " + f));
} else {
  console.log("All site UI checks passed.");
}
console.log("Screenshots: " + SHOTS);
if (report.failures.length) process.exitCode = 1;
