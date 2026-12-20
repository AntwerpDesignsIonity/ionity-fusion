// Build the "SOLID UNSEEN" references PDF from live Ionity Index data.
// Usage: node scripts/build-references.mjs
// Env: CHROMIUM_PATH (optional), INDEX_BASE (default https://index.ionity.co.za), OUT_PDF (optional)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST = path.join(ROOT, "dist");
const BASE = (process.env.INDEX_BASE || "https://index.ionity.co.za").replace(/\/+$/, "");
const OUT_PDF = process.env.OUT_PDF || path.join(DIST, "Ionity-Global-Johan-van-Antwerp-References.pdf");
const OUT_HTML = path.join(DIST, "references-source.html");

const esc = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const abs = (u) => (!u ? "" : /^https?:\/\//i.test(u) ? u : BASE + (u.startsWith("/") ? u : "/" + u));
const link = (url, text) => {
  const href = abs(url);
  if (!href) return esc(text ?? "");
  return `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text ?? href)}</a>`;
};
const truncate = (s, n) => {
  const t = String(s ?? "").trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t;
};
const dataUrl = (file) => `data:image/png;base64,${fs.readFileSync(file).toString("base64")}`;

async function getJson(apiPath) {
  const res = await fetch(BASE + apiPath, { headers: { "user-agent": "ionity-fusion-references-builder/1.0" } });
  if (!res.ok) throw new Error(`${apiPath} → HTTP ${res.status}`);
  return res.json();
}

function findChromium() {
  const candidates = [];
  const add = (p) => { if (p && fs.existsSync(p)) candidates.push(p); };
  add(process.env.CHROMIUM_PATH);
  try { add(chromium.executablePath()); } catch { /* ignore */ }
  const cacheRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || "", "ms-playwright") : "",
    process.platform === "win32" ? "C:/Users/Johan PC/AppData/Local/ms-playwright" : "",
    process.platform === "darwin" ? path.join(process.env.HOME || "", "Library/Caches/ms-playwright") : "",
    process.platform === "linux" ? path.join(process.env.HOME || "", ".cache/ms-playwright") : "",
  ].filter(Boolean);
  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const dir of dirs) {
      if (process.platform === "win32") {
        add(path.join(root, dir, "chrome-win64", "chrome.exe"));
        add(path.join(root, dir, "chrome-win", "chrome.exe"));
      } else if (process.platform === "darwin") {
        add(path.join(root, dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"));
        add(path.join(root, dir, "chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"));
      } else {
        add(path.join(root, dir, "chrome-linux64", "chrome"));
        add(path.join(root, dir, "chrome-linux", "chrome"));
      }
    }
  }
  return candidates[0] || null;
}

function parseBullet(line) {
  const m = String(line).match(/^(.*?):\s*(https?:\/\/\S+)\s*$/);
  if (m) return `${esc(m[1])} — ${link(m[2], m[2])}`;
  const m2 = String(line).match(/^(.*?):\s*(\S+)$/);
  if (m2) return `${esc(m2[1])} — <span class="mono">${esc(m2[2])}</span>`;
  return esc(line);
}

async function main() {
  fs.mkdirSync(DIST, { recursive: true });
  console.log(`Fetching live Ionity Index data from ${BASE} …`);
  const [sites, socials, repos, gallery, assets, licenses, markets, security] = await Promise.all([
    getJson("/api/sites"),
    getJson("/api/socials"),
    getJson("/api/repos"),
    getJson("/api/gallery"),
    getJson("/api/assets"),
    getJson("/api/licenses"),
    getJson("/api/markets"),
    getJson("/api/security"),
  ]);

  const generated = new Date();
  const generatedLabel = generated.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" });
  const generatedIso = generated.toISOString();

  const publicRepos = repos.repositories.filter((r) => r.clickable && r.url);
  const privateRepos = repos.repositories.filter((r) => !r.clickable || !r.url);
  const publicByOrg = new Map();
  for (const r of publicRepos) {
    if (!publicByOrg.has(r.org)) publicByOrg.set(r.org, []);
    publicByOrg.get(r.org).push(r);
  }
  const privateByOrg = new Map();
  const privateByPillar = new Map();
  for (const r of privateRepos) {
    privateByOrg.set(r.org, (privateByOrg.get(r.org) || 0) + 1);
    const pillar = r.pillar || "Uncategorised";
    privateByPillar.set(pillar, (privateByPillar.get(pillar) || 0) + 1);
  }
  const sitesByGroup = new Map();
  for (const s of sites.sites) {
    const g = s.group || "Other";
    if (!sitesByGroup.has(g)) sitesByGroup.set(g, []);
    sitesByGroup.get(g).push(s);
  }
  const socialsByGroup = new Map();
  for (const s of socials.profiles) {
    const g = s.group || "Other";
    if (!socialsByGroup.has(g)) socialsByGroup.set(g, []);
    socialsByGroup.get(g).push(s);
  }
  // Gallery: spread a representative selection across all collections.
  const galByCollection = new Map();
  for (const img of gallery.images) {
    const c = img.collection || "Gallery";
    if (!galByCollection.has(c)) galByCollection.set(c, []);
    galByCollection.get(c).push(img);
  }
  const selectedImages = [];
  const perCollection = 2;
  for (const [collection, list] of galByCollection) {
    const step = Math.max(1, Math.floor(list.length / perCollection));
    for (let i = 0; i < list.length && selectedImages.length < 16; i += step) {
      const img = list[i];
      if (!selectedImages.includes(img)) selectedImages.push(img);
      if (selectedImages.filter((x) => x.collection === collection).length >= perCollection) break;
    }
  }

  const logoFile = path.join(ROOT, "public", "brand", "app-icon-256.png");
  const logoData = fs.existsSync(logoFile) ? dataUrl(logoFile) : "";

  const stats = [
    { n: sites.count ?? sites.sites.length, label: "Public websites & portals", sub: `${sitesByGroup.size} groups` },
    { n: socials.count ?? socials.profiles.length, label: "Social & identity profiles", sub: `${socialsByGroup.size} groups` },
    { n: repos.total_matching_repos ?? repos.repositories.length, label: "Repositories tracked", sub: `${repos.public_clickable_count} public clickable · ${repos.private_nonclickable_count} private (count only)` },
    { n: repos.gists?.length ?? 0, label: "Public gists", sub: "Code snippets & identifiers" },
    { n: gallery.total_images ?? gallery.images.length, label: "Gallery images", sub: `${gallery.collections?.length ?? 0} collections` },
    { n: assets.official_logos?.length ?? 0, label: "Official brand logos", sub: `${assets.bundled_svgs?.length ?? 0} bundled SVGs` },
    { n: licenses.licenses?.length ?? 0, label: "Governance & licence documents", sub: "Policy 986 AED · License AED 900" },
    { n: markets.markets?.length ?? 0, label: "Market sectors", sub: `${markets.geographic_corridors?.length ?? 0} geographic corridors` },
    { n: security.count ?? security.systems?.length ?? 0, label: "Security systems documented", sub: "Public capability posture only" },
  ];

  const toc = [
    ["identity", "1. Identity, entities & governance"],
    ["stats", "2. SOLID UNSEEN — footprint at a glance"],
    ["sites", "3. Public websites & portals"],
    ["socials", "4. Social, identity & developer profiles"],
    ["repos", "5. Public repositories & private counts"],
    ["gallery", "6. Gallery & visual evidence"],
    ["assets", "7. Official brand assets & logos"],
    ["licenses", "8. Licences, Policy 986 AED & IP governance"],
    ["markets", "9. Markets, sectors & corridors"],
    ["security", "10. Security & sovereign infrastructure"],
    ["microsoft", "11. Microsoft ecosystem — public links & pending items"],
    ["verify", "12. How to verify & canonical links"],
  ];

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Ionity Global · Johan Wilhelm van Antwerp — References (SOLID UNSEEN)</title>
<style>
  :root {
    --ink: #0b1630; --ink-2: #26344f; --muted: #5a6880; --line: #d9e2f0;
    --brand: #1565c0; --brand-2: #0ea5e9; --violet: #5b3df5; --surface: #f5f8fd; --white: #ffffff;
    --green: #0f7b4e; --amber: #9a5b00;
  }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: "Segoe UI", "Inter", system-ui, -apple-system, sans-serif; color: var(--ink); font-size: 10.4pt; line-height: 1.5; background: #fff; }
  a { color: var(--brand); text-decoration: none; overflow-wrap: anywhere; }
  a:hover { text-decoration: underline; }
  .mono { font-family: "Cascadia Mono", "JetBrains Mono", Consolas, monospace; font-size: 8.6pt; }
  h1, h2, h3, h4 { margin: 0; line-height: 1.2; color: var(--ink); }
  h2.section-title { font-size: 19pt; margin: 0 0 4pt; letter-spacing: -0.01em; }
  h3 { font-size: 12.5pt; margin: 12pt 0 6pt; color: var(--brand); }
  h4 { font-size: 10.5pt; margin: 9pt 0 4pt; }
  p { margin: 0 0 6pt; }
  ul { margin: 0 0 8pt; padding-left: 15pt; }
  li { margin-bottom: 3pt; }
  .cover { position: relative; min-height: 255mm; padding: 14mm 12mm 10mm; color: #fff; overflow: hidden; border-radius: 18px;
    background: radial-gradient(circle at 12% 8%, rgba(56,189,248,.38), transparent 42%), radial-gradient(circle at 88% 14%, rgba(124,58,237,.42), transparent 46%), linear-gradient(150deg, #04122b 0%, #0a2a5c 48%, #0d4fa3 100%); page-break-after: always; }
  .cover::after { content: ""; position: absolute; inset: -30%; background: linear-gradient(115deg, transparent 42%, rgba(255,255,255,.10) 50%, transparent 58%); transform: rotate(-8deg); pointer-events: none; }
  .cover-top { display: flex; align-items: center; gap: 12pt; }
  .cover-logo { width: 54pt; height: 54pt; border-radius: 14pt; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.3); display: flex; align-items: center; justify-content: center; }
  .cover-logo img { width: 40pt; height: 40pt; object-fit: contain; }
  .cover-brand b { display: block; font-size: 17pt; letter-spacing: .02em; }
  .cover-brand span { font-size: 9.5pt; opacity: .82; letter-spacing: .12em; text-transform: uppercase; }
  .cover-kicker { margin-top: 22mm; font-size: 10pt; letter-spacing: .28em; text-transform: uppercase; color: #9bdcff; font-weight: 700; }
  .cover h1 { font-size: 54pt; letter-spacing: .04em; margin: 6pt 0 4pt; color: #fff; font-weight: 800; line-height: .95; }
  .cover .cover-sub { font-size: 15pt; font-weight: 500; color: #dbeafe; max-width: 150mm; margin-bottom: 10pt; }
  .cover .cover-desc { font-size: 10.4pt; color: #c7dcf8; max-width: 150mm; }
  .cover-meta { margin-top: 16mm; display: grid; grid-template-columns: 1fr 1fr; gap: 8pt 14pt; max-width: 168mm; }
  .cover-meta div { padding: 8pt 10pt; border: 1px solid rgba(255,255,255,.22); border-radius: 10pt; background: rgba(4, 14, 38, .32); }
  .cover-meta small { display: block; font-size: 7.6pt; text-transform: uppercase; letter-spacing: .13em; color: #8fc7ff; margin-bottom: 2pt; }
  .cover-meta b { font-size: 10.4pt; color: #fff; }
  .cover-foot { margin-top: 12mm; font-size: 8.4pt; color: #a9c7ec; border-top: 1px solid rgba(255,255,255,.2); padding-top: 7pt; display: flex; justify-content: space-between; gap: 10pt; }
  .page-section { margin-top: 14pt; }
  .lead { font-size: 11pt; color: var(--ink-2); }
  .eyebrow { font-size: 8pt; text-transform: uppercase; letter-spacing: .14em; color: var(--brand); font-weight: 700; margin-bottom: 4pt; }
  .muted { color: var(--muted); }
  .small { font-size: 8.8pt; }
  .badge { display: inline-block; font-size: 7.6pt; font-weight: 700; padding: 1.5pt 6pt; border-radius: 99px; background: #e8effb; color: #1d4f91; border: 1px solid #cfdcf2; white-space: nowrap; }
  .badge.green { background: #e5f5ec; color: #0f6b43; border-color: #bde4cf; }
  .badge.amber { background: #fff3df; color: #8a5200; border-color: #f2d49f; }
  .badge.violet { background: #efeaff; color: #4c2fc4; border-color: #d7ccfb; }
  .badge.red { background: #fdecec; color: #9b1c1c; border-color: #f3c6c6; }
  .card { border: 1px solid var(--line); border-radius: 11pt; padding: 10pt 12pt; background: var(--white); margin-bottom: 9pt; page-break-inside: avoid; }
  .card.soft { background: var(--surface); }
  .callout { border: 1px solid #c9dcf5; border-left: 4px solid var(--brand); background: #f3f8ff; border-radius: 8pt; padding: 8pt 11pt; margin: 8pt 0 10pt; page-break-inside: avoid; }
  .callout.amber { border-color: #f1d6a4; border-left-color: #d98200; background: #fff9ee; }
  .callout.green { border-color: #bfe4cf; border-left-color: #0f7b4e; background: #f3fbf6; }
  .callout.violet { border-color: #d7ccfb; border-left-color: #5b3df5; background: #f8f5ff; }
  .stat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8pt; margin: 8pt 0 12pt; }
  .stat { border: 1px solid var(--line); border-radius: 11pt; padding: 10pt 11pt; background: linear-gradient(180deg, #fff, #f6f9fe); page-break-inside: avoid; }
  .stat .n { font-size: 24pt; font-weight: 800; color: var(--brand); line-height: 1; letter-spacing: -0.02em; }
  .stat .label { font-weight: 700; font-size: 9.8pt; margin-top: 5pt; }
  .stat .sub { font-size: 8.2pt; color: var(--muted); margin-top: 2pt; }
  table { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-size: 9pt; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  th { text-align: left; font-size: 7.8pt; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); border-bottom: 1.5px solid var(--line); padding: 5pt 6pt; background: #f7faff; }
  td { border-bottom: 1px solid #e7edf7; padding: 5pt 6pt; vertical-align: top; }
  td.code { white-space: nowrap; font-family: "Cascadia Mono", Consolas, monospace; font-size: 8pt; color: var(--muted); }
  td.name { font-weight: 600; }
  td.desc { color: var(--ink-2); font-size: 8.6pt; }
  .two-col { column-count: 2; column-gap: 16pt; }
  .two-col .card { break-inside: avoid; }
  .repo-org { margin-bottom: 10pt; }
  .repo-org-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8pt; border-bottom: 1.5px solid var(--line); padding-bottom: 3pt; margin-bottom: 4pt; }
  .repo-org-head b { font-size: 11.5pt; color: var(--ink); }
  .repo-list { display: grid; grid-template-columns: 1fr 1fr; gap: 4pt 10pt; }
  .repo-item { border: 1px solid #e3eaf6; border-radius: 7pt; padding: 5pt 7pt; page-break-inside: avoid; background: #fbfdff; }
  .repo-item b { font-size: 9.2pt; }
  .repo-item .lang { font-size: 7.4pt; color: var(--muted); }
  .repo-item .desc { font-size: 8pt; color: var(--ink-2); margin-top: 1pt; }
  .gallery-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8pt; margin-top: 8pt; }
  .gal-card { border: 1px solid var(--line); border-radius: 9pt; overflow: hidden; background: #fff; page-break-inside: avoid; }
  .gal-card img { width: 100%; height: 86pt; object-fit: cover; background: #eef3fb; display: block; }
  .gal-card .gal-meta { padding: 5pt 7pt 6pt; }
  .gal-card .gal-title { font-size: 8.2pt; font-weight: 600; line-height: 1.3; }
  .gal-card .gal-col { font-size: 7pt; color: var(--muted); margin-top: 2pt; }
  .logo-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8pt; margin: 6pt 0 10pt; }
  .logo-card { border: 1px solid var(--line); border-radius: 9pt; padding: 7pt; background: #fff; page-break-inside: avoid; }
  .logo-card .logo-box { height: 58pt; display: flex; align-items: center; justify-content: center; background: #f4f7fc; border-radius: 6pt; overflow: hidden; }
  .logo-card.dark .logo-box { background: #0b1b36; }
  .logo-card img { max-width: 100%; max-height: 48pt; object-fit: contain; }
  .logo-card .logo-name { font-size: 7.8pt; margin-top: 4pt; font-weight: 600; line-height: 1.3; }
  .logo-card .logo-ent { font-size: 7pt; color: var(--muted); }
  .section-block { page-break-before: always; }
  .section-head { border-bottom: 2px solid var(--brand); padding-bottom: 6pt; margin-bottom: 9pt; display: flex; align-items: flex-end; justify-content: space-between; gap: 10pt; }
  .section-head .num { font-size: 9pt; font-weight: 800; color: var(--brand); letter-spacing: .12em; text-transform: uppercase; }
  .section-head .count { font-size: 8.4pt; color: var(--muted); white-space: nowrap; }
  .toc { margin-top: 8pt; }
  .toc a { display: flex; justify-content: space-between; gap: 10pt; padding: 6pt 8pt; border-bottom: 1px dashed var(--line); color: var(--ink); font-weight: 600; font-size: 10.4pt; }
  .toc a span:last-child { color: var(--muted); font-weight: 500; font-size: 8.6pt; }
  .toc a:hover { background: #f2f7ff; text-decoration: none; }
  .kv { display: grid; grid-template-columns: 44mm 1fr; gap: 4pt 8pt; font-size: 9.4pt; }
  .kv dt { color: var(--muted); font-weight: 600; }
  .kv dd { margin: 0; }
  .link-list li { margin-bottom: 4pt; }
  .pill-row { display: flex; flex-wrap: wrap; gap: 4pt; margin: 4pt 0 8pt; }
  .avoid-break { page-break-inside: avoid; }
  .section-lead { color: var(--ink-2); margin-bottom: 8pt; font-size: 10pt; }
  .footer-note { margin-top: 12pt; padding-top: 6pt; border-top: 1px solid var(--line); font-size: 8pt; color: var(--muted); }
</style>
</head>
<body>

<!-- ============================= COVER ============================= -->
<section class="cover">
  <div class="cover-top">
    <div class="cover-logo">${logoData ? `<img src="${logoData}" alt="Ionity" />` : ""}</div>
    <div class="cover-brand"><b>Ionity Global (Pty) Ltd</b><span>Antwerp Designs · AEDI Framework · Ionity Fusion</span></div>
  </div>
  <div class="cover-kicker">References · Public Footprint · Evidence Pack</div>
  <h1>SOLID<br/>UNSEEN</h1>
  <div class="cover-sub">Johan Wilhelm van Antwerp — Founder &amp; Lead Systems Architect</div>
  <p class="cover-desc">A verifiable index of public websites, social and developer identities, open repositories, brand assets, gallery works, governance licences and sovereign security capabilities across the Ionity Global and Antwerp Designs ecosystem.</p>
  <div class="cover-meta">
    <div><small>Founder &amp; Architect</small><b>Johan Wilhelm van Antwerp</b></div>
    <div><small>ORCID</small><b>0009-0005-7181-0347</b></div>
    <div><small>Ionity Global (Pty) Ltd</small><b>Reg. 2026/276325/07</b></div>
    <div><small>Antwerp Designs (Est. 2018)</small><b>Reg. 2018/649581/07</b></div>
    <div><small>Governance</small><b>Policy 986 AED · License AED 900</b></div>
    <div><small>Generated</small><b>${esc(generatedLabel)}</b></div>
  </div>
  <div class="cover-foot">
    <span>Source: live Ionity Index API · ${esc(BASE)}</span>
    <span>Public data only · private repository details withheld · ${esc(generatedIso.slice(0, 10))}</span>
  </div>
</section>

<!-- ============================= TOC ============================= -->
<section class="page-section" id="toc">
  <div class="eyebrow">Contents</div>
  <h2 class="section-title">What this pack proves</h2>
  <p class="lead">Every section is generated directly from the live Ionity Index API and canonical public endpoints, so links can be checked independently. Counts reflect the live index at generation time.</p>
  <nav class="toc">
    ${toc.map(([id, label]) => `<a href="#${id}"><span>${esc(label)}</span><span>${id === "identity" ? "About" : id === "stats" ? `${stats.length} metrics` : id === "sites" ? `${sites.sites.length} sites` : id === "socials" ? `${socials.profiles.length} profiles` : id === "repos" ? `${publicRepos.length} public · ${privateRepos.length} private (counts)` : id === "gallery" ? `${gallery.images.length} images` : id === "assets" ? `${assets.official_logos?.length ?? 0} logos` : id === "licenses" ? `${licenses.licenses?.length ?? 0} documents` : id === "markets" ? `${markets.markets?.length ?? 0} sectors` : id === "security" ? `${security.systems?.length ?? 0} systems` : id === "microsoft" ? "Public + pending" : "Verification"}</span></a>`).join("\n    ")}
  </nav>
  <div class="callout violet" style="margin-top:12pt">
    <b>How to read this pack.</b> Blue text is a live, clickable hyperlink. Repository names and descriptions of private work are deliberately withheld — only aggregate counts are shown, in line with Policy 986 AED and License AED 900 IP governance. Nothing in this pack exposes credentials, private source code, client data or internal endpoints.
  </div>
  <div class="callout">
    <b>Canonical machine-readable sources.</b> ${link(BASE + "/llms.txt", BASE + "/llms.txt")} · ${link(BASE + "/llms-full.txt", BASE + "/llms-full.txt")} · ${link(BASE + "/api/sites", BASE + "/api/sites")} · ${link(BASE + "/api/socials", BASE + "/api/socials")} · ${link(BASE + "/api/repos", BASE + "/api/repos")} · ${link(BASE + "/api/gallery", BASE + "/api/gallery")} · ${link(BASE + "/api/assets", BASE + "/api/assets")}
  </div>
</section>

<!-- ============================= 1 IDENTITY ============================= -->
<section class="section-block" id="identity">
  <div class="section-head"><div><div class="num">Section 01</div><h2 class="section-title">Identity, entities &amp; governance</h2></div><span class="count">ORCID verified researcher identifier</span></div>
  <div class="card soft">
    <dl class="kv">
      <dt>Founder &amp; Lead Architect</dt><dd><b>Johan Wilhelm van Antwerp</b></dd>
      <dt>Researcher identifier</dt><dd>ORCID ${link("https://orcid.org/0009-0005-7181-0347", "0009-0005-7181-0347")}</dd>
      <dt>Primary company</dt><dd><b>Ionity Global (Pty) Ltd</b> · Registration 2026/276325/07 · South Africa</dd>
      <dt>Heritage company</dt><dd><b>Antwerp Designs</b> · Established 2018 · Registration 2018/649581/07</dd>
      <dt>Framework</dt><dd>AEDI Framework (Agentic, Edge, Data &amp; Identity) · Ionity Fusion desktop AI workspace</dd>
      <dt>Identity hubs</dt><dd>${link("https://gravatar.com/ionity", "gravatar.com/ionity")} · ${link("https://www.linkedin.com/in/johanvanantwerp", "LinkedIn (personal)")} · ${link("https://www.linkedin.com/in/ionity", "LinkedIn (enterprise)")} · ${link("https://www.credly.com/users/antwerpdesigns/", "Credly credentials")}</dd>
      <dt>Governance</dt><dd><b>Policy 986 AED</b> (v7.3.1 · AEDPOL986M0149) and <b>License AED 900</b> — authorship, provenance, anti-leak and commercial licensing</dd>
      <dt>Master index</dt><dd>${link(BASE, BASE)} — public AI RAG, directory and 3D gateway</dd>
      <dt>Corporate site</dt><dd>${link("https://www.ionity.co.za", "https://www.ionity.co.za")} · ${link("https://www.ionity.today", "https://www.ionity.today")}</dd>
    </dl>
  </div>
  <div class="two-col">
    <div class="card"><h4>Operating pillars</h4><div class="pill-row">${(markets.organizational_pillars || []).map((p) => `<span class="badge">${esc(p)}</span>`).join("")}</div><p class="small muted">Delivery models: ${(markets.delivery_models || []).map(esc).join(" · ")}</p></div>
    <div class="card"><h4>What “SOLID UNSEEN” covers</h4><p class="small">The public footprint that can be verified without a login — sites, socials, open repositories, visual works, official brand assets, licences, market sectors and security posture — plus a Microsoft ecosystem section with public links and the exact items still pending login-gated verification.</p></div>
  </div>
  <div class="callout green">
    <b>Provenance note.</b> ORCID 0009-0005-7181-0347 is the academic researcher identifier for Johan Wilhelm van Antwerp. AEDstamp / AD-URIEL registry clearances are an internal enterprise verification registry and are explicitly distinct from ORCID.
  </div>
</section>

<!-- ============================= 2 STATS ============================= -->
<section class="section-block" id="stats">
  <div class="section-head"><div><div class="num">Section 02</div><h2 class="section-title">SOLID UNSEEN — footprint at a glance</h2></div><span class="count">Live Ionity Index · ${esc(generatedIso.slice(0, 10))}</span></div>
  <p class="section-lead">Ten independent signals of a real, long-running, multi-disciplinary engineering and creative practice — captured directly from the public index at generation time.</p>
  <div class="stat-grid">
    ${stats.map((s) => `<div class="stat"><div class="n">${esc(s.n)}</div><div class="label">${esc(s.label)}</div><div class="sub">${esc(s.sub)}</div></div>`).join("\n    ")}
  </div>
  <div class="card">
    <h4>Repository breakdown (public clickable vs private counts)</h4>
    <table>
      <thead><tr><th>Organisation</th><th>Public clickable</th><th>Private (count only)</th></tr></thead>
      <tbody>
        ${[...new Set([...publicByOrg.keys(), ...privateByOrg.keys()])].sort().map((org) => `<tr><td class="name">${esc(org)}</td><td>${publicByOrg.get(org)?.length ?? 0}</td><td>${privateByOrg.get(org) ?? 0}</td></tr>`).join("")}
      </tbody>
    </table>
    <p class="small muted">Repositories tracked: <b>${esc(repos.total_matching_repos)}</b> · public clickable: <b>${esc(repos.public_clickable_count)}</b> · private (non-clickable, count only): <b>${esc(repos.private_nonclickable_count)}</b> · gists: <b>${esc(repos.gists?.length ?? 0)}</b>. ${esc(repos.governance_note || "")}</p>
  </div>
  <div class="card">
    <h4>Private repositories by pillar (counts only)</h4>
    <div class="pill-row">${[...privateByPillar.entries()].sort((a, b) => b[1] - a[1]).map(([pillar, count]) => `<span class="badge">${esc(pillar)} · ${count}</span>`).join("")}</div>
    <p class="small muted">Individual private repository names, descriptions and URLs are intentionally not listed.</p>
  </div>
</section>

<!-- ============================= 3 SITES ============================= -->
<section class="section-block" id="sites">
  <div class="section-head"><div><div class="num">Section 03</div><h2 class="section-title">Public websites &amp; portals</h2></div><span class="count">${sites.sites.length} sites · ${sitesByGroup.size} groups</span></div>
  <p class="section-lead">All ${sites.sites.length} live web properties tracked by the Ionity Index, grouped by role in the ecosystem. Every URL is clickable.</p>
  ${[...sitesByGroup.entries()].map(([group, list]) => `
  <h3>${esc(group)} <span class="badge">${list.length}</span></h3>
  <table>
    <thead><tr><th style="width:13mm">Code</th><th style="width:52mm">Property</th><th>URL &amp; description</th></tr></thead>
    <tbody>
      ${list.map((s) => `<tr><td class="code">${esc(s.code || "—")}</td><td class="name">${esc(s.name)}${s.badge ? ` <span class="badge green">${esc(s.badge)}</span>` : ""}</td><td class="desc">${link(s.url, s.url)}<br/><span class="muted">${esc(s.desc || "")}</span></td></tr>`).join("")}
    </tbody>
  </table>`).join("\n  ")}
</section>

<!-- ============================= 4 SOCIALS ============================= -->
<section class="section-block" id="socials">
  <div class="section-head"><div><div class="num">Section 04</div><h2 class="section-title">Social, identity &amp; developer profiles</h2></div><span class="count">${socials.profiles.length} profiles · ${socialsByGroup.size} groups</span></div>
  <p class="section-lead">Every public profile and identity handle in the Ionity Index — including research registries, GitHub organisations, social channels, marketplaces and support platforms.</p>
  ${[...socialsByGroup.entries()].map(([group, list]) => `
  <h3>${esc(group)} <span class="badge">${list.length}</span></h3>
  <table>
    <thead><tr><th style="width:12mm">Code</th><th style="width:46mm">Platform</th><th style="width:36mm">Handle</th><th>Link &amp; notes</th></tr></thead>
    <tbody>
      ${list.map((s) => `<tr><td class="code">${esc(s.code)}</td><td class="name">${esc(s.platform)}</td><td class="mono">${esc(s.handle || "")}</td><td class="desc">${link(s.url, s.url)}<br/><span class="muted">${esc(s.desc || "")}</span></td></tr>`).join("")}
    </tbody>
  </table>`).join("\n  ")}
</section>

<!-- ============================= 5 REPOS ============================= -->
<section class="section-block" id="repos">
  <div class="section-head"><div><div class="num">Section 05</div><h2 class="section-title">Public repositories &amp; private counts</h2></div><span class="count">${publicRepos.length} public · ${repos.gists?.length ?? 0} gists · ${privateRepos.length} private (counts only)</span></div>
  <p class="section-lead">Public, clickable repositories tracked by the Ionity Index across all organisations. Private repositories are summarised by count and pillar in Section 02 — no private names or links are included.</p>
  <div class="callout"><b>Index repositories.</b> ${link("https://github.com/AntwerpDesignsIonity", "@AntwerpDesignsIonity")} · ${link("https://github.com/Ionity-Global", "@Ionity-Global")} · ${link("https://github.com/Ionity-Global-Pty-Ltd", "@Ionity-Global-Pty-Ltd")} · ${link("https://github.com/Antwerp-Ecosystem-Designs-Ionity", "@Antwerp-Ecosystem-Designs-Ionity")} · ${link("https://github.com/Shout-It-Now-South-Africa", "@Shout-It-Now-South-Africa")} · ${link("https://github.com/AntwerpDesignsIonity/ionity-fusion", "ionity-fusion (this desktop workspace)")}</div>
  ${[...publicByOrg.entries()].sort((a, b) => b[1].length - a[1].length).map(([org, list]) => `
  <div class="repo-org">
    <div class="repo-org-head"><b>${esc(org)}</b><span class="badge">${list.length} public clickable · ${privateByOrg.get(org) ?? 0} private (count only)</span></div>
    <div class="repo-list">
      ${list.map((r) => `<div class="repo-item"><b>${link(r.url, r.org + "/" + r.name)}</b>${r.lang ? ` <span class="lang">· ${esc(r.lang)}</span>` : ""}${r.updated ? ` <span class="lang">· updated ${esc(r.updated)}</span>` : ""}<div class="desc">${esc(truncate(r.desc || "", 170))}</div>${r.homepage ? `<div class="desc">${link(r.homepage, truncate(r.homepage, 64))}</div>` : ""}</div>`).join("")}
    </div>
  </div>`).join("\n  ")}
  <h3>Public gists <span class="badge">${repos.gists?.length ?? 0}</span></h3>
  <table>
    <thead><tr><th style="width:56mm">Title</th><th>Link</th><th style="width:28mm">Updated</th><th style="width:20mm">Public</th></tr></thead>
    <tbody>
      ${(repos.gists || []).map((g) => `<tr><td class="name">${esc(g.title)}</td><td class="desc">${g.clickable && g.url ? link(g.url, g.url) : `<span class="muted">${esc(g.id)} (private/not clickable)</span>`}</td><td class="code">${esc(g.updated || "")}</td><td>${g.public ? `<span class="badge green">Public</span>` : `<span class="badge">Private</span>`}</td></tr>`).join("")}
    </tbody>
  </table>
</section>

<!-- ============================= 6 GALLERY ============================= -->
<section class="section-block" id="gallery">
  <div class="section-head"><div><div class="num">Section 06</div><h2 class="section-title">Gallery &amp; visual evidence</h2></div><span class="count">${gallery.total_images ?? gallery.images.length} images · ${gallery.collections?.length ?? 0} collections · ${selectedImages.length} shown</span></div>
  <p class="section-lead">A representative visual sample across all ${gallery.collections?.length ?? 0} gallery collections (${(gallery.collections || []).map(esc).join(" · ")}). The full ${gallery.total_images ?? gallery.images.length}-image gallery is linked from every card and below.</p>
  <div class="callout"><b>Full gallery &amp; API:</b> ${link(BASE + "/api/gallery", BASE + "/api/gallery")} · ${link(BASE, BASE)}</div>
  <div class="gallery-grid">
    ${selectedImages.map((img) => `<div class="gal-card"><a href="${esc(abs(img.full_url || img.thumb_url))}" target="_blank" rel="noopener"><img src="${esc(abs(img.thumb_url || img.full_url))}" alt="${esc(img.title)}" /></a><div class="gal-meta"><div class="gal-title">${link(img.source_url || img.full_url, truncate(img.title, 92))}</div><div class="gal-col">${esc(img.collection || "")}${img.era ? ` · ${esc(img.era)}` : ""}${img.source_label ? ` · ${esc(img.source_label)}` : ""}</div></div></div>`).join("")}
  </div>
  <div class="footer-note">Collection sizes: ${[...galByCollection.entries()].map(([c, l]) => `${esc(c)} (${l.length})`).join(" · ")}.</div>
</section>

<!-- ============================= 7 ASSETS ============================= -->
<section class="section-block" id="assets">
  <div class="section-head"><div><div class="num">Section 07</div><h2 class="section-title">Official brand assets &amp; logos</h2></div><span class="count">${assets.official_logos?.length ?? 0} official logos · ${assets.bundled_svgs?.length ?? 0} bundled SVGs</span></div>
  <p class="section-lead">Official Ionity Global, AEDI and Antwerp Designs marks plus downloadable templates and design tokens. CDN vault: ${link(assets.cdn_vault, assets.cdn_vault)}.</p>
  <div class="logo-grid">
    ${(assets.official_logos || []).map((l) => `<div class="logo-card ${l.bg === "dark" ? "dark" : ""}"><div class="logo-box"><img src="${esc(abs(l.preview_url))}" alt="${esc(l.name)}" /></div><div class="logo-name">${link(l.download_url || l.png_url, l.name)}</div><div class="logo-ent">${esc(l.entity || "")} · ${esc(l.license || "")}</div></div>`).join("")}
  </div>
  ${(assets.sections || []).map((sec) => `<div class="card avoid-break"><h4>${link(sec.url, sec.title)}</h4><ul class="link-list small">${(sec.bullets || []).map((b) => `<li>${parseBullet(b)}</li>`).join("")}</ul></div>`).join("")}
  <div class="card"><h4>Bundled SVG set (${assets.bundled_svgs?.length ?? 0})</h4><ul class="link-list small two-col">${(assets.bundled_svgs || []).slice(0, 38).map((u) => `<li>${link(u, u.split("/").pop())}</li>`).join("")}</ul></div>
</section>

<!-- ============================= 8 LICENSES ============================= -->
<section class="section-block" id="licenses">
  <div class="section-head"><div><div class="num">Section 08</div><h2 class="section-title">Licences, Policy 986 AED &amp; IP governance</h2></div><span class="count">${licenses.licenses?.length ?? 0} documents · primary: ${esc(licenses.primary_governance || "Policy 986 AED")}</span></div>
  <p class="section-lead">The governance spine behind every Ionity Global and Antwerp Designs artefact: authorship, provenance, anti-leak, commercial licensing and AI output rules.</p>
  <div class="callout amber"><b>Primary governance:</b> ${esc(licenses.primary_governance || "Policy 986 AED v7.3.1 (AEDPOL986M0149)")}. Commercial use requires License AED 900 clearance; public viewing and academic citation are permitted with attribution to Johan Wilhelm van Antwerp (ORCID 0009-0005-7181-0347).</div>
  <table>
    <thead><tr><th style="width:13mm">Code</th><th style="width:54mm">Document</th><th>Scope, applicability &amp; links</th></tr></thead>
    <tbody>
      ${(licenses.licenses || []).map((l) => `<tr><td class="code">${esc(l.code)}</td><td class="name">${esc(l.name)}<div class="small muted">${esc(l.ref_id || "")}</div></td><td class="desc"><b>${esc(l.scope || "")}</b><br/><span class="muted">${esc(truncate(l.applies_to || "", 240))}</span>${l.summary ? `<br/>${esc(truncate(l.summary, 320))}` : ""}<br/>${l.url ? link(l.url, "Policy page") : ""}${l.url && l.pdf_url ? " · " : ""}${l.pdf_url ? link(l.pdf_url, "PDF") : ""}</td></tr>`).join("")}
    </tbody>
  </table>
</section>

<!-- ============================= 9 MARKETS ============================= -->
<section class="section-block" id="markets">
  <div class="section-head"><div><div class="num">Section 09</div><h2 class="section-title">Markets, sectors &amp; geographic corridors</h2></div><span class="count">${markets.markets?.length ?? 0} sectors · ${markets.geographic_corridors?.length ?? 0} corridors (${esc(markets.sectors_count ?? "")} / ${esc(markets.corridors_count ?? "")} indexed)</span></div>
  <p class="section-lead">From underground mining and precision medical implants to sovereign cloud modernisation, smart agriculture, PC hardware and games — the sectors where the practice has shipped.</p>
  ${(markets.markets || []).map((m) => `<div class="card avoid-break"><div class="row-between" style="display:flex;justify-content:space-between;gap:8pt;align-items:baseline"><h4 style="margin:0">${esc(m.code)} · ${esc(m.sector)}</h4><span class="badge">${esc(m.era || "")}</span></div><div class="small" style="margin-top:4pt"><b>Regions:</b> ${(m.regions || []).map(esc).join(" · ")}</div><div class="small" style="margin-top:3pt"><b>Sub-markets:</b> ${(m.sub_markets || []).map(esc).join(" · ")}</div><div class="small" style="margin-top:3pt"><b>Flagship systems:</b> ${(m.flagship_systems || []).map(esc).join(" · ")}</div><div class="pill-row" style="margin:5pt 0 0">${(m.delivery_models || []).map((d) => `<span class="badge green">${esc(d)}</span>`).join("")}</div></div>`).join("")}
  <h3>Geographic corridors</h3>
  <table>
    <thead><tr><th style="width:52mm">Region</th><th style="width:52mm">Locations</th><th>Focus</th></tr></thead>
    <tbody>
      ${(markets.geographic_corridors || []).map((c) => `<tr><td class="name">${esc(c.region)}</td><td class="desc">${esc(c.locations || "")}</td><td class="desc">${esc(c.focus || "")}</td></tr>`).join("")}
    </tbody>
  </table>
</section>

<!-- ============================= 10 SECURITY ============================= -->
<section class="section-block" id="security">
  <div class="section-head"><div><div class="num">Section 10</div><h2 class="section-title">Security &amp; sovereign infrastructure</h2></div><span class="count">${security.systems?.length ?? 0} systems · public capability posture only</span></div>
  <p class="section-lead">${esc(security.ip_governance || "Public capability & compliance posture only — proprietary source code and internal configurations are withheld.")}</p>
  ${(security.systems || []).map((s) => `<div class="card avoid-break"><div style="display:flex;justify-content:space-between;gap:8pt;align-items:baseline;flex-wrap:wrap"><h4 style="margin:0">${esc(s.code)} · ${esc(s.name)}</h4><span class="badge violet">${esc(s.domain || "")}</span></div><div class="small muted" style="margin-top:3pt">${esc(s.posture || "")}</div><p class="small" style="margin:4pt 0">${esc(s.summary || "")}</p><div class="pill-row" style="margin:0">${(s.standards || []).map((st) => `<span class="badge">${esc(st)}</span>`).join("")}${s.live_url ? `<span class="badge green">${link(s.live_url, "Live surface")}</span>` : ""}</div><div class="small muted" style="margin-top:4pt">${esc(s.ip_note || "")}</div></div>`).join("")}
</section>

<!-- ============================= 11 MICROSOFT ============================= -->
<section class="section-block" id="microsoft">
  <div class="section-head"><div><div class="num">Section 11</div><h2 class="section-title">Microsoft ecosystem — public links &amp; pending items</h2></div><span class="count">Public links + login-gated items marked clearly</span></div>
  <p class="section-lead">Ionity Global and Antwerp Designs work across the Microsoft ecosystem: Windows desktop utilities and PC hardware suites, Unreal Engine / Xbox releases, Azure AI Foundry and multi-TB AWS-to-Azure consolidations, Microsoft 365 / Copilot integrations and Microsoft Store publishing. The table below separates <b>publicly verifiable links</b> from items that remain <b>pending / login-gated</b>.</p>

  <h3>Publicly verifiable Microsoft-ecosystem links</h3>
  <table>
    <thead><tr><th style="width:52mm">Capability / project</th><th>Public link</th><th style="width:40mm">Evidence</th></tr></thead>
    <tbody>
      <tr><td class="name">FANZi — Windows fan, thermal &amp; RGB control suite</td><td class="desc">${link("https://github.com/AntwerpDesignsIonity/FANZi", "github.com/AntwerpDesignsIonity/FANZi")}<br/>${link("https://github.com/Ionity-Global-Pty-Ltd/FANZi-IO-nity", "github.com/Ionity-Global-Pty-Ltd/FANZi-IO-nity")}</td><td class="desc">Public repos · Windows desktop</td></tr>
      <tr><td class="name">FanControl.Releases &amp; AEDi FanControl</td><td class="desc">${link("https://github.com/AntwerpDesignsIonity/FanControl.Releases", "github.com/AntwerpDesignsIonity/FanControl.Releases")}<br/>${link("https://github.com/Antwerp-Ecosystem-Designs-Ionity/AEDi-FanControl-Ionity", "github.com/Antwerp-Ecosystem-Designs-Ionity/AEDi-FanControl-Ionity")}</td><td class="desc">Public repos · Windows</td></tr>
      <tr><td class="name">Windows app &amp; CLI tooling</td><td class="desc">${link("https://github.com/AntwerpDesignsIonity/win-app", "github.com/AntwerpDesignsIonity/win-app")}<br/>${link("https://github.com/AntwerpDesignsIonity/cli-copilot-windows-cli", "github.com/AntwerpDesignsIonity/cli-copilot-windows-cli")}<br/>${link("https://github.com/AntwerpDesignsIonity/winget-cli", "github.com/AntwerpDesignsIonity/winget-cli")}<br/>${link("https://github.com/Antwerp-Ecosystem-Designs-Ionity/PowerShell", "github.com/Antwerp-Ecosystem-Designs-Ionity/PowerShell")}</td><td class="desc">Public repos · Windows tooling</td></tr>
      <tr><td class="name">Windows game / UE5 release — Ionity Mario</td><td class="desc">${link("https://github.com/Ionity-Global/ionity-Mario-windows", "github.com/Ionity-Global/ionity-Mario-windows")}</td><td class="desc">Public repo · Windows build</td></tr>
      <tr><td class="name">Unreal Engine 5 MMORPG — The Valley releases</td><td class="desc">${link("https://github.com/Ionity-Global/the-valley-releases", "github.com/Ionity-Global/the-valley-releases")}</td><td class="desc">Public releases · UE5 / Xbox-capable</td></tr>
      <tr><td class="name">Windows / Microsoft edge &amp; IoT builds</td><td class="desc">${link("https://github.com/Ionity-Global/ionity-k10-edge", "github.com/Ionity-Global/ionity-k10-edge")}<br/>${link("https://github.com/AntwerpDesignsIonity/ionity-iot-rpi-controller", "github.com/AntwerpDesignsIonity/ionity-iot-rpi-controller (public)")}<br/>${link("https://github.com/Ionity-Global-Pty-Ltd/ionity-local-drive", "github.com/Ionity-Global-Pty-Ltd/ionity-local-drive")}</td><td class="desc">Public repos · edge / local</td></tr>
      <tr><td class="name">Microsoft 365 / Copilot / Power Platform MCP connectors in Ionity Fusion</td><td class="desc">${link("https://github.com/AntwerpDesignsIonity/ionity-fusion", "github.com/AntwerpDesignsIonity/ionity-fusion")} · ${link("https://index.ionity.co.za/llms-full.txt", "index.ionity.co.za/llms-full.txt")}</td><td class="desc">Public repo &amp; index · connectors authorize per user via MCP/OAuth</td></tr>
      <tr><td class="name">Azure / Microsoft cloud modernisation track record</td><td class="desc">${link(BASE + "/api/markets", BASE + "/api/markets")} · ${link(BASE + "/llms-full.txt", BASE + "/llms-full.txt")} (search “Azure”)</td><td class="desc">Machine-readable index · multi-TB AWS-to-Azure consolidations, Azure AI Foundry &amp; SQL ETL/data warehouses</td></tr>
      <tr><td class="name">Professional identity</td><td class="desc">${link("https://www.linkedin.com/in/johanvanantwerp", "linkedin.com/in/johanvanantwerp")} · ${link("https://www.linkedin.com/in/ionity", "linkedin.com/in/ionity")} · ${link("https://www.credly.com/users/antwerpdesigns/", "credly.com/users/antwerpdesigns")}</td><td class="desc">Public profiles &amp; credential wallet</td></tr>
    </tbody>
  </table>

  <h3>Pending / login-gated items (not yet publicly linked)</h3>
  <div class="callout amber">
    <b>Honest status:</b> the following Microsoft-ecosystem surfaces are <b>not</b> publicly indexed yet or sit behind a login, so they are listed as pending rather than claimed as verified:
    <ul style="margin-top:5pt">
      <li><b>Microsoft Partner Center public profile URL</b> — not found in the public Ionity Index; the Partner Center profile is login-gated. Add the public partner ID/profile URL once available.</li>
      <li><b>Microsoft Store publisher page / app listings</b> — Microsoft Store publishing is referenced (The Valley / PC utilities); public Store product URLs were not exposed by the Index API at generation time. Verify via ${link("https://apps.microsoft.com/", "apps.microsoft.com")} once listings are public.</li>
      <li><b>Microsoft Learn / MVP / certification transcript</b> — Microsoft credentials are login-gated; the public Credly wallet (${link("https://www.credly.com/users/antwerpdesigns/", "credly.com/users/antwerpdesigns")}) is the verification surface and now links Microsoft-ecosystem work from the Fusion Browser (tile “Connect for AI”).</li>
      <li><b>Azure AI Foundry project case studies &amp; customer references</b> — client-confidential and login-gated; only the capability summary in the public Index is shown.</li>
      <li><b>Microsoft 365 / Copilot / Teams / Outlook live connectors</b> — the Fusion Browser and MCP catalog include Microsoft 365 and GitHub Copilot connectors; they require each user’s own Microsoft sign-in at runtime and were not authenticated against a live tenant during this build.</li>
    </ul>
  </div>

  <div class="callout green">
    <b>Verification path for Microsoft reviewers.</b> Start at ${link("https://www.ionity.co.za", "www.ionity.co.za")} → ${link(BASE, "index.ionity.co.za")} → ${link(BASE + "/llms-full.txt", "llms-full.txt")} for the full machine-readable estate, then check the public GitHub repos above and ${link("https://github.com/AntwerpDesignsIonity/ionity-fusion", "ionity-fusion")} for the Windows desktop workspace (bundled OpenCode engine, MCP connectors, local AI &amp; DPAPI vault).
  </div>
</section>

<!-- ============================= 12 VERIFY ============================= -->
<section class="section-block" id="verify">
  <div class="section-head"><div><div class="num">Section 12</div><h2 class="section-title">How to verify &amp; canonical links</h2></div><span class="count">All links live at generation time</span></div>
  <div class="card soft">
    <dl class="kv">
      <dt>Master index</dt><dd>${link(BASE, BASE)}</dd>
      <dt>Machine-readable estate</dt><dd>${link(BASE + "/llms.txt", BASE + "/llms.txt")} · ${link(BASE + "/llms-full.txt", BASE + "/llms-full.txt")}</dd>
      <dt>Index APIs</dt><dd>${["sites", "socials", "repos", "gallery", "assets", "licenses", "markets", "security"].map((k) => link(`${BASE}/api/${k}`, `/api/${k}`)).join(" · ")}</dd>
      <dt>Researcher identifier</dt><dd>ORCID ${link("https://orcid.org/0009-0005-7181-0347", "0009-0005-7181-0347")}</dd>
      <dt>Policy &amp; licence</dt><dd>${link("https://index.ionity.co.za/policy-986", "Policy 986 AED")} · ${link("https://www.ionity.today/license.html", "License endpoint")}</dd>
      <dt>Desktop workspace</dt><dd>${link("https://github.com/AntwerpDesignsIonity/ionity-fusion", "github.com/AntwerpDesignsIonity/ionity-fusion")}</dd>
      <dt>Generated</dt><dd>${esc(generated.toISOString())} by <span class="mono">scripts/build-references.mjs</span></dd>
    </dl>
  </div>
  <div class="callout">
    <b>Suggested review order.</b>
    <ol style="margin:5pt 0 0;padding-left:16pt">
      <li>Verify identity: ORCID, LinkedIn, Gravatar and the two company registrations in Section 01.</li>
      <li>Spot-check 3–5 websites from Section 03 and 3–5 social profiles from Section 04.</li>
      <li>Open a few public repositories from Section 05 and confirm commit history; compare public/private counts.</li>
      <li>Review the gallery sample (Section 06), official logo assets (Section 07) and Policy 986 AED / License AED 900 governance (Section 08).</li>
      <li>For Microsoft ecosystem work, use the public links in Section 11 and treat the login-gated items as pending until a public URL is supplied.</li>
    </ol>
  </div>
  <div class="banner" style="margin-top:10pt;padding:9pt 11pt;border:1px solid var(--line);border-radius:9pt;background:#f7faff;font-size:8.8pt;color:var(--muted)">
    <b style="color:var(--ink)">Document control.</b> Ionity Global (Pty) Ltd · Antwerp Designs · Policy 986 AED (AEDPOL986M0149) · License AED 900 · Author: Johan Wilhelm van Antwerp (ORCID 0009-0005-7181-0347). Generated ${esc(generatedIso)} from ${esc(BASE)}. Public data only; private repositories are represented by counts only; no credentials or client secrets are included.
  </div>
</section>

</body>
</html>`;

  fs.writeFileSync(OUT_HTML, html, "utf8");
  console.log(`Wrote ${OUT_HTML} (${(html.length / 1024).toFixed(1)} KB)`);

  const executablePath = findChromium();
  if (!executablePath) throw new Error("No Chromium executable found. Set CHROMIUM_PATH to a Chrome/Chromium binary.");
  console.log(`Rendering PDF with ${executablePath} …`);
  const browser = await chromium.launch({ executablePath, headless: true, args: ["--disable-gpu", "--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 1600 } });
    page.setDefaultTimeout(90000);
    await page.goto(pathToFileURL(OUT_HTML).href, { waitUntil: "load", timeout: 120000 });
    // Give remote thumbnails/logos time to arrive; broken images hide themselves.
    await page.waitForTimeout(2500);
    const headerTemplate = `<div style="width:100%;font-size:7px;color:#5a6880;padding:0 10mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif;"><span>Ionity Global (Pty) Ltd · Antwerp Designs · Johan Wilhelm van Antwerp — References</span><span>SOLID UNSEEN</span></div>`;
    const footerTemplate = `<div style="width:100%;font-size:7px;color:#5a6880;padding:0 10mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial,sans-serif;"><span>Public data only · Policy 986 AED · License AED 900</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
    await page.pdf({
      path: OUT_PDF,
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate,
      footerTemplate,
      margin: { top: "15mm", bottom: "14mm", left: "10mm", right: "10mm" },
      preferCSSPageSize: false,
      outline: true,
      tagged: true,
    });
  } finally {
    await browser.close();
  }
  const size = fs.statSync(OUT_PDF).size;
  console.log(`Wrote ${OUT_PDF} (${(size / 1024).toFixed(1)} KB)`);
  console.log(`Counts: sites=${sites.sites.length}, socials=${socials.profiles.length}, publicRepos=${publicRepos.length}, privateRepos=${privateRepos.length}, gists=${repos.gists?.length ?? 0}, gallery=${gallery.images.length}, logos=${assets.official_logos?.length ?? 0}, licenses=${licenses.licenses?.length ?? 0}, markets=${markets.markets?.length ?? 0}, security=${security.systems?.length ?? 0}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
