#!/usr/bin/env python3
"""Build the Ionity Fusion static product/AEO pages from one branded template.

Generates root-level pages in site/: download, pricing, faq, compare, trust, changelog,
cli, local-memory, vault, mcp, plus security.txt, .well-known/agent.json, llms-full.txt,
humans.txt and sitemap.xml. Run from the repository root: python scripts/build_site_pages.py
"""
import html as html_lib
import io
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
SITE.mkdir(parents=True, exist_ok=True)
VERSIONS = json.loads((ROOT / "versions.json").read_text(encoding="utf-8"))
APP_VERSION = VERSIONS["app"]["version"]
BUILD_DATE = VERSIONS["app"]["build"]
UPDATED = VERSIONS["updated"]
BASE = "https://ai.ionity.co.za"
CONTACT = "ai@ionity.today"
PHONE = "+27 646 999 877"
REPO = "https://github.com/AntwerpDesignsIonity/ionity-fusion"
APP_TAG = VERSIONS["app"].get("release", "").rstrip("/").split("/")[-1] or "v1.0.0"
RELEASES = f"{REPO}/releases/download/{APP_TAG}/"
SAME_AS = [
    "https://www.ionity.co.za",
    "https://github.com/AntwerpDesignsIonity",
    "https://github.com/AntwerpDesignsIonity/ionity-fusion",
    "https://github.com/Ionity-Global",
    "https://www.linkedin.com/in/ionity",
    "https://www.youtube.com/@Ionityglobal",
    "https://stackoverflow.com/users/30675785/johan-wilhelm-van-antwerp",
    "https://orcid.org/0009-0005-7181-0347",
]

PAGE_CSS = """
@font-face{font-family:"Inter";font-style:normal;font-weight:100 900;font-display:swap;src:url("assets/fonts/inter-latin-wght-normal.woff2") format("woff2-variations")}
@font-face{font-family:"JetBrains Mono";font-style:normal;font-weight:100 800;font-display:swap;src:url("assets/fonts/jetbrains-mono-latin-wght-normal.woff2") format("woff2-variations")}
:root{--blue:#1565c0;--blue-dark:#0d47a1;--cyan:#00a8e8;--navy:#0b1b33;--ink:#13233b;--ink-2:#3c4f6b;--muted:#64748b;--line:#e2e9f3;--line-2:#cfdbeb;--soft:#f6f9fd;--soft-2:#eef4fc;--mono:"JetBrains Mono",ui-monospace,"Cascadia Mono",Consolas,monospace}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;font-family:"Inter","Segoe UI",system-ui,-apple-system,Roboto,sans-serif;color:var(--ink);background:#fff;line-height:1.6;-webkit-font-smoothing:antialiased;background-image:radial-gradient(760px 340px at 50% -90px,rgba(21,101,192,.10),transparent 70%),radial-gradient(520px 280px at 90% 4%,rgba(0,168,232,.07),transparent 70%),radial-gradient(rgba(21,101,192,.055) 1px,transparent 1px);background-size:auto,auto,22px 22px;background-attachment:fixed}
body::before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(180deg,rgba(255,255,255,.25),rgba(255,255,255,.82) 55%,rgba(255,255,255,.94))}
a{color:var(--blue);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:980px;margin:0 auto;padding:0 22px}
header.site{position:sticky;top:0;z-index:30;background:rgba(255,255,255,.84);backdrop-filter:blur(16px) saturate(1.2);border-bottom:1px solid var(--line)}
.nav{display:flex;align-items:center;gap:18px;min-height:60px;flex-wrap:wrap;padding:8px 0}
.brand{display:inline-flex;align-items:center;gap:8px}.brand img{height:20px;width:auto;display:block}
.links{display:flex;align-items:center;gap:16px;margin-left:auto;flex-wrap:wrap;font-size:13px;font-weight:600}
.links a{color:var(--ink-2)}.links a:hover{color:var(--blue);text-decoration:none}.links a.active{color:var(--blue)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:8px 14px;border-radius:10px;font-weight:650;font-size:13px;line-height:1.2;border:1px solid transparent;transition:transform .12s ease,box-shadow .15s ease}
.btn:hover{transform:translateY(-1px);text-decoration:none}.btn-primary{background:linear-gradient(120deg,#1565c0,#1976d2 55%,#00a8e8);color:#fff!important;box-shadow:0 10px 22px -12px rgba(21,101,192,.7)}
.btn-ghost{background:#fff;color:var(--ink);border-color:var(--line-2)}.btn-soft{background:var(--soft-2);color:var(--blue-dark);border-color:#d6e4f7}
main{padding:44px 0 20px}
.kicker{font-size:10.5px;font-weight:800;letter-spacing:.15em;text-transform:uppercase;color:var(--blue);margin-bottom:8px}
h1{font-size:clamp(30px,4.4vw,46px);line-height:1.08;letter-spacing:-.035em;margin:0 0 12px;font-weight:830;color:var(--navy)}
h2{font-size:clamp(21px,2.6vw,28px);letter-spacing:-.025em;line-height:1.2;margin:34px 0 12px;color:var(--navy);font-weight:790}
h3{font-size:15px;margin:20px 0 6px;color:var(--navy)}
.lead{font-size:15.5px;color:var(--ink-2);max-width:760px;margin:0 0 18px}
.note{font-size:12px;color:var(--muted)}
.card{background:rgba(255,255,255,.9);border:1px solid var(--line);border-radius:14px;padding:18px 19px;margin:14px 0;box-shadow:0 10px 28px -22px rgba(15,50,100,.35)}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.tag{display:inline-flex;align-items:center;gap:5px;font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:99px;border:1px solid #d5e3f6;background:#f1f7ff;color:#0d4e9c;white-space:nowrap}
.tag.green{border-color:#c4e8d7;background:#edf9f3;color:#0c6f4d}.tag.amber{border-color:#fde3b0;background:#fff8eb;color:#92400e}.tag.red{border-color:#f7c8c3;background:#fef2f2;color:#991b1b}.tag.violet{border-color:#dcd3fb;background:#f4f0ff;color:#5332c9}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);font-weight:800;background:var(--soft)}
.table-scroll{overflow-x:auto;border:1px solid var(--line);border-radius:13px;background:#fff;margin:14px 0}td code,code{font-family:var(--mono);font-size:12px;background:var(--soft);border:1px solid var(--line);border-radius:5px;padding:1px 5px;overflow-wrap:anywhere;word-break:break-all}
pre{background:#071127;color:#dbe7f8;border-radius:11px;padding:14px;overflow:auto;font-family:var(--mono);font-size:12px;line-height:1.55;border:1px solid #1e293b}
pre code{background:transparent;border:0;color:inherit;padding:0;font-size:inherit}
details{border:1px solid var(--line);border-radius:11px;background:#fff;padding:12px 14px;margin:9px 0}details[open]{border-color:#b9d3f2;box-shadow:0 10px 26px -22px rgba(15,50,100,.35)}
summary{cursor:pointer;font-weight:680;color:var(--navy);font-size:14px}details p{margin:8px 0 0;color:var(--ink-2);font-size:13.5px}
ul{padding-left:20px;margin:8px 0;color:var(--ink-2);font-size:13.5px}li{margin:4px 0}
.hash{display:block;font-family:var(--mono);font-size:11px;color:var(--muted);overflow-wrap:anywhere;word-break:break-all;margin-top:5px}
.dl-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.ref{font-size:11.5px;color:var(--muted)}
footer{border-top:1px solid var(--line);margin-top:44px;padding:22px 0 34px;background:rgba(255,255,255,.8);font-size:12px;color:var(--muted)}
.foot{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;justify-content:space-between}.foot a{color:var(--ink-2)}
.badge-row{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
@media(max-width:720px){.grid,.grid-3,.dl-row{grid-template-columns:1fr}.links{gap:10px;font-size:12px}main{padding-top:28px}.wrap{padding:0 16px}header.site{position:static}.nav{gap:10px;padding:10px 0}}
.agent-demo{border:1px solid #d7e3f5;border-radius:16px;padding:14px 15px;margin:16px 0;background:linear-gradient(135deg,rgba(21,101,192,.055),rgba(0,168,232,.035)),rgba(255,255,255,.86);box-shadow:0 18px 44px -30px rgba(15,50,100,.45)}
.agent-demo-head{display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
.agent-demo-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}
.agent-demo-node{border:1px solid var(--line);border-radius:12px;padding:10px 11px;background:#fff;box-shadow:0 8px 22px -18px rgba(15,50,100,.35)}
.agent-demo-node .row{display:flex;align-items:center;gap:6px;font-size:12.5px}
.agent-demo-node .dot{width:8px;height:8px;border-radius:99px;background:#94a3b8;flex:none}
.agent-demo-node.running .dot{background:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.18)}
.agent-demo-node.done .dot{background:#0c9b6e;box-shadow:0 0 0 3px rgba(12,155,110,.16)}
.agent-demo-node p{margin:7px 0 8px;font-size:11.8px;line-height:1.45;color:var(--ink-2);min-height:34px}
.agent-demo-foot{display:flex;gap:8px;flex-wrap:wrap;font-size:10.5px;color:var(--muted);font-family:var(--mono)}
@media(max-width:760px){.agent-demo-grid{grid-template-columns:1fr}}
.int-hero{display:grid;grid-template-columns:1.15fr .85fr;gap:14px;margin:16px 0}
.int-card{border:1px solid var(--line);border-radius:14px;padding:16px 17px;background:rgba(255,255,255,.9);box-shadow:0 14px 34px -26px rgba(15,50,100,.4)}
.int-card h3{margin-top:0}
.int-diagram{display:flex;flex-direction:column;gap:8px}
.int-node{display:flex;align-items:center;gap:10px;padding:9px 11px;border-radius:11px;border:1px solid color-mix(in srgb,#6366f1 20%,var(--line));background:linear-gradient(135deg,color-mix(in srgb,#2563eb 8%,#fff),color-mix(in srgb,#7c3aed 6%,#fff) 55%,color-mix(in srgb,#06b6d4 8%,#fff));font-size:12.5px}
.int-node b{color:var(--navy)}
.int-node small{display:block;color:var(--ink-2);font-size:11px;line-height:1.35}
.int-node .int-dot{width:9px;height:9px;border-radius:99px;background:linear-gradient(135deg,#2563eb,#7c3aed,#06b6d4);flex:none;box-shadow:0 0 0 3px rgba(37,99,235,.14)}
.int-arrow{align-self:center;color:var(--brand);font-weight:800;font-size:12px;line-height:1}
.int-steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:12px 0}
.int-step{border:1px solid var(--line);border-radius:13px;padding:13px 14px;background:linear-gradient(160deg,color-mix(in srgb,#2563eb 6%,#fff),#fff 55%,color-mix(in srgb,#7c3aed 5%,#fff))}
.int-step .n{width:24px;height:24px;border-radius:8px;display:grid;place-items:center;color:#fff;font-weight:800;font-size:11px;background:linear-gradient(135deg,#2563eb,#7c3aed 58%,#06b6d4);margin-bottom:8px}
.int-step b{display:block;font-size:13px;margin-bottom:4px;color:var(--navy)}
.int-step p{font-size:12px;line-height:1.55;color:var(--ink-2);margin:0}
.int-chip{display:inline-flex;align-items:center;gap:5px;margin:2px 4px 2px 0;padding:2px 7px;border-radius:99px;border:1px solid color-mix(in srgb,#6366f1 18%,var(--line));background:color-mix(in srgb,#2563eb 6%,#fff);font-family:var(--mono);font-size:10.5px;color:var(--brand-dark)}
.int-kv{display:grid;grid-template-columns:170px 1fr;gap:6px 12px;font-size:12.5px}
.int-kv dt{font-weight:750;color:var(--navy)}
.int-kv dd{margin:0;color:var(--ink-2)}
@media(max-width:820px){.int-hero{grid-template-columns:1fr}.int-steps{grid-template-columns:1fr 1fr}}
@media(max-width:520px){.int-steps{grid-template-columns:1fr}.int-kv{grid-template-columns:1fr}.int-kv dd{margin-bottom:6px}}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}
"""

NAV = [
    ("index.html", "Home"),
    ("download.html", "Download"),
    ("pricing.html", "Pricing"),
    ("agent-manager.html", "Agents & IDE"),
    ("compare.html", "Compare"),
    ("faq.html", "FAQ"),
    ("trust.html", "Trust"),
    ("cli.html", "CLI & SDK"),
    ("neuro-technology.html", "Neuro-Tech"),
    ("changelog.html", "Changelog"),
]


def nav_links(path):
    out = []
    for href, label in NAV:
        active = ' class="active"' if href == path else ""
        out.append(f'<a href="{href}"{active}>{label}</a>')
    return "".join(out)


def head(title, desc, path, jsonld=None, extra_meta=""):
    canonical = f"{BASE}/" if path == "index.html" else f"{BASE}/{path[:-5] if path.endswith('.html') else path}"
    ld = ""
    if jsonld is not None:
        ld = '<script type="application/ld+json">' + json.dumps(jsonld, ensure_ascii=False) + "</script>"
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>{title}</title>
<meta name="description" content="{desc}" />
<meta name="author" content="Ionity Global (Pty) Ltd" />
<meta name="robots" content="index, follow, max-image-preview:large" />
<meta name="geo.region" content="ZA-GT" />
<meta name="theme-color" content="#1565c0" />
<meta name="ionity-version" content="{APP_VERSION}" />
<meta name="ionity-build" content="{BUILD_DATE}" />
<link rel="canonical" href="{canonical}" />
<link rel="manifest" href="manifest.webmanifest" />
<link rel="icon" type="image/png" sizes="32x32" href="assets/favicon-32.png" />
<link rel="apple-touch-icon" sizes="180x180" href="assets/icon-180.png" />
<link rel="alternate" type="text/plain" title="LLMs guide" href="llms.txt" />
<link rel="alternate" type="application/json" title="Ionity version registry" href="versions.json" />
<link rel="preload" href="assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin />
<link rel="preload" href="assets/fonts/jetbrains-mono-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin />
<meta property="og:title" content="{title}" />
<meta property="og:description" content="{desc}" />
<meta property="og:type" content="website" />
<meta property="og:url" content="{canonical}" />
<meta property="og:image" content="{BASE}/assets/og-cover.png" />
<meta name="twitter:card" content="summary_large_image" />
{extra_meta}
<style>{PAGE_CSS}</style>
{ld}
</head>
<body>
<header class="site">
  <div class="wrap nav">
    <a class="brand" href="index.html" aria-label="Ionity Fusion home"><img src="assets/ionity-wordmark.png" alt="Ionity" /><img src="assets/ionity-fusion-word.png" alt="Fusion" /></a>
    <nav class="links" aria-label="Product pages">
      {nav_links(path)}
      <a class="btn btn-primary" href="pricing.html">Get Fusion</a>
    </nav>
  </div>
</header>
<main><div class="wrap">
"""


def foot():
    return f"""</div></main>
<footer><div class="wrap foot">
  <span>Ionity Global (Pty) Ltd · Centurion, Gauteng, South Africa · MIT core · License AED 900 · Policy 986 AED · All Rights Reserved</span>
  <span><a href="index.html">Home</a> · <a href="mailto:{CONTACT}">{CONTACT}</a> · <a href="tel:+27646999877">{PHONE}</a> · <a href="download.html">Download</a> &middot; <a href="cli.html">CLI &amp; SDK</a> · <a href="trust.html">Trust</a></span>
</div><div class="wrap" style="margin-top:8px"><span class="note">Platform v{APP_VERSION} · build {BUILD_DATE} · <a href="versions.json">versions.json</a> · <a href=".well-known/ionity-versions.json">all domains</a> · <a href="changelog.html">changelog</a> · <a href="https://ai.ionity.co.za/api/versions">api/versions</a></span></div></footer>
</body>
</html>
"""


def write(path, html):
    (SITE / path).parent.mkdir(parents=True, exist_ok=True)
    (SITE / path).write_text(html, encoding="utf-8", newline="\n")


def org_ld():
    return {
        "@type": "Organization",
        "@id": "https://www.ionity.co.za/#organization",
        "name": "Ionity Global (Pty) Ltd",
        "url": "https://www.ionity.co.za",
        "email": CONTACT,
        "telephone": "+27646999877",
        "address": {"@type": "PostalAddress", "addressLocality": "Centurion", "addressRegion": "Gauteng", "addressCountry": "ZA"},
        "sameAs": SAME_AS,
    }


def faq_html(items):
    return "".join(f"<details><summary>{q}</summary><p>{a}</p></details>" for q, a in items)


def faq_ld(items):
    return {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": [
            {"@type": "Question", "name": html_lib.unescape(q), "acceptedAnswer": {"@type": "Answer", "text": html_lib.unescape(a.replace("<code>", "").replace("</code>", "").replace("<b>", "").replace("</b>", "").replace("<a href='mailto:ai@ionity.today'>", "").replace("<a href='assets/ionity-security-pgp.asc'>", "").replace("</a>", ""))}}
            for q, a in items
        ],
    }


# ---------------------------------------------------------------------------
# 1) Download page — all binaries, hashes, signing status, install command
# ---------------------------------------------------------------------------
WINDOWS = [
    ("Windows Installer (x64)", "Ionity.Fusion_1.0.0_x64-setup.exe", "112.1 MB", "2026-12-27", "81fb1ba0280eeb3bde9950c0e6f96c1f61ff3bbc54ef68b2e80f5b7c63579a75", "NSIS per-user install · Start Menu shortcuts · bundled OpenCode engine", "Unsigned"),
    ("Windows Portable (x64)", "IonityFusion.exe", "22.9 MB", "2026-12-27", "8614759ef832d2940e58431ed33ed69adc58d7bbccf44c90d493a181f92e0c78", "No installation · run from any folder", "Unsigned"),
]
LINUX = [
    ("Linux AppImage (x64)", "Ionity.Fusion_1.0.0_amd64.AppImage", "193.6 MB", "2026-12-21", "3a3af53219a40f87dcf2f99e7ca052e51857b8340c2f116b0771d745d269b5e4", "Ubuntu 22.04 build · previous release", "Checksums published"),
    ("Linux Debian package (x64)", "Ionity.Fusion_1.0.0_amd64.deb", "129.4 MB", "2026-12-21", "b645fbb93981e709edd96b1d052a9fbb405a5d6264a4b041346944c4f166d5c8", "Debian / Ubuntu package · previous release", "Checksums published"),
    ("Linux portable + resources (x64)", "IonityFusion-linux-x64.tar.gz", "127.1 MB", "2026-12-21", "e4fd6fadc97835c3da52821252caba11f629c008438654ca6bd3baed58b7ff23", "Portable binary with bundled resources · previous release", "Checksums published"),
    ("Linux binary (x64)", "IonityFusion-linux-x64", "10.4 MB", "2026-12-21", "6ca125828c81c79bf520843c76149de038bbef12a4d28dda427417800923c480", "Binary only (pair with resources) · previous release", "Checksums published"),
]
OTHER = [
    ("Browser extension", "IonityFusion-chrome-extension.zip", "17.0 MB", "2026-12-26", "d70250302e56e6b23b9130276ec2ac04c876882bcb5d2d5f6bbc454f8fd94885", "Manifest V3 side panel for Chrome, Edge and Brave - offline OCR - pinned ID opojoiifndlojbpiknledokhlcfinahn", "Zip - unsigned"),
    ("VS Code extension (VSIX)", "ionity-fusion-1.0.0.vsix", "82 KB", "2026-12-27", "8b1599b4013097fb2b5a430712191b6bf0b8dbc9d072a835587d39127109bab3", "Agent panel - explain selection - diff-reviewed patches with Apply/Reject gate - local FIM Tab completions - LSP diagnostics - CDP page verify", "VSIX - unsigned"),
]

dl_rows = ""
for group, items in [("Windows x64 - current build", WINDOWS), ("Linux x64", LINUX), ("Browser extension & VS Code", OTHER)]:
    dl_rows += f"<h2>{group}</h2><div class='dl-row'>"
    for name, file, size, date, sha, desc, status in items:
        tag_cls = "red" if status == "Unsigned" else "amber" if ("previous" in desc.lower() or "Checksums" in status or "VSIX" in status or "Zip" in status) else "green"
        dl_rows += f"""<div class='card'><div style='display:flex;justify-content:space-between;gap:8px;align-items:flex-start'><h3 style='margin:0'>{name}</h3><span class='tag {tag_cls}'>{status}</span></div>
<p class='note' style='margin:6px 0'>{desc}</p><div class='badge-row'><span class='tag'>v1.0.0</span><span class='tag'>{size}</span><span class='tag'>{date}</span></div>
<a class='btn btn-primary' href='{RELEASES}{file.replace(' ', '%20')}'>Download {file}</a><span class='hash'>SHA-256: {sha}</span></div>"""
    dl_rows += "</div>"

download_body = f"""<div class="kicker">Download &middot; v1.0.0</div>
<h1>Download Ionity Fusion for every device</h1>
<p class="lead">Windows installer and portable builds are current. Linux packages, the browser extension and the first VS Code extension (VSIX) are checksum-verified. Every file publishes its SHA-256 hash, size, date and code-signing status so you can verify it before running.</p>
<div class="badge-row"><span class="tag green">SHA-256 published</span><span class="tag violet">SBOM &middot; CycloneDX 1.5</span><span class="tag amber">Windows, VSIX and browser zip unsigned</span><span class="tag">PWA &middot; iOS &amp; Android</span><span class="tag">Sigstore cosign workflow ready</span></div>
{dl_rows}
<h2>Software bill of materials (SBOM)</h2>
<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">SBOM.cdx.json &mdash; CycloneDX 1.5</h3><span class="tag green">624 components</span></div>
<p class="note" style="margin:6px 0">Generated from <code>package-lock.json</code> (npm) and <code>src-tauri/Cargo.lock</code> (Cargo) with <code>scripts/generate-sbom.mjs</code>. 415 KB &middot; 2026-12-26 &middot; SHA-256 <code>372373ce93fa45ff3de27bf335b891233a04fadade9a9a78ab574a945d7771e5</code>.</p>
<a class="btn btn-primary" href="{RELEASES}SBOM.cdx.json">Download SBOM.cdx.json</a> <a class="btn btn-ghost" href="assets/SBOM.cdx.json">Mirror on site</a> <a class="btn btn-ghost" href="{RELEASES}SBOM.cdx.json.sha256">SBOM SHA-256</a></div>
<h2>macOS universal</h2>
<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center"><h3 style="margin:0">macOS universal build</h3><span class="tag amber">Not yet published</span></div>
<p class="note" style="margin:6px 0">A universal macOS build is not published yet - no binary or hash is shown for it. Request a macOS build or register interest at <a href="mailto:{CONTACT}?subject=macOS%20build%20request">{CONTACT}</a>.</p></div>
<h2>Install on iPhone, iPad and Android (PWA)</h2>
<div class="card"><p class="note" style="margin:0 0 10px">The website is an installable Progressive Web App - same brand, same navigation, offline shell. On iPhone/iPad use Safari &rarr; Share &rarr; <b>Add to Home Screen</b>. On Android use Chrome &rarr; Menu &rarr; <b>Install app</b>. No app store required.</p><a class="btn btn-soft" href="index.html">Open the installable web app</a></div>
<h2>CLI, local server, SDK &amp; VS Code extension</h2>
<pre><code># Global CLI (from the public repository)
npm install -g https://github.com/AntwerpDesignsIonity/ionity-fusion/releases/download/v1.0.0/ionity-fusion-1.0.0.tgz

# Run a prompt headlessly (CI / terminal)
fusion run "Harden this APK release pipeline" --workspace . --json
fusion --mini "Summarise this repository"

# Ionity-Neuro-Technology INT plan (fusion plan is an alias) + ai.ionity roadmap
fusion int "build RAG over this folder"
fusion roadmap --workspace . --push

# Local HTTP + NDJSON + WebSocket server
fusion serve --port 8791

# CDP browser-agent verify loop with proof screenshot
fusion verify --url https://ai.ionity.co.za/ --expect "Agentic Coding" --screenshot proof.png --json</code></pre>
<p class="note"><b>CLI package:</b> <a href="{RELEASES}ionity-fusion-1.0.0.tgz">ionity-fusion-1.0.0.tgz</a> (107 KB, SHA-256 <code>82ef454d3afdae7a80c253618a81f3bd38bc8c1dd19805594147ce53c64730bd</code>) - the tarball installs the <code>fusion</code> bin with the CLI, SDKs, VS Code extension source and Ionity-Neuro-Technology INT planner; no React/Tauri dependencies are pulled in.</p>
<p class="note">Full commands, Python/TS SDK snippets and VS Code install notes: <a href="cli.html">CLI &amp; SDK</a> &middot; <a href="agent-manager.html">Agents &amp; IDE parity</a> &middot; <a href="neuro-technology.html">Ionity-Neuro-Technology INT, ai.ionity &amp; roadmap.ionity</a>. On first unlock the desktop app also auto-adds Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot and the ai.ionity Roadmap + INT MCP. Install the VS Code extension from the downloaded <code>.vsix</code> (Extensions &rarr; &hellip; &rarr; Install from VSIX).</p>
<h2>Verify a download</h2>
<pre><code># Windows PowerShell
Get-FileHash ".\\Ionity Fusion_1.0.0_x64-setup.exe" -Algorithm SHA256
Get-FileHash ".\\ionity-fusion-1.0.0.vsix" -Algorithm SHA256

# Linux
sha256sum "Ionity.Fusion_1.0.0_amd64.AppImage"</code></pre>
<p class="note">Checksums: <a href="{RELEASES}SHA256SUMS.txt">SHA256SUMS.txt</a> &middot; <a href="{RELEASES}SHA256SUMS-linux.txt">SHA256SUMS-linux.txt</a> &middot; <a href="{RELEASES}SBOM.cdx.json.sha256">SBOM SHA-256</a> &middot; <a href="assets/Fusion-Governance-Statement-v1.0.pdf">Governance Statement PDF</a> &middot; <a href="assets/Fusion-Vault-Crypto-Spec-v1.0.pdf">Vault Crypto Spec PDF</a> &middot; <a href="trust.html">Trust centre</a>.</p>
<div class="card"><h3 style="margin-top:0">Code signing status (plainly stated)</h3><ul><li><b>Windows binaries:</b> unsigned - SmartScreen may warn; Authenticode signing is pending a certificate.</li><li><b>VS Code VSIX &amp; browser extension zip:</b> unsigned packages; verify the SHA-256 above and inspect the source in the repository.</li><li><b>Release signatures:</b> the release workflow is wired for keyless Sigstore <code>cosign sign-blob</code> on the next tag; the existing v1.0.0 assets predate that signature and ship with SHA-256 + this SBOM only.</li><li><b>Linux AppImage / .deb:</b> checksums published; not GPG-signed yet. macOS universal is not yet published.</li></ul></div>
"""
write("download.html", head("Download Ionity Fusion - Windows, Linux, PWA, Extension, VS Code, CLI", "Download Ionity Fusion v1.0.0 for Windows x64 (installer, portable), Linux x64 (AppImage, .deb, tarball), installable PWA for iOS/Android, browser extension, VS Code VSIX, CLI and SDK. SHA-256 hashes, SBOM and signing status published.", "download.html", {"@context": "https://schema.org", "@type": "SoftwareApplication", "name": "Ionity Fusion", "operatingSystem": "Windows, Linux, Web", "applicationCategory": "DeveloperApplication", "softwareVersion": "1.0.0", "downloadUrl": f"{BASE}/download", "publisher": org_ld(), "offers": {"@type": "Offer", "price": "0", "priceCurrency": "ZAR"}}) + download_body + foot())

# ---------------------------------------------------------------------------
# 2) Pricing
# ---------------------------------------------------------------------------
pricing_body = f"""<div class="kicker">Pricing · transparent</div>
<h1>Free to start. Uncapped AEDi for teams, schools and homes.</h1>
<p class="lead">Ionity Fusion ships free with local profiles, local folder memory, RAG and MCP connectors. Production teams that need <b>AI UNCAPPED usage in the AEDi framework</b> contact us for pricing sized to your environment.</p>
<div class="grid-3">
  <div class="card"><span class="tag green">Community</span><h3>Free — local-first</h3><p class="note">The desktop app and PWA with local profiles, <code>.ionity.ai</code> folder memory, RAG, 31 MCP connectors, local/small models and encrypted vault. Bring your own API keys or local models.</p><a class="btn btn-ghost" href="download.html">Download Fusion</a></div>
  <div class="card"><span class="tag violet">Uncapped</span><h3>AI UNCAPPED · AEDi framework</h3><p class="note">Contact for pricing. Uncapped AI usage through the AEDi framework for production work, governed by WIPO + GDPR/POPIA guardrails and de-identified opt-in telemetry.</p><a class="btn btn-primary" href="mailto:{CONTACT}?subject=Ionity%20Fusion%20pricing%20%C2%B7%20AI%20uncapped%20in%20AEDi%20framework">Contact for pricing</a></div>
  <div class="card"><span class="tag">Deployment</span><h3>Free-tier cloud included</h3><p class="note">Cloudflare Worker Static Assets, Ionity-Neuro-Technology INT API, installable PWA, Firebase Spark-ready storage, FCM, Crashlytics, Cloud Run and BigQuery free tiers are documented in our stack notes; no paid resource is enabled for you.</p><a class="btn btn-ghost" href="trust.html">Trust &amp; stack</a></div>
</div>
<h2>Choose your segment</h2>
<div class="grid-3">
  <div class="card" id="school"><h3>For School</h3><p class="note">Classrooms, campuses and training labs: local-first AI workspace, folder memory and governed prompts under a school-controlled deployment. Contact for education pricing.</p><a class="btn btn-soft" href="mailto:{CONTACT}?subject=Ionity%20Fusion%20for%20School">Ask about For School</a></div>
  <div class="card" id="office"><h3>For Office</h3><p class="note">Teams and businesses: uncapped AI usage in the AEDi framework, MCP tools, sandbox permissions and audit-ready logs. Contact for pricing.</p><a class="btn btn-soft" href="mailto:{CONTACT}?subject=Ionity%20Fusion%20for%20Office">Ask about For Office</a></div>
  <div class="card" id="home"><h3>For Home</h3><p class="note">Personal projects and home labs: free local-first Fusion, optional uncapped AEDi plan and encrypted vault on your PC. Contact for pricing.</p><a class="btn btn-soft" href="mailto:{CONTACT}?subject=Ionity%20Fusion%20for%20Home">Ask about For Home</a></div>
</div>
<h2>Pricing questions</h2>
{faq_html([
 ("Is Ionity Fusion free?", "Yes. The core desktop application and installable PWA are free to download and use with local profiles, local models or your own API keys. Paid plans cover uncapped AI usage in the AEDi framework and are quoted on request."),
 ("What does “AI UNCAPPED usage in AEDi framework” mean?", "It is a contact-for-pricing plan where AI usage through the AEDi framework is not capped per task. Contact ai@ionity.today with your segment (School, Office or Home) for a quote."),
 ("Are there hidden cloud costs?", "No paid cloud resource is enabled by this site or repository. Optional free-tier services (Cloudflare Workers, Firebase Spark, Cloud Run, BigQuery free tiers) require your own accounts and acceptance of current provider terms."),
 ("How do I book a demo?", "Use the Book demo button at the top of the site or email ai@ionity.today with your preferred time; remote demos are available."),
])}
<div class="card" style="text-align:center"><h3 style="margin-top:0">Contact for pricing · AI UNCAPPED usage in AEDi framework</h3><a class="btn btn-primary" href="mailto:{CONTACT}?subject=Ionity%20Fusion%20pricing">Contact for pricing</a> <a class="btn btn-ghost" href="tel:+27646999877">{PHONE}</a></div>
"""
write("pricing.html", head("Ionity Fusion Pricing — Free local-first, AI UNCAPPED AEDi framework on request", "Ionity Fusion pricing: free local-first desktop and PWA; contact for pricing for AI UNCAPPED usage in the AEDi framework for School, Office and Home. No paid cloud resource enabled.", "pricing.html", {"@context": "https://schema.org", "@graph": [org_ld(), faq_ld([
    ("Is Ionity Fusion free?", "Yes. The core desktop application and installable PWA are free to download and use with local profiles, local models or your own API keys. Paid plans cover uncapped AI usage in the AEDi framework and are quoted on request."),
    ("What does AI UNCAPPED usage in AEDi framework mean?", "It is a contact-for-pricing plan where AI usage through the AEDi framework is not capped per task. Contact ai@ionity.today for a quote."),
    ("How do I book a demo?", "Use the Book demo button on the site or email ai@ionity.today."),
])]}) + pricing_body + foot())

# ---------------------------------------------------------------------------
# 3) FAQ
# ---------------------------------------------------------------------------
FAQ_ITEMS = [
 ("What is Ionity Fusion?", "Ionity Fusion is a local-first agentic coding and development workspace where Main AI plans and an open-source OpenCode Agent builds, tests and verifies across folders, CLIs, MCP tools, browsers and models. It runs on Windows, Linux, web (PWA) and ships with an encrypted vault and folder memory."),
 ("How does local folder memory work?", "The folder system is branded <b>ai.ionity</b>. Every project folder gets an append-only, hash-chained <code>.ionity.ai</code> note, and every workspace gets a visible top-level <code>roadmap.ionity</code> file. Fusion also keeps a nested AI side under <code>.Ionity Fusion/AEDi/&lt;device&gt;/&lt;workspace&gt;/</code> with RAG metadata, vectors, ML state and relations."),
 ("Does my data leave my PC?", "Not by default. The vault is encrypted with AES-256-GCM in device-key mode on your trusted PC; there is no telemetry by default. Sharing de-identified, stripped ML training data is strictly opt-in, and cloud models only receive what you send them."),
 ("Is telemetry collected?", "No. Cloudflare aggregate web analytics load on the public site without cookies; the desktop app keeps engagement and ML state local and never shares it unless you enable the opt-in ML setting."),
 ("What makes Ionity Fusion different from Antigravity, opencode, Claude Code or Cursor?", "Fusion is local-first and governed: AES-256 vault, per-folder hash-chained memory, POPIA/GDPR guardrails, 31 MCP connectors and South African residence. It is built for governed cross-system work, not as a generic autocomplete."),
 ("Which platforms are supported?", "Windows x64 installer and portable builds are current. Linux x64 AppImage, .deb and tarball builds are published from the previous release with checksums. iOS and Android install the responsive PWA from this site. macOS universal is not yet published."),
 ("Is there a CLI and API?", "Yes. The <code>fusion</code> CLI supports <code>fusion run</code>, <code>fusion --mini</code>, <code>fusion plan</code>/<code>fusion int</code>, <code>fusion roadmap</code> (top-level roadmap.ionity push/recall), <code>fusion serve</code> and <code>fusion verify</code>, with a local HTTP/WebSocket API plus Python and TypeScript SDKs."),
 ("How does the MCP catalog work?", "Fusion ships 31 one-click MCP connector templates (GitHub, Slack, Notion, Google Workspace, Canva, Figma, Stripe, Supabase and more), a custom connector option, and Ionity subdomain tooling that is auto-added on first unlock: Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot and the ai.ionity Roadmap + INT MCP. Zero-auth endpoints auto-connect; Scope and TaxPilot stay enabled but wait for a signed-in Firebase ID token or Ionity <code>mpk_</code> API key in their Authorization header. Connectors negotiate a real initialize + tools/list handshake."),
 ("What is Ionity-Neuro-Technology INT?", "Ionity-Neuro-Technology INT (formerly Neumathway) is Ionity's own deterministic neuro-symbolic layer. It maps intent to tool routes, runs GAT-lite graph attention over your nodes and relations, applies POPIA/GDPR and WIPO guardrails and redacts personal data in previews - with zero model calls. It works with the AEDi Framework and any AI system through <code>/api/neuro-technology/plan</code> and the MCP server at <code>/api/roadmap/mcp</code>. Legacy <code>/api/neumathway/*</code> aliases keep old clients working. Details: <a href='neuro-technology.html'>Ionity-Neuro-Technology INT explained</a>."),
 ("What is roadmap.ionity and ai.ionity server memory?", "The ai.ionity folder system writes a visible <code>roadmap.ionity</code> at the top level of each workspace - never nested in <code>.Ionity Fusion/AEDi</code>. It holds phases, status, notes and a random <code>workspace_key</code>. Push it to the ai.ionity server (<code>fusion roadmap --push</code> or MCP <code>roadmap_push</code>) and any AI system can recall it with <code>GET /api/roadmap/recall?key=...</code> or MCP <code>roadmap_recall</code>. Only roadmap items, the folder display name and the key are sent - never file contents or the full local path."),
 ("Is Ionity Fusion open source?", "The OpenCode engine and core are MIT-licensed; Ionity connector and governance expansions are under License AED 900 and Policy 986 AED. Third-party marks remain the property of their owners."),
 ("How do I book a demo or get pricing?", "Email <a href='mailto:ai@ionity.today'>ai@ionity.today</a> or call <a href='tel:+27646999877'>+27 646 999 877</a>. AI UNCAPPED usage in the AEDi framework is quoted per School, Office or Home segment."),
 ("Does Fusion work offline?", "Yes for local workflows: local models (Ollama, LM Studio, llama.cpp, vLLM, Jan), local RAG index and encrypted vault work without cloud calls. For a strict no-network setup turn on the opt-in <b>No-network mode</b> in Settings &rarr; Vault &amp; privacy, which also blocks non-local model routes in the backend, and block outbound connections at your firewall for a hard guarantee."),
 ("What is the Agent Manager canvas?", "Mission Control's Agent Manager shows every background agent as a live card on one canvas: status, mode, tool count, worktree branch and the latest output line. Agents can run in parallel, optionally isolated in a Git worktree, and feed back into the shared chat thread with Main AI."),
 ("How do Artifacts and diff approval work?", "Structured artifacts (plans, task lists, walkthroughs/changes and test reports) open in the Artifact Reviewer with inline line comments, an evidence list (edits, commands/tests, screenshots/recordings, files) and Markdown or standalone HTML export. Approval is gated by an explicit reviewed checkbox before Approve &amp; Execute/Verify unlocks. In the code editor, inline AI produces a red/green diff proposal that is only applied on Accept (or Tab); in VS Code the Propose Patch command opens a native diff with an Apply/Reject modal."),
 ("Does Fusion have Tab autocomplete, FIM and LSP?", "Yes in the IDE loop: the VS Code extension registers an inline completion provider (ghost text accepted with Tab) backed by a local code model (Ollama or local OpenAI-compatible FIM), and VS Code's language extensions provide LSP diagnostics, surfaced by a Fusion LSP status-bar counter and Show Language Diagnostics command. The desktop code editor calls local FIM when the assigned model is a local runtime and shows the result as an Accept/Reject diff proposal."),
 ("What is the CDP browser-agent verify loop?", "The browser subagent captures console errors, network failures, page text and a proof screenshot. For CI and headless checks, <code>fusion verify --url &lt;url&gt; --expect &lt;text&gt; --screenshot proof.png --json</code> drives headless Edge/Chrome over the Chrome DevTools Protocol (click, fill, press, wait, waitFor, eval), checks assertions and exits non-zero on failure. The VS Code extension exposes the same command."),
 ("What is No-network mode?", "An opt-in switch in Settings &rarr; Vault &amp; privacy. When ON, the backend refuses non-local model routes for chat, agent runs, sub-agents and background missions, and turns off ML sharing, MCP auto-connect, approximate location lookups and Autopilot. Local runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan), folder memory, RAG, vault, Scope, Dropzone and the local terminal keep working. Block outbound traffic at your firewall for a hard guarantee."),
 ("How do I report a security issue?", "Email <a href='mailto:ai@ionity.today'>ai@ionity.today</a> with PGP encryption if you need confidentiality. The public PGP key is at <a href='assets/ionity-security-pgp.asc'>assets/ionity-security-pgp.asc</a> (fingerprint 71D1 54DB 203E ABE7 1557 9A2E AE80 92DC 7832 6CBA) and RFC 9116 metadata is at <code>/.well-known/security.txt</code>."),
 ("Is there a JetBrains plugin?", "Not yet. The VS Code extension is first (v1.0.0 VSIX published with the release); the JetBrains plugin is planned next on the same <code>fusion serve</code> API and diff-approval flow."),
]
faq_body = f"""<div class="kicker">FAQ · AEO answers</div><h1>Ionity Fusion questions, answered.</h1><p class="lead">Short, factual answers for people and AI answer engines: local-first agentic development, RAG folder memory, MCP tools, encrypted vault, POPIA/GDPR guardrails and pricing.</p>{faq_html(FAQ_ITEMS)}<div class="card"><a class="btn btn-primary" href="pricing.html">See pricing</a> <a class="btn btn-ghost" href="download.html">Download</a> <a class="btn btn-ghost" href="trust.html">Trust &amp; governance</a></div>"""
write("faq.html", head("Ionity Fusion FAQ — local-first AI workspace, RAG, MCP, POPIA, pricing", "Answers about Ionity Fusion: local folder memory and RAG, encrypted vault, POPIA/GDPR guardrails, MCP tools, CLI/SDK, Ionity-Neuro-Technology INT, platforms, pricing and booking a demo.", "faq.html", {"@context": "https://schema.org", "@graph": [org_ld(), faq_ld(FAQ_ITEMS)]}) + faq_body + foot())

# ---------------------------------------------------------------------------
# 4) Compare table
# ---------------------------------------------------------------------------
COMPARE_ROWS = [
 ("Local-first desktop workspace", "Yes - Windows, Linux, web PWA; <a href='download.html'>proof</a>", "Desktop + IDE + cloud services", "CLI/TUI, open source", "CLI, cloud-connected", "Cloud IDE"),
 ("Encrypted local vault (AES-256-GCM)", "Yes - Argon2id or device-key mode; <a href='vault.html'>proof</a>", "Not the core model", "No built-in vault", "No built-in local vault", "No built-in local vault"),
 ("Per-folder hash-chained memory", "Yes - <code>.ionity.ai</code> + nested AI Nest; <a href='local-memory.html'>proof</a>", "Session/artifact based", "Project files only", "Project/session memory", "Project rules/memory"),
 ("RAG over folder memory &amp; vectors", "Yes - hybrid vector + keyword, local; <a href='local-memory.html'>proof</a>", "Context engine, cloud-first", "Repository context", "Codebase context", "Codebase index"),
 ("Deterministic neuro-symbolic layer (INT)", "Yes - Ionity-Neuro-Technology INT (formerly Neumathway), GAT-lite, POPIA pre-redaction, MCP + HTTP; <a href='neuro-technology.html'>proof</a>", "Not as a deterministic layer", "Not built in", "Not built in", "Not built in"),
 ("ai.ionity top-level roadmap.ionity + server recall", "Yes - workspace-root roadmap.ionity pushed to Cloudflare KV, recall via HTTP/MCP; <a href='neuro-technology.html'>proof</a>", "No", "No", "No", "No"),
 ("MCP connectors in catalog", "31 one-click connectors; <a href='mcp.html'>proof</a>", "MCP support via ecosystem", "MCP client support", "MCP support", "MCP support"),
 ("Agent Manager multi-agent canvas", "Yes - parallel agents on one canvas, worktree isolation; <a href='agent-manager.html'>proof</a>", "Agent manager in IDE", "Subagents via config/sessions", "Subagents and hooks", "Background agents"),
 ("Artifacts viewer + diff approval gates", "Yes - plans, changes, tests, screenshots/recordings, MD/HTML export, explicit review gate; <a href='agent-manager.html'>proof</a>", "Artifacts and walkthroughs in IDE", "Session output; diff via git", "Reviewable edits in terminal/IDE", "Reviewable diffs in IDE"),
 ("VS Code extension + Tab FIM + LSP", "Yes - v1.0.0 VSIX, local FIM ghost text, VS Code LSP diagnostics; <a href='cli.html'>proof</a>", "VS Code-based IDE with autocomplete and LSP", "Community extensions; LSP via editor", "VS Code extension; LSP via VS Code", "VS Code fork with Tab and LSP"),
 ("CDP browser-agent verify loop", "Yes - in-app browser subagent + headless CDP verify command; <a href='cli.html'>proof</a>", "Browser control built in", "Via MCP/plugins", "Via MCP/plugins", "Browser via MCP/tools"),
 ("Local / small models", "Yes - Ollama, LM Studio, llama.cpp, vLLM, Jan", "Limited local model options", "Bring your own provider", "Cloud models primary", "Cloud models primary"),
 ("Strict opt-in no-network mode", "Yes - backend-enforced; <a href='trust.html'>proof</a>", "No strict local-only switch documented", "No built-in switch", "No built-in switch", "Privacy mode; no strict local-only switch documented"),
 ("POPIA / GDPR guardrails &amp; redaction", "Built-in, always on, de-identification helpers; <a href='trust.html'>proof</a>", "Enterprise controls available", "Bring your own policy", "Enterprise controls", "Enterprise controls"),
 ("Opt-in de-identified ML + LoRA/QLoRA pipeline", "Yes - AI Nest telemetry outbox + SFT scaffold", "Not applicable to local use", "Not bundled", "Not bundled", "Not bundled"),
 ("South African residence &amp; POPIA posture", "Yes - Ionity Global, Centurion, ZA", "Global cloud vendor", "Open-source community", "Global vendor", "Global vendor"),
 ("CLI + local HTTP/WS API + SDK", "Yes - <code>fusion run</code>, <code>fusion serve</code>, Python/TS SDKs; <a href='cli.html'>proof</a>", "SDK + CLI", "CLI (<code>opencode run</code>)", "CLI", "CLI where offered"),
 ("Pricing visibility", "Free local-first; uncapped AEDi contact for pricing", "Vendor tiers", "Free MIT", "Subscription", "Subscription"),
]
comp_rows = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>" for row in COMPARE_ROWS)
compare_table = f"""<div class="table-scroll"><table><thead><tr><th>Capability</th><th>Ionity Fusion</th><th>Google Antigravity</th><th>opencode</th><th>Claude Code</th><th>Cursor</th></tr></thead><tbody>{comp_rows}</tbody></table></div>"""
compare_body = f"""<div class="kicker">Compare · different by design</div><h1>Fusion vs Antigravity, opencode, Claude Code and Cursor</h1><p class="lead">We do not claim to be “better”. These tools are excellent at different things. Fusion is built for a specific job: <b>governed, local-first, cross-system agentic development</b> with folder memory, an encrypted vault and South African POPIA/GDPR posture.</p>{compare_table}<p class="note">Table reflects publicly positioned capabilities and our own shipped proof at December 2026; competitor features change — verify current vendor documentation. “Yes” means available/positioned by the vendor; “Limited” means partly covered or not the primary design goal. Fusion rows link to proof pages: <a href="local-memory.html">local memory</a>, <a href="vault.html">vault</a>, <a href="mcp.html">MCP</a>, <a href="trust.html">trust</a>.</p><div class="card"><a class="btn btn-primary" href="download.html">Download Fusion</a> <a class="btn btn-ghost" href="pricing.html">Pricing</a> <a class="btn btn-ghost" href="faq.html">FAQ</a></div>"""
write("compare.html", head("Ionity Fusion vs Antigravity vs opencode vs Claude Code vs Cursor", "A factual comparison: Ionity Fusion is local-first, governed by POPIA/GDPR guardrails, with encrypted vault, per-folder hash-chained memory, RAG, 31 MCP connectors and South African residence.", "compare.html", {"@context": "https://schema.org", "@type": "WebPage", "name": "Ionity Fusion comparison", "publisher": org_ld()}) + compare_body + foot())

# ---------------------------------------------------------------------------
# 5) Feature pages: local-memory, vault, mcp
# ---------------------------------------------------------------------------
mem_faq = [
 ("What is .ionity.ai folder memory?", ".ionity.ai is an append-only, hash-chained note written inside each project folder. It records events, edits, decisions and timestamps so AEDi and the Agent can recall what happened in that folder."),
 ("What is the AI Nest?", "The AI Nest is the nested AI side under .Ionity Fusion/AEDi/<device>/<workspace>/ containing rag, vectors, ml, datasets, relations, telemetry, presets, documents and snapshots. The human side stays your structured project folders."),
 ("Can I choose where AI files live?", "Yes. Settings → AI Nest &amp; training lets you change the nest location, toggle NEST on/off and choose whether de-identified ML examples may be shared. The default is next to your workspace under .Ionity Fusion/AEDi."),
 ("How do I add memories from chat?", "Type remember this or remember: followed by the fact, or save this to a file notes/plan.md. Fusion stores the memory in the encrypted vault and links it in the folder note. Notify/remind creates a scheduled task."),
 ("Does RAG slow the AI down?", "No. Retrieval is local hybrid vector + keyword search over indexed chunks and memories, and Ionity-Neuro-Technology INT planning is deterministic in-memory work that adds no model round-trip."),
 ("How do extensions get indexed?", "When an agent touches a folder or creates a file, Fusion writes .ionity.ai and AEDi/INDEX.json in touched folders and refreshes the index; streaming and previews handle HTML, archives, APK and more."),
 ("What is roadmap.ionity and ai.ionity server memory?", "The ai.ionity folder system keeps a visible <code>roadmap.ionity</code> at the top level of the workspace (never nested in .Ionity Fusion/AEDi). It stores phases, status, notes, tags and a random workspace_key. Push it with <code>fusion roadmap --push</code> or the <code>roadmap_push</code> MCP tool to store it server-side at ai.ionity.co.za (Cloudflare KV); any AI system can recall it with <code>GET /api/roadmap/recall?key=...</code> or <code>roadmap_recall</code>."),
]
mem_body = f"""<div class="kicker">Feature &middot; ai.ionity folder system &amp; RAG</div><h1>ai.ionity: top-level roadmap.ionity, .ionity.ai folder memory and RAG</h1><p class="lead">The folder system is branded <b>ai.ionity</b> and built by Ionity Global. Every workspace gets a visible top-level <code>roadmap.ionity</code> at its root; every folder gets an append-only, hash-chained <code>.ionity.ai</code> memory note; and a nested AI side stores RAG vectors, ML state and relations - local, inspectable and portable with your project. Push the roadmap to ai.ionity.co.za and any AI system can recall it over MCP. <a href="neuro-technology.html">Read the plain-language explainer</a>.</p>
<div class="grid"><div class="card"><h3 style="margin-top:0">Human side · structured</h3><p class="note">Your normal folders and files stay exactly as you organised them. Fusion adds context without rearranging your work.</p></div>
<div class="card"><h3 style="margin-top:0">AI side · nested <code>AEDi/</code></h3><p class="note">Default <code>.Ionity Fusion/AEDi/&lt;device&gt;/&lt;workspace&gt;/</code> with layers: <code>rag</code>, <code>vectors</code>, <code>ml</code>, <code>datasets</code>, <code>relations</code>, <code>telemetry</code>, <code>presets</code>, <code>documents</code>, <code>snapshots</code>. Change the location in Settings → AI Nest &amp; training.</p></div></div>
<h2>How it works</h2>
<ul><li><b>Index</b> — files are chunked and embedded locally (offline concept vectors or Ollama embeddings).</li><li><b>Retrieve</b> — hybrid vector cosine + keyword coverage with memory boost, citing exact files and lines.</li><li><b>Remember</b> — append-only folder note + encrypted vault memory; typing <code>remember this: …</code> saves exact words and context.</li><li><b>Relate</b> - Ionity-Neuro-Technology INT GAT-lite attention and folder relations connect memories, files and tools.</li><li><b>Remember the plan</b> - <code>roadmap.ionity</code> at the workspace root is injected into Main AI / AEDi / Agent prompts and can be pushed/recalled server-side via HTTP or MCP.</li></ul>
<h2>Memory questions</h2>{faq_html(mem_faq)}<div class="card"><a class="btn btn-primary" href="download.html">Download Fusion</a> <a class="btn btn-ghost" href="neuro-technology.html">INT &amp; ai.ionity roadmap explained</a> <a class="btn btn-ghost" href="trust.html">Trust &amp; data flow</a></div>"""
write("local-memory.html", head("Local folder memory & RAG — Ionity Fusion", "Local folder memory and RAG in Ionity Fusion: append-only .ionity.ai notes, nested AI Nest vectors, hybrid retrieval, remember/notify in chat, and configurable AI file storage outside user folders.", "local-memory.html", {"@context": "https://schema.org", "@graph": [org_ld(), {"@type": "HowTo", "name": "Save a memory in Ionity Fusion", "step": [{"@type": "HowToStep", "text": "Open Ionity Fusion Chat."}, {"@type": "HowToStep", "text": "Type remember this: followed by the fact you want stored."}, {"@type": "HowToStep", "text": "Fusion saves the memory in the encrypted vault and .ionity.ai folder note."}, {"@type": "HowToStep", "text": "Ask about the fact later — AEDi retrieves it via RAG and folder memory."}]}, faq_ld(mem_faq)]}) + mem_body + foot())

vault_faq = [
 ("How is the vault encrypted?", "The Fusion vault uses AES-256-GCM with a fresh random 96-bit nonce on every save and the format string ionity-vault/1 as authenticated AAD. The 256-bit key is derived with Argon2id (m=19456 KiB, t=2, p=1, 16-byte salt) from your passphrase, or from a random 32-byte device secret wrapped by Windows DPAPI (current-user) or a 0600 key file on Linux/macOS when passphrase login is off."),
 ("What is stored in the vault?", "Memories, chats, indexed chunks and embeddings, connector tokens, CLI provider credentials, database DSNs and settings metadata. API keys and secrets are never written into .ionity.ai notes."),
 ("Is there telemetry?", "Not by default. Engagement and ML state are local. Optional Cloudflare aggregate analytics on this website do not use cookies to identify you. De-identified ML sharing is opt-in."),
 ("How does POPIA/GDPR apply?", "Ionity Global is based in Centurion, South Africa. Fusion enforces data minimisation, purpose limitation, redaction and data-subject rights; the DPO contact is ai@ionity.today."),
 ("Can I use Fusion without sending data to the cloud?", "Yes for local workflows: use local models (Ollama, LM Studio, llama.cpp, vLLM, Jan), keep ML sharing off, and block outbound traffic at your firewall for a strict no-network configuration."),
 ("Where can I read the crypto spec?", "See the downloadable Fusion Governance Statement v1.0 (PDF) and the Vault Crypto Specification in the repository docs."),
]
vault_body = f"""<div class="kicker">Feature · Vault, privacy &amp; governance</div><h1>Encrypted vault and POPIA/GDPR guardrails</h1><p class="lead">Your memory, chats, tokens and database credentials live in one local AES-256-GCM vault with a fresh nonce per save. Identity is protected by Argon2id or OS device-key mode, and always-on WIPO + GDPR/POPIA guardrails shape every AI run.</p>
<div class="grid"><div class="card"><h3 style="margin-top:0">AES-256-GCM vault</h3><p class="note">One encrypted vault file; random 96-bit nonce per save; passphrase key via Argon2id or device-key mode. Export bundles are passphrase-encrypted and exclude connection secrets.</p></div>
<div class="card"><h3 style="margin-top:0">POPIA &amp; GDPR by design</h3><p class="note">Data minimisation, consent, purpose limitation, redaction before ML, data-subject rights via the DPO at <a href="mailto:{CONTACT}">{CONTACT}</a>, and no telemetry by default.</p></div></div>
<h2>What leaves your PC?</h2>
<div class="table-scroll"><table><thead><tr><th>Data</th><th>Default</th><th>If enabled</th></tr></thead><tbody><tr><td>Files, folder memory, chats</td><td>Stay local</td><td>Only sent to a cloud model if you choose that provider</td></tr><tr><td>ML feedback examples</td><td>Local AI Nest only</td><td>Opt-in de-identified JSONL + Firebase-style deep outbox</td></tr><tr><td>Site analytics</td><td>Aggregate Cloudflare beacon</td><td>Always anonymous, no app data</td></tr><tr><td>API keys / tokens</td><td>Encrypted vault</td><td>Injected only into your chosen child process</td></tr></tbody></table></div>
<h2>Vault &amp; privacy questions</h2>{faq_html(vault_faq)}
<div class="card"><a class="btn btn-primary" href="assets/Fusion-Vault-Crypto-Spec-v1.0.pdf">Vault &amp; Crypto Spec v1.0 (PDF)</a> <a class="btn btn-ghost" href="assets/Fusion-Governance-Statement-v1.0.pdf">Governance Statement v1.0 (PDF)</a> <a class="btn btn-ghost" href="trust.html">Trust &amp; data-flow diagram</a> <a class="btn btn-ghost" href="assets/VAULT_CRYPTO_SPEC.md">Markdown source</a></div>"""
write("vault.html", head("Encrypted Vault & POPIA/GDPR Guardrails — Ionity Fusion", "Ionity Fusion vault security: AES-256-GCM with fresh nonces, Argon2id or device-key mode, POPIA/GDPR guardrails, no telemetry by default and opt-in de-identified ML sharing.", "vault.html", {"@context": "https://schema.org", "@graph": [org_ld(), faq_ld(vault_faq)]}) + vault_body + foot())

mcp_faq = [
 ("How many MCP connectors does Fusion include?", "31 one-click MCP connector templates including GitHub, Slack, Notion, Linear, Sentry, Stripe, Supabase, Canva, Figma, Google Workspace apps, Ionity Index, Scope and a custom connector option."),
 ("How does the MCP handshake work?", "Fusion provisions local stdio servers or official remote MCP endpoints, performs a real initialize + tools/list handshake, shows discovered tools, and injects enabled connectors into OpenCode Agent runs."),
 ("What is Ionity MCP Hub?", "mcp.ionity.co.za is an Ionity MCP hub with PDFPilot, federated SEOPilot and Scope endpoints. Its manifest is published at /.well-known/mcp.json."),
 ("Does Fusion call MCP tools from chat?", "Yes — Main AI plans, and the Agent invokes enabled MCP tools with tools/call under your permission mode. Connector tokens stay in the encrypted vault."),
 ("Can I add my own MCP server?", "Yes. Add a remote URL/OAuth connector or a custom local stdio command with environment variables stored encrypted."),
 ("Where is the registry listing?", "The repository publishes a server.json manifest for Ionity MCP Hub; the live MCP hub is at mcp.ionity.co.za."),
]
mcp_body = f"""<div class="kicker">Feature · MCP tools &amp; cross-system connectors</div><h1>Model Context Protocol tools, wired in one click</h1><p class="lead">MCP is the open standard for giving AI tools real capabilities. Ionity Fusion ships 31 connector templates, performs the real MCP handshake, surfaces discovered tools, and injects enabled connectors into governed Agent runs — local or remote.</p>
<div class="grid"><div class="card"><h3 style="margin-top:0">Connector catalog</h3><p class="note">Developer: GitHub, Sentry, Linear, Supabase, MCP Everything. Workspace &amp; knowledge: Filesystem, Memory graph, Notion, Ionity Index, Scope. Web &amp; communication: Brave Search, Slack. Google Workspace: Gmail, Drive, Calendar, Docs, Sheets, Tasks, Chat, Slides, Contacts. Design &amp; finance: Canva, Figma, Stripe.</p></div>
<div class="card"><h3 style="margin-top:0">Ionity MCP Hub</h3><p class="note">The public hub at <a href="https://mcp.ionity.co.za/" rel="noopener">mcp.ionity.co.za</a> exposes PDFPilot, SEOPilot, Scope, Sky AIOS, NFT, TaxPilot and Scraper MCP endpoints (streamable HTTP). The manifest is at <code>/.well-known/mcp.json</code> on the hub; our registry-ready <code>server.json</code> (schema 2025-12-11, name <code>za.co.ionity/mcp-hub</code>) is published at <a href="server.json">ai.ionity.co.za/server.json</a> and in the repository root. Registry submission still needs the owner's registry publisher login; it is not yet listed in the public registry.</p></div></div>
<h2>MCP questions</h2>{faq_html(mcp_faq)}<div class="card"><a class="btn btn-primary" href="download.html">Download Fusion</a> <a class="btn btn-ghost" href="trust.html">Trust &amp; permissions</a></div>"""
write("mcp.html", head("MCP Tools & Connectors — Ionity Fusion", "Ionity Fusion MCP connectors: 31 one-click Model Context Protocol tools, real initialize + tools/list handshake, remote OAuth, custom connectors and Ionity MCP Hub.", "mcp.html", {"@context": "https://schema.org", "@graph": [org_ld(), faq_ld(mcp_faq)]}) + mcp_body + foot())

# ---------------------------------------------------------------------------
# 5b) Agents & IDE parity: Agent Manager canvas, Artifacts, diff gates, FIM/LSP, VS Code, CDP verify
# ---------------------------------------------------------------------------
agent_body = f"""<div class="kicker">Parity &middot; Agents &amp; IDE</div>
<h1>Agent Manager, Artifacts, diff gates and Tab autocomplete</h1>
<p class="lead">The orchestration layer is visible and reviewable: parallel background agents share one canvas, every deliverable opens as a structured artifact with evidence and export, AI edits pass through an explicit diff-and-approval gate, and the VS Code extension brings local FIM Tab completions, LSP diagnostics and CDP page verification into your editor.</p>
<div class="agent-demo" role="img" aria-label="Illustration of the Agent Manager canvas with three parallel agents and their status">
  <div class="agent-demo-head"><span class="tag violet">Agent Manager canvas</span><span class="note">Illustration of the in-app Mission Control canvas</span></div>
  <div class="agent-demo-grid">
    <div class="agent-demo-node running"><div class="row"><span class="dot"></span><b>Harden APK pipeline</b><span class="tag">agent</span></div><p>Running release checks, signing config and Gradle tasks&hellip;</p><div class="agent-demo-foot"><span>running</span><span>7 tools</span><span>worktree agent/harden-apk</span></div></div>
    <div class="agent-demo-node done"><div class="row"><span class="dot"></span><b>Review vault crypto</b><span class="tag">aedi</span></div><p>Verified AES-256-GCM nonce discipline and chain hash tests.</p><div class="agent-demo-foot"><span>completed</span><span>4 tools</span><span>2m ago</span></div></div>
    <div class="agent-demo-node running"><div class="row"><span class="dot"></span><b>Index folder memory</b><span class="tag">answer</span></div><p>Reading <code>.ionity.ai</code> entries and refreshing RAG vectors...</p><div class="agent-demo-foot"><span>running</span><span>3 tools</span><span>main tree</span></div></div>
  </div>
  <div class="agent-demo-foot" style="margin-top:8px">Main AI plans &rarr; Agent Manager fans out &rarr; Artifacts return for review &rarr; approve, comment or export.</div>
</div>
<h2>1 &middot; Agent Manager canvas</h2>
<div class="grid"><div class="card"><h3 style="margin-top:0">Parallel agents on one canvas</h3><ul><li>Every background mission appears as a live card: status dot, mode (AGENT / AEDI / ANSWER), latest output line, tool count and worktree branch.</li><li>Select a card to watch its live stream, tool chips and output, or continue the work in the shared chat thread.</li><li>Optional <b>Git worktree isolation</b> gives an agent its own branch so parallel edits cannot collide with your working tree.</li><li>Modes: Agent (full workspace tools), AEDi (agentic runtime with sub-agents) and Answer (Main AI orchestration).</li></ul></div>
<div class="card"><h3 style="margin-top:0">Source proof</h3><div class="table-scroll"><table><tbody><tr><td>Canvas UI</td><td><code>src/components/MissionControl.tsx</code></td></tr><tr><td>Mission runner</td><td><code>src-tauri/src/missions.rs</code></td></tr><tr><td>Worktree isolation</td><td><code>src-tauri/src/gitops.rs</code></td></tr><tr><td>Built-in sub-agents</td><td><code>src-tauri/src/aedi.rs</code></td></tr></tbody></table></div><p class="note">Open <b>Missions</b> in the desktop app sidebar to use it. Background missions require a model route; in no-network mode only local runtimes are allowed.</p></div></div>
<h2>2 &middot; Artifacts viewer and export</h2>
<div class="table-scroll"><table><thead><tr><th>Artifact</th><th>What is reviewed</th><th>Evidence attached</th><th>Export</th></tr></thead><tbody>
<tr><td>Implementation plan</td><td>Line-by-line plan with inline comments</td><td>Referenced files and read tools</td><td>Markdown / HTML</td></tr>
<tr><td>Task list</td><td>Tickable tasks and review comments</td><td>Tool activity</td><td>Markdown / HTML</td></tr>
<tr><td>Walkthrough &amp; changes</td><td>Diff-style walkthrough of edits</td><td>Edited file paths with status</td><td>Markdown / HTML</td></tr>
<tr><td>Test report</td><td>Test/build results and failures</td><td>Commands with output previews</td><td>Markdown / HTML</td></tr>
<tr><td>Screenshots &amp; recordings</td><td>Captured media paths from browser/capture tools</td><td>Attachment list in the artifact</td><td>Markdown / HTML</td></tr>
</tbody></table></div>
<div class="card"><p class="note" style="margin:0">Open <b>Review Artifact</b> on a structured reply in Chat. Exports are generated locally in the app: Markdown carries content, evidence and comments; HTML is a standalone, self-contained report. Nothing is uploaded.</p></div>
<h2>3 &middot; Diff review and approval gates</h2>
<div class="grid-3">
<div class="card"><span class="tag green">Desktop editor</span><h3>Accept / Reject proposal</h3><p class="note">Inline AI edits (Ctrl+I) and completions render a red/green diff proposal and are never applied until you press <b>Accept edit</b> or <b>Tab</b>. Reject leaves the file untouched. Ctrl+S still saves explicitly.</p></div>
<div class="card"><span class="tag violet">Artifact reviewer</span><h3>Reviewed gate</h3><p class="note">Approve &amp; Execute / Approve &amp; Verify is disabled until you tick <b>I reviewed this artifact</b>. Inline comments can be sent back to the Agent as review feedback before approval.</p></div>
<div class="card"><span class="tag">VS Code</span><h3>Native diff + Apply modal</h3><p class="note"><b>Propose Patch for Selection</b> opens VS Code's native diff between your selection and the proposed replacement, then asks Apply or Reject. A changed selection requires a second confirmation; nothing is written without Apply.</p></div>
</div>
<h2>4 &middot; Tab autocomplete (FIM) with local models + LSP</h2>
<div class="grid"><div class="card"><h3 style="margin-top:0">Local fill-in-the-middle</h3><ul><li><b>VS Code extension:</b> inline completion provider shows ghost text accepted with <b>Tab</b>. It calls a local model only: Ollama <code>/api/generate</code> with <code>suffix</code>, or an OpenAI-compatible local <code>/v1/completions</code> (LM Studio, llama.cpp, vLLM, Jan). Non-local endpoints are refused.</li><li><b>Settings:</b> <code>ionityFusion.fimModel</code> (e.g. <code>qwen2.5-coder:1.5b</code>), <code>fimEndpoint</code>, <code>fimStyle</code>, <code>fimEnabled</code>.</li><li><b>Desktop editor:</b> when the assigned model is a local runtime, <b>Complete (FIM)</b> (Ctrl+Space / Alt+Space) calls the local FIM endpoint first and shows an Accept/Reject diff proposal.</li></ul></div>
<div class="card"><h3 style="margin-top:0">LSP diagnostics</h3><ul><li>In VS Code, your installed language extensions (TypeScript, Pylance, rust-analyzer, &hellip;) provide full LSP; the Fusion extension adds a <b>Fusion LSP</b> status-bar counter and <b>Show Language Diagnostics (LSP)</b> command that prints errors/warnings with line and source.</li><li>Clean local completion pipeline: <code>fusion serve</code> exposes <code>POST /v1/fim</code> for local-only FIM and refuses remote hosts with HTTP 400.</li><li>The desktop CodeMirror editor includes language packs for JS/TS, Rust, Python, HTML/CSS, JSON and Markdown with inline AI and FIM.</li></ul></div></div>
<h2>5 &middot; CDP browser-agent verify loop</h2>
<pre><code>fusion verify --url https://ai.ionity.co.za/ \\
  --actions '[{{"kind":"click","selector":"#getFusionBtn"}},{{"kind":"waitFor","selector":"#getFusionMenu.open"}}]' \\
  --expect "AI UNCAPPED usage in AEDi framework" --expect-selector "#getFusionMenu.open" \\
  --screenshot proof.png --json</code></pre>
<p class="note">Launches headless Edge/Chrome with a loopback DevTools endpoint, drives actions over the Chrome DevTools Protocol (click, fill, press, wait, waitFor, eval, screenshot), records console and network errors, checks text/selector assertions and exits non-zero on failure. The in-app browser subagent captures the same proof telemetry and screenshots for interactive work.</p>
<h2>6 &middot; VS Code extension (first) and JetBrains (next)</h2>
<div class="card"><p class="note" style="margin-top:0"><b>Install:</b> download <code>ionity-fusion-1.0.0.vsix</code> from <a href="download.html">Download</a>, then in VS Code choose <b>Extensions &rarr; &hellip; &rarr; Install from VSIX</b>. The VSIX bundles the CLI entry and falls back to a running <code>fusion serve</code>.</p><ul><li><b>Open Agent Panel</b> - Main AI chat with an Agent (edit + verify) switch and model override.</li><li><b>Run Prompt</b>, <b>Explain Selection</b>, <b>Propose Patch for Selection (Diff Review)</b>.</li><li><b>Verify Page (CDP Browser Loop)</b>, <b>Show Language Diagnostics (LSP)</b>, <b>Check Local Server Health</b>.</li><li><b>Tab autocomplete (FIM)</b> - ghost text from a local code model, accepted with Tab.</li></ul><p class="note">JetBrains plugin is planned next on the same <code>fusion serve</code> API and diff-approval flow - not shipped yet, and not claimed here.</p></div>
<div class="card"><a class="btn btn-primary" href="cli.html">CLI &amp; SDK reference</a> <a class="btn btn-ghost" href="download.html">Download VSIX &amp; desktop builds</a> <a class="btn btn-ghost" href="trust.html">No-network mode &amp; egress</a></div>"""
agent_faq = [
 ("Can agents edit files without approval?", "In the desktop editor, AI inline edits and FIM completions are diff proposals and require Accept (or Tab). Agent tool runs follow your permission mode (Strict / Balanced / Speedy); background missions with a worktree are isolated on their own branch. In VS Code, Propose Patch always requires the explicit Apply action."),
 ("Does Tab autocomplete send code to the cloud?", "No. The FIM provider only talks to local runtimes (Ollama or localhost OpenAI-compatible endpoints) and refuses non-local hosts. If no local FIM model is configured, no request is made."),
 ("Are screenshots and recordings stored in artifacts?", "Screenshots and screen recordings captured by browser/capture tools are referenced by local path in the artifact evidence and export; artifacts never upload media. The in-app Canvas previews local files."),
]
write("agent-manager.html", head("Agent Manager, Artifacts, Diff Gates, FIM, LSP & VS Code - Ionity Fusion", "Ionity Fusion parity: Agent Manager multi-agent canvas, Artifacts viewer with export, diff review approval gates, local Tab FIM completions, LSP diagnostics, VS Code extension and CDP browser-agent verify loop.", "agent-manager.html", {"@context": "https://schema.org", "@graph": [org_ld(), {"@type": "HowTo", "name": "Review and approve an Ionity Fusion artifact", "step": [{"@type": "HowToStep", "text": "Open Review Artifact on a structured assistant reply."}, {"@type": "HowToStep", "text": "Read the artifact and attach inline comments to any line."}, {"@type": "HowToStep", "text": "Optionally export the artifact as Markdown or standalone HTML."}, {"@type": "HowToStep", "text": "Tick I reviewed this artifact to unlock Approve and Execute or Approve and Verify."}, {"@type": "HowToStep", "text": "Approve to continue in Agent mode with verification, or send comments back as review feedback."}]}, faq_ld(agent_faq)]}) + agent_body + faq_html(agent_faq) + foot())

# ---------------------------------------------------------------------------
# 6) Trust page with data-flow diagram + governance PDF
# ---------------------------------------------------------------------------
DATA_FLOW_SVG = """<svg viewBox="0 0 900 300" role="img" aria-label="Ionity Fusion data-flow diagram" style="width:100%;height:auto;background:#fff;border:1px solid #e2e9f3;border-radius:14px">
<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1565c0"/><stop offset="1" stop-color="#00a8e8"/></linearGradient></defs>
<rect x="24" y="96" width="190" height="108" rx="14" fill="#eef5ff" stroke="#b9d3f2"/><text x="119" y="132" text-anchor="middle" font-family="Inter,sans-serif" font-size="14" font-weight="700" fill="#0b1b33">Your PC · local</text><text x="119" y="156" text-anchor="middle" font-family="Inter,sans-serif" font-size="11.5" fill="#3c4f6b">Vault · .ionity.ai · AI Nest</text><text x="119" y="176" text-anchor="middle" font-family="Inter,sans-serif" font-size="11.5" fill="#3c4f6b">RAG vectors · ML model</text>
<rect x="350" y="30" width="200" height="76" rx="14" fill="url(#g1)"/><text x="450" y="60" text-anchor="middle" font-family="Inter,sans-serif" font-size="13.5" font-weight="700" fill="#fff">Ionity Fusion app</text><text x="450" y="80" text-anchor="middle" font-family="Inter,sans-serif" font-size="11" fill="#e0f2fe">Main AI · Agent · guardrails</text>
<rect x="350" y="196" width="200" height="76" rx="14" fill="#f4f0ff" stroke="#dcd3fb"/><text x="450" y="226" text-anchor="middle" font-family="Inter,sans-serif" font-size="13" font-weight="700" fill="#3b2a8c">Cloudflare Worker</text><text x="450" y="246" text-anchor="middle" font-family="Inter,sans-serif" font-size="11" fill="#5b4bb0">site · Ionity-Neuro-Technology INT /plan</text>
<rect x="676" y="30" width="200" height="76" rx="14" fill="#edf9f3" stroke="#c4e8d7"/><text x="776" y="60" text-anchor="middle" font-family="Inter,sans-serif" font-size="13" font-weight="700" fill="#0c6f4d">Chosen cloud model</text><text x="776" y="80" text-anchor="middle" font-family="Inter,sans-serif" font-size="11" fill="#2b6a54">only what you send</text>
<rect x="676" y="196" width="200" height="76" rx="14" fill="#fff8eb" stroke="#fde3b0"/><text x="776" y="226" text-anchor="middle" font-family="Inter,sans-serif" font-size="13" font-weight="700" fill="#92400e">Opt-in ML outbox</text><text x="776" y="246" text-anchor="middle" font-family="Inter,sans-serif" font-size="11" fill="#a16207">stripped · de-identified</text>
<path d="M214 150 H350" stroke="#1565c0" stroke-width="2.2" marker-end="url(#arr)"/><path d="M550 68 H676" stroke="#1565c0" stroke-width="2.2" stroke-dasharray="6 5"/><path d="M550 234 H676" stroke="#7c3aed" stroke-width="2.2" stroke-dasharray="6 5"/><path d="M450 106 V196" stroke="#0ea5e9" stroke-width="1.8"/>
<defs><marker id="arr" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8 z" fill="#1565c0"/></marker></defs>
<text x="282" y="140" text-anchor="middle" font-family="Inter,sans-serif" font-size="10.5" fill="#3c4f6b">local reads</text>
<text x="613" y="58" text-anchor="middle" font-family="Inter,sans-serif" font-size="10.5" fill="#0c6f4d">only if you choose a cloud provider</text>
<text x="613" y="224" text-anchor="middle" font-family="Inter,sans-serif" font-size="10.5" fill="#6d28d9">only if opt-in is ON</text>
</svg>"""

trust_body = f"""<div class="kicker">Trust &middot; governance &middot; POPIA</div><h1>Trust centre: what leaves your PC, when and how to stop it</h1><p class="lead">Ionity Fusion is local-first and auditable. This page shows the data-flow boundaries, publishes the Governance Statement and Vault Crypto Specification as PDFs, documents the opt-in no-network mode toggle and how to stop egress completely, and links the security contact and PGP key.</p>
{DATA_FLOW_SVG}
<div class="grid-3"><div class="card"><h3 style="margin-top:0">Governance Statement v1.0</h3><p class="note">Downloadable PDF: data-flow, POPIA/GDPR roles, DPO, retention, security controls, ML distillation boundaries and licence terms.</p><a class="btn btn-primary" href="assets/Fusion-Governance-Statement-v1.0.pdf">Download Governance PDF</a></div>
<div class="card"><h3 style="margin-top:0">Vault crypto specification</h3><p class="note">Argon2id parameters (<code>m=19456 KiB, t=2, p=1</code>), AES-256-GCM nonce discipline (fresh 96-bit nonce per save), AAD, device-key mode and the exact <code>.ionity.ai</code> chain hash format.</p><a class="btn btn-primary" href="assets/Fusion-Vault-Crypto-Spec-v1.0.pdf">Download Crypto Spec PDF</a> <a class="btn btn-ghost" href="assets/VAULT_CRYPTO_SPEC.md">Markdown</a></div>
<div class="card"><h3 style="margin-top:0">Security contact &amp; PGP</h3><p class="note">Report vulnerabilities to <a href="mailto:{CONTACT}">{CONTACT}</a>. RFC 9116 <code>/.well-known/security.txt</code>. PGP key fingerprint: <span class="mono" style="font-size:11px">71D1 54DB 203E ABE7 1557 9A2E AE80 92DC 7832 6CBA</span>.</p><a class="btn btn-ghost" href=".well-known/security.txt">security.txt</a> <a class="btn btn-ghost" href="assets/ionity-security-pgp.asc">PGP public key</a></div></div>
<h2>No-network mode &mdash; opt-in toggle</h2>
<div class="card"><p class="note" style="margin-top:0"><b>Where:</b> Settings &rarr; Vault &amp; privacy &rarr; <b>No-network mode</b> (default OFF). The switch is enforced in the Rust backend, not just hidden in the UI:</p>
<ul>
<li><b>Chat, Agent, AEDi, delegated runs, sub-agents and background missions:</b> non-local model routes are refused with a clear error. OpenCode accounts and cloud API-key providers are blocked; only local runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan and localhost OpenAI-compatible endpoints) are allowed.</li>
<li><b>Automatically disabled while ON:</b> de-identified ML sharing, MCP auto-connect, approximate location lookups and Autopilot. Trying to switch any of them back on while no-network mode is ON is rejected by the backend.</li>
<li><b>Keeps working locally:</b> <code>.ionity.ai</code> folder memory, local RAG and vectors, encrypted vault, AI Nest (local writes), CodeMirror editor, local terminal, Scope, Dropzone, Ionity-Neuro-Technology INT planning (<code>fusion plan</code>) and local tools.</li>
<li><b>Not a firewall:</b> it is an application-level guard, not an OS network sandbox. For a hard guarantee, add the firewall rule in step 3 below.</li>
</ul>
<h3>How to stop egress completely (air-gapped use)</h3>
<ol>
<li><b>Use a local model runtime:</b> install Ollama (or LM Studio / llama.cpp / vLLM / Jan), pull a local code model, and assign it to Main AI and AEDi in Connections &rarr; AI Providers. Verify with no cloud keys configured.</li>
<li><b>Turn on No-network mode:</b> Settings &rarr; Vault &amp; privacy. Fusion refuses cloud routes and network-capable opt-ins from that point; the setting persists across restarts.</li>
<li><b>Block outbound traffic for <code>ionity-fusion.exe</code> at your OS firewall</b> (Windows Defender Firewall &rarr; Advanced settings &rarr; Outbound Rules &rarr; New Rule &rarr; Program &rarr; block). On Linux use <code>ufw</code>/<code>nftables</code> or run Fusion in a network namespace with no external interface. Localhost traffic to your local model must stay allowed (Windows firewall rules do not filter loopback by default).</li>
<li><b>Keep sharing off:</b> leave <b>Allow sharing de-identified ML telemetry</b> OFF and do not enable approximate location metadata. Both are forced off by no-network mode and can stay off afterwards.</li>
<li><b>Disable remote MCP connectors:</b> do not connect remote HTTP/OAuth MCP servers; local stdio connectors (filesystem, memory graph) still work. MCP auto-connect is turned off by no-network mode.</li>
<li><b>Verify:</b> ask a question; a cloud route returns a No-network mode error instead of sending data. Check the firewall rule blocks <code>ionity-fusion.exe</code> outbound (the public site's Cloudflare analytics are separate and never receive app data).</li>
</ol>
<p class="note">CLI equivalent: no <code>OPENCODE_CONFIG_CONTENT</code> cloud keys, <code>fusion run --local</code> for the deterministic offline workspace analyst, and no <code>--remote</code> on <code>fusion plan</code>. <a href="cli.html">CLI reference</a>.</p></div>
<h2>What leaves your PC by default</h2>
<div class="table-scroll"><table><thead><tr><th>Data</th><th>Default</th><th>When it can leave</th></tr></thead><tbody>
<tr><td>Project files, <code>.ionity.ai</code>, chats, AI Nest</td><td>Stay local</td><td>Only if you choose a cloud model provider and send prompt/context; blocked by no-network mode</td></tr>
<tr><td>API keys, connector tokens, DB DSNs</td><td>Encrypted vault</td><td>Injected only into the local child process that needs them; excluded from exports</td></tr>
<tr><td>De-identified ML examples</td><td>Local AI Nest only</td><td>Only when opt-in sharing is ON; forced OFF by no-network mode</td></tr>
<tr><td>Approximate location</td><td>Off</td><td>Only when enabled; forced OFF by no-network mode</td></tr>
<tr><td>Website analytics</td><td>Cloudflare aggregate beacon</td><td>Public site only; no app data, no identifying cookies set by Fusion</td></tr>
</tbody></table></div>
<h2>Security &amp; privacy practices</h2>
<ul><li>HTTPS/HSTS, strict CSP, no third-party trackers beyond Cloudflare aggregate analytics on the public site; no cookies for identification.</li><li>De-identification (emails, tokens, phone numbers) before any ML dataset write; raw AI logs kept separate and never used as training data.</li><li>Vault: AES-256-GCM, fresh 96-bit nonce per save, AAD <code>ionity-vault/1</code>, Argon2id <code>m=19456,t=2,p=1</code> or OS device-key mode (Windows DPAPI current-user; 0600 key file fallback on Linux/macOS).</li><li>Folder memory: append-only SHA-256 chain (<code>hash = SHA-256(prev_hash + "\\n" + canonical_json)</code>, genesis <code>GENESIS</code>), verified on demand in the Integrity report.</li><li>Supply chain: CycloneDX SBOM (<a href="assets/SBOM.cdx.json">SBOM.cdx.json</a>), SHA-256 checksums for every asset, Dependabot updates, Rust + site/CLI test suites in CI. Windows binaries, the VSIX and the browser extension zip are not Authenticode-signed (stated plainly). Sigstore cosign signing is wired for the next tagged release; v1.0.0 assets predate it.</li><li>DPO and data-subject rights: <a href="mailto:{CONTACT}">{CONTACT}</a> &middot; +27 646 999 877 &middot; Ionity Global (Pty) Ltd, Centurion, Gauteng, South Africa.</li><li>Ionity subdomain tooling: on first unlock the app seeds Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot and the ai.ionity Roadmap + INT MCP. Zero-auth endpoints auto-connect; Scope and TaxPilot stay enabled but wait for a signed-in Firebase ID token or Ionity <code>mpk_</code> key in the Authorization header. Top-level <code>roadmap.ionity</code> files are pushed to ai.ionity server memory (Cloudflare KV) for recall over HTTP or MCP - only roadmap items, folder display name and key leave the PC. Details: <a href="neuro-technology.html">INT &amp; ai.ionity</a>.</li><li>Agent and IDE controls: desktop inline AI/FIM proposals require Accept/Reject; structured artifacts require the reviewed gate; VS Code <b>Propose Patch</b> opens a native diff with Apply/Reject; local Tab FIM refuses non-local endpoints; VS Code language servers provide LSP diagnostics (Fusion LSP status counter); <code>fusion verify</code> runs the CDP browser verification loop. Proof: <a href="agent-manager.html">Agents &amp; IDE</a> &middot; <a href="cli.html">CLI &amp; SDK</a>.</li></ul>
<h2>Free-tier cloud stack (quote only)</h2>
<p class="note">Cloudflare Worker Static Assets and the Ionity-Neuro-Technology INT API are live on the free tier. Firebase Spark, FCM, Crashlytics, Cloud Run, BigQuery, Cloud Storage, Auth0 and Cloudflare Tunnel free tiers require the owner's accounts and acceptance of current provider terms; nothing paid is enabled. Full quotes and apply steps are kept in <code>docs/CLOUD_FREE_STACK.md</code> in the source repository; nothing paid is enabled.</p>
"""
write("trust.html", head("Trust Centre — Ionity Fusion governance, POPIA, data flow, vault spec", "Ionity Fusion trust centre: data-flow diagram, downloadable Governance Statement v1.0 PDF, vault crypto spec, security.txt, POPIA/GDPR DPO contact and no-network guidance.", "trust.html", {"@context": "https://schema.org", "@type": "WebPage", "name": "Ionity Fusion Trust Centre", "publisher": org_ld()}) + trust_body + foot())

# ---------------------------------------------------------------------------
# 7) Changelog
# ---------------------------------------------------------------------------
MCP_HUB_VERSION = next((d["version"] for d in VERSIONS["domains"] if d["host"] == "mcp.ionity.co.za"), "1.0.1")
domain_rows = "".join(
    f"<tr><td><code>{d['host']}</code></td><td><b>{d['version']}</b></td><td>{d['role']}</td><td><a href=\"changelogs/{d['host']}.md\">{d['changelog']}</a></td></tr>"
    for d in VERSIONS["domains"]
)
component_rows = "".join(f"<tr><td><code>{k}</code></td><td><b>{v}</b></td></tr>" for k, v in VERSIONS["components"].items())
mcp_rows = "".join(f"<tr><td>{m['name']}</td><td><b>{m['version']}</b></td><td><code>{m['url']}</code></td><td>{m['status']}</td></tr>" for m in VERSIONS["mcp_endpoints"])
versions_card = f"""<div class="card" id="versions"><h3 style="margin-top:0">Version numbers — domains, subdomains &amp; components</h3>
<p class="note">Single source of truth: <a href="versions.json"><code>versions.json</code></a> (schema <code>{VERSIONS['schema']}</code>, updated {UPDATED}) · live API <a href="https://ai.ionity.co.za/api/versions"><code>/api/versions</code></a> · also served at <code>/.well-known/ionity-versions.json</code>. {VERSIONS['versioning_policy']}</p>
<div class="table-scroll"><table><thead><tr><th>Domain / subdomain</th><th>Version</th><th>Role</th><th>Changelog in repo</th></tr></thead><tbody>{domain_rows}</tbody></table></div>
<div class="table-scroll"><table><thead><tr><th>MCP endpoint</th><th>Version</th><th>URL</th><th>Status</th></tr></thead><tbody>{mcp_rows}</tbody></table></div>
<div class="table-scroll"><table><thead><tr><th>Component / schema</th><th>Version</th></tr></thead><tbody>{component_rows}</tbody></table></div>
</div>"""
changelog_body = f"""<div class="kicker">Changelog · alive product</div><h1>What shipped in Ionity Fusion</h1><p class="lead">Every release is dated, checksummed and versioned. This changelog is linked from the sitemap so people and AI crawlers can see the product is actively maintained. Current platform version: <b>v{APP_VERSION}</b> · build {BUILD_DATE}.</p>
{versions_card}
<div class="card"><h3 style="margin-top:0">2026-12-27 &middot; Notifications, auto-update, source context, version registry &amp; Terraform</h3><ul>
<li><b>Notifications:</b> top-right title-bar bell with blue idle / green working / orange waiting / red attention states, AI history, system messages, unread badge and native Windows toasts for long waits, replies and errors.</li>
<li><b>Auto-update:</b> checks private GitHub repo <code>AntwerpDesignsIonity/ionity-fusion-private</code> first (optional token in the bell panel), falls back to the public mirror, checks on launch and every 6 hours, downloads approved GitHub release assets and launches the installer.</li>
<li><b>Chat sources &amp; context:</b> every AI reply shows a Sources &amp; context block (local files open Canvas, online sources pre-fill the in-chat browser, no-source replies are labelled); web tools become <code>[Wn]</code> citations and the prompt requires a References section. GFM tables render as scrollable sheets; user bubbles are transparent gradient glass with pointer-follow glare. AI turn metrics sit next to each reply's timestamp: elapsed time the AI took, estimated tokens and tool process count, with live counters while streaming.</li>
<li><b>Version registry:</b> <code>versions.json</code>, <code>/api/versions</code>, per-domain changelogs in <code>changelogs/</code>, root <code>CHANGELOG.md</code>, version footer on every page and this domain table.</li>
<li><b>Terraform:</b> real Cloudflare free-tier Terraform in <code>infra/terraform/</code> (KV/D1/R2, Worker custom domain, opt-in DNS records, outputs, tfvars example, validation workflow).</li>
<li><b>AETHER profile pictures:</b> Ionity's local random AETHER avatar generator (seeded gradient/orbit/particle pictures, shuffleable) plus custom photo upload (resized square on this PC); picker on profile creation and in the title-bar profile menu.</li>
<li><b>QoL:</b> CLI <code>fusion versions</code> and <code>fusion changelog</code>, <code>npm run test:versions</code> consistency check, <code>.editorconfig</code>, private mirror release <code>v1.0.0</code> with matching assets.</li>
</ul></div>
<div class="card"><h3 style="margin-top:0">2026-12-27 &middot; Ionity-Neuro-Technology INT, ai.ionity roadmap.ionity &amp; auto-added Ionity tooling</h3><ul>
<li><b>Rebrand:</b> Neumathway is now <b>Ionity-Neuro-Technology INT</b> across the Worker, agent card, CLI (<code>fusion int</code>), docs and site. Canonical endpoints are <code>/api/neuro-technology/health</code> and <code>/api/neuro-technology/plan</code>; legacy <code>/api/neumathway/*</code> routes remain as aliases. New explainer: <a href="neuro-technology.html">Ionity-Neuro-Technology INT, ai.ionity &amp; roadmap.ionity</a>.</li>
<li><b>ai.ionity folder system:</b> the folder memory system is branded ai.ionity. Workspaces now carry a visible top-level <code>roadmap.ionity</code> (never nested in .Ionity Fusion/AEDi) with a random workspace_key; Fusion injects open roadmap items into AI prompts.</li>
<li><b>Server-side roadmap memory + MCP:</b> <code>POST /api/roadmap/push</code>, <code>GET /api/roadmap/recall?key=...</code>, <code>POST /api/roadmap/append</code> and MCP endpoint <code>/api/roadmap/mcp</code> (also <code>/api/neuro-technology/mcp</code>) with tools <code>int_plan</code>, <code>int_health</code>, <code>roadmap_recall</code>, <code>roadmap_push</code> and <code>roadmap_append</code>, backed by Cloudflare KV.</li>
<li><b>CLI + local API:</b> <code>fusion int</code>, <code>fusion roadmap [--add|--push|--recall]</code>, <code>POST /v1/int/plan</code> and <code>/v1/roadmap*</code> endpoints.</li>
<li><b>Ionity tooling auto-added:</b> on first unlock Fusion seeds Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot and the ai.ionity Roadmap + INT MCP. Zero-auth endpoints auto-connect; Scope and TaxPilot stay enabled and wait for a signed-in Firebase ID token or Ionity <code>mpk_</code> API key in the Authorization header.</li>
</ul></div>
<div class="card"><h3 style="margin-top:0">2026-12-26 &middot; Parity, AEO &amp; governance release</h3><ul>
<li><b>Agent Manager canvas:</b> Mission Control now shows parallel background agents as live cards (status, mode, latest output, tool count, worktree branch) beside the inbox and stream view.</li>
<li><b>Artifacts &amp; approval gates:</b> Artifact Reviewer exports Markdown and standalone HTML, lists evidence (edits, commands/tests, screenshots/recordings, files) and gates approval behind an explicit reviewed checkbox. Editor inline AI/FIM proposals show red/green diffs with Accept/Reject (Tab accepts).</li>
<li><b>CLI, server, SDKs:</b> <code>fusion run</code>, <code>fusion --mini</code>, <code>fusion plan</code>, <code>fusion serve</code> (HTTP + NDJSON streaming + WebSocket), <code>fusion verify</code> CDP loop, plus Python and TypeScript SDKs.</li>
<li><b>VS Code extension v1.0.0 (VSIX):</b> Agent Panel, Explain Selection, Propose Patch with native diff + Apply/Reject gate, local FIM Tab autocomplete, LSP diagnostics status/command, CDP Verify Page, server health.</li>
<li><b>Local FIM + LSP:</b> desktop inline completion calls local model runtimes (Ollama / LM Studio / llama.cpp / vLLM / Jan) for fast fill-in-the-middle; remote endpoints are refused. VS Code language servers provide LSP diagnostics surfaced in the extension.</li>
<li><b>No-network mode:</b> opt-in toggle in Settings &rarr; Vault &amp; privacy enforced in Rust for chat, agent runs, sub-agents, background missions and conflicting opt-ins (ML sharing, MCP auto-connect, geolocation, Autopilot); documented on <a href="trust.html">Trust</a>.</li>
<li><b>AEO &amp; discovery:</b> <code>llms-full.txt</code>, signed-contact <code>security.txt</code> with published PGP key, <code>.well-known/agent.json</code> A2A card, <code>humans.txt</code>, changelog, per-feature pages (local memory, vault, MCP, agents &amp; IDE), pricing, FAQ and comparison table, sitemap and richer <code>sameAs</code>.</li>
<li><b>Governance PDFs, SBOM, signatures:</b> Governance Statement v1.0 PDF, Vault &amp; Folder-Memory Crypto Spec v1.0 PDF, CycloneDX 1.5 SBOM (624 npm/Cargo components), MCP <code>server.json</code>, and keyless Sigstore cosign signing wired into the release workflow for the next tag.</li>
</ul></div>
<div class="card"><h3 style="margin-top:0">v1.0.0 — December 2026</h3><ul>
<li><b>Governed agentic workspace:</b> Main AI / Agent handoffs, streaming with live tool telemetry, Stop button, Mission Control parallel agents with Git worktree isolation, Plan / Prep / Work modes, Ionity Horse persistence, Effort Auto/mesh.</li>
<li><b>Memory &amp; RAG:</b> append-only .ionity.ai folder memory, nested AI Nest (RAG vectors, ML, relations, telemetry, presets, documents), migrateable location, opt-in de-identified ML outbox.</li>
<li><b>Code &amp; verification:</b> CodeMirror 6 multi-tab editor with Ctrl+I inline AI and Alt+Space completion, Git diff + checkpoints + rollback, structured Artifact reviewer with inline comments, live PTY terminal, browser subagent with screenshots, Scope forensic workbench, isolated Dropzone for script testing and malware inspection.</li>
<li><b>Interface:</b> white-mode Aether Matrix halftone backdrop page-wide, mouse-following 3D headline/header/sections/cards, magnetic hero, mobile dock &amp; install prompts, PWA manifest and service worker.</li>
<li><b>Cloud &amp; distribution:</b> Cloudflare Worker Static Assets, deterministic Ionity-Neuro-Technology INT API, free-tier Terraform, CLI/SDK (fusion run/serve/plan), brand pack, cross-device smoke tests.</li>
<li><b>Governance:</b> Governance Statement v1.0 PDF, vault crypto spec, POPIA/DPO notes, security.txt, llms-full.txt, agent.json, SBOM.</li>
</ul></div>
<div class="card"><h3 style="margin-top:0">Earlier iterations</h3><ul><li>Website redesign: minimal, responsive, installable PWA with 3 download choices (Installer, Portable, Browser Extension).</li><li>Connector catalog: 31 MCP connectors with category sections and uniform icons.</li><li>Vault, device-key login, optional lock screen, StartGate profiles and Google sign-in configuration.</li></ul></div>
<p class="note">Versioned history is recorded here and on the <a href="download.html">Download</a> page with checksums for every asset. No external trackers are used on this site.</p>"""
write("changelog.html", head("Changelog — Ionity Fusion", f"Ionity Fusion changelog and version registry: v{APP_VERSION} release notes, Ionity domain/subdomain versions, changelogs in repo, notifications, auto-update, INT, ai.ionity roadmap, Terraform and governance.", "changelog.html", {"@context": "https://schema.org", "@type": "WebPage", "name": "Ionity Fusion Changelog", "publisher": org_ld()}) + changelog_body + foot())

# ---------------------------------------------------------------------------
# 8) CLI + SDK page
# ---------------------------------------------------------------------------
cli_body = f"""<div class="kicker">CLI &middot; local server &middot; SDK &middot; VS Code</div><h1>Run Ionity Fusion from any terminal, CI or editor</h1><p class="lead">The <code>fusion</code> CLI exposes the governed workspace headlessly: run prompts through the bundled/local OpenCode engine, print compact mini output, call the deterministic Ionity-Neuro-Technology INT planner, start a local HTTP/NDJSON/WebSocket API for automation and SDKs, request local FIM completions, or verify a page with the CDP browser-agent loop. The VS Code extension builds on the same engine and <code>fusion serve</code>.</p>
<div class="badge-row"><span class="tag green">v1.0.0</span><span class="tag">Node 22+</span><span class="tag">MIT core</span><span class="tag violet">Python + TypeScript SDKs</span><span class="tag">VSIX published</span></div>
<h2>Install &amp; run</h2>
<pre><code># Install the fusion bin from the public repository
npm install -g https://github.com/AntwerpDesignsIonity/ionity-fusion/releases/download/v1.0.0/ionity-fusion-1.0.0.tgz

# Headless run (uses the bundled/local OpenCode engine, or FUSION_OPENCODE)
fusion run "Harden the APK release pipeline" --workspace . --json

# Compact mini mode for scripts and terminals
fusion --mini "Summarise this repository"

# Ionity-Neuro-Technology INT deterministic plan (no model call; fusion plan is an alias)
fusion int "build RAG over this folder and zip the docs"

# ai.ionity top-level roadmap.ionity: create, add, push server-side, recall
fusion roadmap --workspace . --add "Ship INT roadmap memory" --phase now
fusion roadmap --workspace . --push
fusion roadmap --workspace . --recall

# Local HTTP + NDJSON streaming + WebSocket server (port 8791)
fusion serve --port 8791

# CDP browser-agent verify loop with proof screenshot
fusion verify --url https://ai.ionity.co.za/ --expect "Agentic Coding" --screenshot proof.png --json</code></pre>
<p class="note"><b>Prefer a pinned package?</b> Install the release tarball: <code>npm install -g {RELEASES}ionity-fusion-1.0.0.tgz</code> (107 KB, SHA-256 <code>82ef454d3afdae7a80c253618a81f3bd38bc8c1dd19805594147ce53c64730bd</code>). The root package ships only <code>cli/</code>, <code>sdk/</code>, <code>extensions/vscode/</code>, the Ionity-Neuro-Technology INT worker, README, licence and server.json (29 files, 272 KB unpacked).</p>
<h2>Command map</h2>
<div class="table-scroll"><table><thead><tr><th>Command</th><th>What it does</th><th>Engine / network</th></tr></thead><tbody>
<tr><td><code>fusion run "&lt;prompt&gt;"</code></td><td>Runs the prompt; returns answer, tools, engine path, model, timing. <code>--json</code> for machines; <code>--workspace</code>, <code>--model</code>, <code>--auto</code>, <code>--local</code>, <code>--strict</code>.</td><td>Bundled / PATH OpenCode engine. Falls back to the deterministic offline workspace analyst and reports <code>engine_source</code> / <code>engine_error</code>; <code>--strict</code> fails instead.</td></tr>
<tr><td><code>fusion --mini "&lt;prompt&gt;"</code></td><td>Compact one-paragraph output for scripts or quick checks; with no prompt opens a small loop.</td><td>Same engine/fallback path.</td></tr>
<tr><td><code>fusion int "&lt;intent&gt;"</code> / <code>fusion plan</code></td><td>Ionity-Neuro-Technology INT deterministic symbols, route, guardrails, de-identified preview and GAT-lite graph attention. <code>--remote</code> calls <code>/api/neuro-technology/plan</code> (legacy <code>/api/neumathway/plan</code> alias works); <code>--nodes</code>/<code>--relations</code> pass JSON or <code>@file</code>.</td><td>No model call. Local by default.</td></tr>
<tr><td><code>fusion roadmap</code></td><td>Creates/reads the top-level <code>roadmap.ionity</code> in the workspace root (never nested), adds items with <code>--add</code>, pushes with <code>--push</code> to ai.ionity server memory, recalls/merges with <code>--recall</code>.</td><td><code>--push</code>/<code>--recall</code> contact <code>https://ai.ionity.co.za</code> (Cloudflare KV); only roadmap items, folder name and workspace_key are sent.</td></tr>
<tr><td><code>fusion serve</code></td><td>Local API on <code>127.0.0.1:8791</code> (configurable) for run, stream, plan, FIM and WebSocket clients.</td><td>Engine per request; optional <code>FUSION_SERVER_TOKEN</code> bearer auth.</td></tr>
<tr><td><code>fusion verify</code></td><td>Launches headless Edge/Chrome, drives actions over CDP, collects console/network errors, checks assertions, saves proof PNG, exits non-zero on failure.</td><td>Only the URL you pass + loopback DevTools port.</td></tr>
</tbody></table></div>
<h2>Local HTTP, NDJSON &amp; WebSocket API</h2>
<pre><code>fusion serve --port 8791

curl http://127.0.0.1:8791/health
curl -X POST http://127.0.0.1:8791/v1/int/plan -H "content-type: application/json" -d '{{"query":"zip my docs"}}'
curl "http://127.0.0.1:8791/v1/roadmap?workspace=."
curl -X POST http://127.0.0.1:8791/v1/roadmap/push -H "content-type: application/json" -d '{{"workspace":"."}}'
curl -X POST http://127.0.0.1:8791/v1/roadmap/recall -H "content-type: application/json" -d '{{"workspace":"."}}'
curl -X POST http://127.0.0.1:8791/v1/run -H "content-type: application/json" -d '{{"prompt":"Summarise README","workspace":"."}}'
curl -N -X POST http://127.0.0.1:8791/v1/run/stream -H "content-type: application/json" \\
  -d '{{"prompt":"Summarise README","workspace":".","mini":true}}'

# Local FIM only: Ollama or localhost OpenAI-compatible runtime; remote hosts are refused (HTTP 400)
curl -X POST http://127.0.0.1:8791/v1/fim -H "content-type: application/json" \\
  -d '{{"prefix":"export function add(a, b) {{\\n","suffix":"\\n}}","model":"qwen2.5-coder:1.5b","style":"ollama","endpoint":"http://127.0.0.1:11434"}}'</code></pre>
<p class="note">WebSocket <code>ws://127.0.0.1:8791/v1/ws</code> accepts <code>{{"id":"1","action":"plan","query":"..."}}</code>, <code>{{"id":"2","action":"run","prompt":"...","workspace":"."}}</code> or <code>action:"fim"</code> and replies with the same <code>id</code> and typed events. The server binds loopback by default; bodies are capped at 1 MiB; set <code>FUSION_SERVER_TOKEN</code> to require <code>Authorization: Bearer &lt;token&gt;</code> on every endpoint except <code>/</code> and <code>/health</code>.</p>
<h2>Python SDK</h2>
<pre><code>from sdk.python.ionity_fusion import FusionClient

client = FusionClient("http://127.0.0.1:8791")
plan = client.plan("build RAG over this folder", nodes=[{{"id": "n1", "label": "folder memory"}}])
print(plan["route"])
print(client.run("Summarise README", workspace=".", mini=True)["answer"])
for event in client.stream("Summarise README", workspace=".", mini=True):
    if event.get("type") == "result":
        print(event["result"]["answer"])</code></pre>
<p class="note">Standard library only. Install with <code>pip install -e sdk/python</code> from the repository, or copy the package. <code>FusionClient(endpoint, token=None, timeout=240)</code>; <code>ws_url()</code> returns the matching WebSocket URL.</p>
<h2>TypeScript SDK</h2>
<pre><code>import {{ FusionClient }} from "@ionity/fusion-sdk";  // or ./sdk/typescript/dist/index.js in the repo

const fusion = new FusionClient("http://127.0.0.1:8791");
console.log(await fusion.health());
console.log((await fusion.plan("zip my docs")).route);
console.log((await fusion.run("Summarise README", ".", {{ mini: true }})).answer);
for await (const ev of fusion.stream("Summarise README", {{ workspace: ".", mini: true }})) {{
  if (ev.type === "result") console.log(ev.result.answer);
}}</code></pre>
<p class="note">Zero dependencies, ESM + <code>.d.ts</code>, works in Node 18+, Bun, Deno and browsers. Source lives in <code>sdk/typescript</code>; compiled <code>dist/</code> is included for zero-build use.</p>
<h2>VS Code extension (v1.0.0 VSIX)</h2>
<pre><code># 1. Download ionity-fusion-1.0.0.vsix from the Download page
# 2. VS Code -> Extensions -> ... -> Install from VSIX
# 3. Optional: start a local server for HTTP fallback
fusion serve --port 8791</code></pre>
<ul>
<li><b>Open Agent Panel</b> - chat with an Agent (edit + verify) switch; engine, tools and timing shown.</li>
<li><b>Run Prompt</b>, <b>Explain Selection</b> (read-only preview), <b>Propose Patch for Selection (Diff Review)</b> with native VS Code diff and explicit Apply/Reject gate.</li>
<li><b>Tab autocomplete (FIM)</b> - ghost text accepted with Tab from a local code model (<code>ionityFusion.fimModel</code>, <code>fimEndpoint</code>, <code>fimStyle</code>); non-local endpoints refused.</li>
<li><b>LSP diagnostics</b> - VS Code language extensions provide LSP; the Fusion status-bar counter and <b>Show Language Diagnostics</b> surface errors/warnings.</li>
<li><b>Verify Page (CDP Browser Loop)</b> - runs <code>fusion verify</code> and opens the proof screenshot.</li>
<li><b>Check Local Server Health</b> - pings <code>fusion serve</code>.</li>
</ul>
<h2>Environment</h2>
<ul><li><code>FUSION_OPENCODE</code> - path to the OpenCode executable (defaults to bundled engine, install dir or PATH).</li><li><code>FUSION_MODEL</code> - optional OpenCode model reference (e.g. <code>deepseek/deepseek-flash</code>).</li><li><code>FUSION_ENDPOINT</code> - CLI forwards <code>run</code> to a running <code>fusion serve</code> when set.</li><li><code>FUSION_SERVER_TOKEN</code> - bearer token for the local server and clients.</li><li><code>FUSION_FIM_MODEL</code>, <code>FUSION_FIM_ENDPOINT</code>, <code>FUSION_FIM_STYLE</code> - local-only FIM defaults (<code>ollama</code> or <code>openai</code>).</li><li><code>CHROME_PATH</code> - Chromium/Edge/Chrome executable for <code>fusion verify</code>.</li><li><code>IONITY_ROADMAP_API</code> - override the roadmap server base URL (default <code>https://ai.ionity.co.za</code>).</li></ul>
<p class="note">Source layout: <code>cli/</code> &middot; <code>sdk/</code> &middot; <code>extensions/vscode/</code>. Tests: <code>qa/cli-test.mjs</code> (HTTP, WS, Python/TS SDK, FIM guard, CDP, INT + roadmap), <code>qa/roadmap-test.mjs</code> (INT + roadmap MCP/KV) and <code>qa/vscode-extension-test.mjs</code>. CLI never prints secrets; engine runs inherit only the env they need. No telemetry.</p>"""
write("cli.html", head("CLI & SDK — Ionity Fusion headless, fusion run, fusion serve", "Ionity Fusion CLI and SDK: fusion run for CI and headless prompts, fusion --mini, fusion plan Ionity-Neuro-Technology INT routes, fusion serve local HTTP/NDJSON API with Python and TypeScript SDKs.", "cli.html", {"@context": "https://schema.org", "@type": "WebPage", "name": "Ionity Fusion CLI & SDK", "publisher": org_ld()}) + cli_body + foot())

# ---------------------------------------------------------------------------
# 8b) Ionity-Neuro-Technology INT + ai.ionity folder system + roadmap.ionity
# ---------------------------------------------------------------------------
INT_FAQ = [
 ("What is Ionity-Neuro-Technology INT in one sentence?", "INT is Ionity's own deterministic neuro-symbolic layer that sits between any AI and the work: it reads intent with symbolic rules, ranks your context with a tiny graph-attention step, applies POPIA/GDPR/WIPO guardrails and returns a structured plan - without calling another model."),
 ("Is Ionity-Neuro-Technology INT a new AI model?", "No. It is not an LLM and does not generate prose. INT is a deterministic reasoning and memory layer (formerly called Neumathway). The AI model plans or answers; INT decides which route, which context nodes, which guardrails and which memory apply."),
 ("Does INT work with more than AEDi?", "Yes. INT works with the AEDi Framework inside Ionity Fusion and with any AI system: call the HTTP endpoints (plan/health) or connect any MCP client to https://ai.ionity.co.za/api/roadmap/mcp and use int_plan, int_health and the roadmap_* tools."),
 ("What is the ai.ionity folder system?", "ai.ionity is our folder memory system. Each folder carries an append-only, hash-chained .ionity.ai memory note, and each workspace carries a visible top-level roadmap.ionity file. The human folders stay exactly as you organised them."),
 ("What is roadmap.ionity?", "roadmap.ionity is a JSON roadmap file that stays at the top level of a workspace (never nested inside .Ionity Fusion/AEDi). It contains a random workspace_key and roadmap items (phase, status, notes, tags). Fusion creates it automatically on first use, AI reads it as context, and it can be pushed to server-side memory for recall by any AI system."),
 ("Where is the server-side roadmap stored?", "When pushed (fusion roadmap --push, the app's roadmap_push command or the roadmap_push MCP tool), the roadmap is stored in a Cloudflare KV namespace on the ai.ionity.co.za Worker. Recall with GET /api/roadmap/recall?key=<workspace_key> or the roadmap_recall MCP tool. The workspace_key acts as the capability to read/write that roadmap; only the folder name - never the full local path - is sent."),
 ("Which Ionity tooling is added automatically?", "On first unlock Fusion seeds Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot and the ai.ionity Roadmap + INT MCP. Zero-auth endpoints auto-connect. Scope and TaxPilot are installed and enabled but stay paused until you paste their signed-in Firebase ID token or Ionity mpk_ API key in the connector's Authorization header field, because those endpoints reject anonymous requests."),
 ("Does pushing a roadmap send my files or prompts?", "No. Only the roadmap JSON items, workspace display name and workspace_key are sent to ai.ionity.co.za. Files, prompts, chats and the full local folder path are never included."),
]
int_body = f"""<div class="kicker">Ionity-Neuro-Technology INT &middot; formerly Neumathway &middot; by Ionity Global</div>
<h1>Ionity-Neuro-Technology INT: the deterministic brain between your AI and your folders</h1>
<p class="lead">INT (short for <b>Ionity-Neuro-Technology INT</b>) is the part of Ionity Fusion we built ourselves. It is not another chatbot or another LLM. It is a small, deterministic <b>neuro-symbolic layer</b> that works with the <b>AEDi Framework</b> and with <b>any AI system</b>: it reads what you want, decides the route, ranks the right memory, applies POPIA/GDPR and WIPO guardrails, redacts personal data in previews, and keeps your <b>ai.ionity</b> folder system and top-level <b>roadmap.ionity</b> in sync - with zero model calls and about one millisecond of latency.</p>
<div class="int-hero">
  <div class="int-card">
    <h3>Explain it like I am new: the office manager analogy</h3>
    <p class="note" style="margin-bottom:8px">Imagine your AI is a brilliant worker who is fast at writing and coding but does not know your office. <b>INT is the office manager.</b> Before the worker starts, the manager reads the request, opens the right drawers, checks the safety rules and hands back a checklist. After the work, the manager writes the plan and roadmap into the office notebook so every worker - today or next month - remembers.</p>
    <dl class="int-kv">
      <dt>Not a model</dt><dd>No neural network training, no API key, no hallucination. Same input -> same output, every time.</dd>
      <dt>Runs everywhere</dt><dd>Cloudflare Worker at ai.ionity.co.za, the Fusion desktop app, the CLI, the VM worker and any MCP client.</dd>
      <dt>Works with any AI</dt><dd>OpenCode, local Ollama/LM Studio models, cloud models or another agent framework can call INT over HTTP or MCP.</dd>
      <dt>Owned by Ionity</dt><dd>Built in-house by Ionity Global (Pty) Ltd. The former name <b>Neumathway</b> remains as a backward-compatible URL alias.</dd>
    </dl>
  </div>
  <div class="int-card">
    <h3>How a request flows through INT</h3>
    <div class="int-diagram">
      <div class="int-node"><span class="int-dot"></span><div><b>1. You / any AI system</b><small>"Build a RAG search over my folder, zip the docs and check this binary."</small></div></div>
      <div class="int-arrow">&darr;</div>
      <div class="int-node"><span class="int-dot"></span><div><b>2. Ionity-Neuro-Technology INT</b><small>Symbolic intent router + GAT-lite graph attention + POPIA/WIPO guardrails + de-identification.</small></div></div>
      <div class="int-arrow">&darr;</div>
      <div class="int-node"><span class="int-dot"></span><div><b>3. AEDi Framework / your AI</b><small>Receives a structured route (for example retrieve vectors -> rank hybrid -> create archive -> scope analyze) and does the work.</small></div></div>
      <div class="int-arrow">&darr;</div>
      <div class="int-node"><span class="int-dot"></span><div><b>4. ai.ionity memory</b><small>.ionity.ai folder memory + top-level roadmap.ionity + server-side roadmap memory for recall by any AI.</small></div></div>
    </div>
  </div>
</div>
<h2>What INT actually does - four jobs</h2>
<div class="int-steps">
  <div class="int-step"><div class="n">1</div><b>Reads intent symbolically</b><p>Rules map your request to tags and a route. "Zip the docs" becomes <span class="int-chip">create_archive</span>; "inspect this PE file" becomes <span class="int-chip">scope_analyze</span>. No guessing, no model call.</p></div>
  <div class="int-step"><div class="n">2</div><b>Ranks context (GAT-lite)</b><p>A tiny graph-attention step scores the nodes you supply (files, memories, tools). Each node gets 78% of its own keyword score plus 22% of its neighbours' average, so related context rises with it.</p></div>
  <div class="int-step"><div class="n">3</div><b>Applies guardrails + redaction</b><p>POPIA/GDPR de-identification previews replace emails, tokens and phone numbers with <span class="int-chip">[EMAIL_REDACTED]</span>, <span class="int-chip">[TOKEN_REDACTED]</span> and <span class="int-chip">[PHONE_REDACTED]</span>. WIPO, consent and AEDi identity-lock rules travel with every plan.</p></div>
  <div class="int-step"><div class="n">4</div><b>Remembers and routes</b><p>INT exposes <span class="int-chip">int_plan</span>, <span class="int-chip">int_health</span> and the <span class="int-chip">roadmap_*</span> tools over MCP so any AI can plan, recall and push your roadmap.</p></div>
</div>
<div class="table-scroll"><table><thead><tr><th>If you ask about...</th><th>INT route it recommends</th><th>What that means</th></tr></thead><tbody>
<tr><td>Download, zip, archive, package</td><td><code>resolve_target &rarr; fetch_assets &rarr; verify_integrity &rarr; create_archive &rarr; verify_on_disk</code></td><td>Find the files, build the archive, verify the bytes on disk.</td></tr>
<tr><td>Scope, malware, forensic, binary, firmware</td><td><code>dropzone_inspect &rarr; scope_analyze &rarr; classify_findings &rarr; quarantine_deep</code></td><td>Route safely through Dropzone/Scope and classify findings.</td></tr>
<tr><td>RAG, memory, folder, roadmap, search</td><td><code>retrieve_vectors &rarr; rank_hybrid &rarr; attach_citations &rarr; update_memory</code></td><td>Use local folder memory, cite sources and update recall.</td></tr>
<tr><td>Code, bug, build, test</td><td><code>inspect_workspace &rarr; plan_change &rarr; apply_edit &rarr; run_tests &rarr; summarize_diff</code></td><td>Inspect first, change second, verify before claiming success.</td></tr>
<tr><td>Cloud, deploy, MCP, connectors, design, reminders</td><td>Cloud / MCP / design / task route families</td><td>Bring in the right tool family and guardrails.</td></tr>
</tbody></table></div>
<h2>One engine, every system: where INT runs today</h2>
<div class="table-scroll"><table><thead><tr><th>System</th><th>How it reaches INT</th><th>What you get</th></tr></thead><tbody>
<tr><td><b>Cloud (any AI, any language)</b></td><td><code>GET https://ai.ionity.co.za/api/neuro-technology/health</code><br/><code>POST https://ai.ionity.co.za/api/neuro-technology/plan</code></td><td>Canonical INT HTTP API. Legacy aliases <code>/api/neumathway/health</code> and <code>/api/neumathway/plan</code> keep old clients working.</td></tr>
<tr><td><b>MCP (any AI system)</b></td><td><code>https://ai.ionity.co.za/api/roadmap/mcp</code> and <code>/api/neuro-technology/mcp</code></td><td>Tools: <code>int_plan</code>, <code>int_health</code>, <code>roadmap_recall</code>, <code>roadmap_push</code>, <code>roadmap_append</code>. Works in Claude, OpenCode, Cursor, VS Code or any MCP client.</td></tr>
<tr><td><b>Fusion desktop app</b></td><td>Bootstrap seeds Ionity tooling and ensures top-level <code>roadmap.ionity</code>; Main AI/AEDi/Agent prompts include the open roadmap items; Chat and CLI can call INT.</td><td>Fusion remembers what matters without you copying context between chats.</td></tr>
<tr><td><b>Fusion CLI + local server</b></td><td><code>fusion int "..."</code>, <code>fusion plan "..." --remote</code>, <code>fusion roadmap</code>, <code>POST /v1/int/plan</code>, <code>/v1/roadmap</code></td><td>Same INT routes, roadmap file creation and push/recall from terminals and CI.</td></tr>
<tr><td><b>VM agent worker</b></td><td><code>node tools/neuro-technology-worker.mjs --port 8790</code></td><td>Self-hosted INT HTTP worker behind Cloudflare Tunnel for private networks.</td></tr>
</tbody></table></div>
<h2>Try INT in 30 seconds</h2>
<pre><code># 1. Ask INT for a plan over HTTP (no API key, no model call)
curl -s https://ai.ionity.co.za/api/neuro-technology/health
curl -s -X POST https://ai.ionity.co.za/api/neuro-technology/plan \\
  -H "content-type: application/json" \\
  -d '{{"query":"build a RAG over my folder and zip the docs","nodes":[{{"id":"n1","label":"RAG folder memory"}},{{"id":"n2","label":"zip archive"}}],"relations":[{{"from":"n1","to":"n2"}}]}}'

# 2. Same thing from the CLI
fusion int "build a RAG over my folder and zip the docs"
fusion int "build a RAG over my folder and zip the docs" --remote --json

# 3. MCP tool call (any MCP client; shown as JSON-RPC)
POST https://ai.ionity.co.za/api/roadmap/mcp
{{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{{"name":"int_plan","arguments":{{"query":"zip my docs"}}}}}}</code></pre>
<h2>ai.ionity: our folder system + top-level roadmap.ionity</h2>
<p class="lead">The folder system is branded <b>ai.ionity</b> and was built by Ionity Global. It has two visible pieces - and both stay with your files.</p>
<div class="grid-3">
  <div class="card"><h3 style="margin-top:0">.ionity.ai - folder memory</h3><p class="note">An append-only, SHA-256 hash-chained note inside each folder. Every edit, decision and chat event is linked to the previous hash, so tampering is detectable. It is the audit trail and recall source for AEDi.</p></div>
  <div class="card"><h3 style="margin-top:0">roadmap.ionity - top level</h3><p class="note">A JSON roadmap at the <b>workspace root</b> - never hidden in <code>.Ionity Fusion/AEDi</code>. It holds phases (now / next / later / done), status, notes, tags and a random <code>workspace_key</code> used only for server recall. Fusion creates it automatically; edit it, ask AEDi, or use the CLI/MCP.</p></div>
  <div class="card"><h3 style="margin-top:0">Server memory - recall anywhere</h3><p class="note">Push the roadmap to <code>ai.ionity.co.za</code> (Cloudflare KV). Any AI system can recall it via <code>GET /api/roadmap/recall?key=...</code> or the <code>roadmap_recall</code> MCP tool. Only roadmap items, the folder display name and the key are sent - never file contents, prompts or the full local path.</p></div>
</div>
<pre><code># Create / read the top-level roadmap.ionity
fusion roadmap --workspace .

# Add an item (phases: now | next | later | done; status: planned | in_progress | done | blocked | parked)
fusion roadmap --workspace . --add "Connect Scope" --phase now --status in_progress --notes "Paste Scope Bearer token in the connector"

# Remember it server-side, then recall/merge from anywhere
fusion roadmap --workspace . --push
fusion roadmap --workspace . --recall</code></pre>
<div class="card"><h3 style="margin-top:0">MCP tools for the ai.ionity roadmap</h3><p class="note" style="margin-bottom:6px">Add <code>https://ai.ionity.co.za/api/roadmap/mcp</code> as a remote MCP server (Fusion does this automatically as the <b>ai.ionity Roadmap + INT (MCP)</b> connector). The <code>workspace_key</code> in your roadmap.ionity file is the capability key for recall and push.</p><div><span class="int-chip">int_plan</span><span class="int-chip">int_health</span><span class="int-chip">roadmap_recall</span><span class="int-chip">roadmap_push</span><span class="int-chip">roadmap_append</span></div></div>
<h2>Ionity subdomain tooling: auto-added, not hidden</h2>
<p class="note">On first unlock Fusion seeds these Ionity connectors automatically (one-time; remove any you do not want). Zero-auth endpoints auto-connect on launch. Auth-gated endpoints are installed and enabled, then wait for your signed-in Bearer token.</p>
<div class="table-scroll"><table><thead><tr><th>Connector</th><th>Endpoint</th><th>Default behaviour</th></tr></thead><tbody>
<tr><td>Ionity Index</td><td><code>https://index.ionity.co.za/mcp</code></td><td>Auto-connects (zero-auth, read-only).</td></tr>
<tr><td>SEOPilot</td><td><code>https://mcp.ionity.co.za/seo/mcp</code></td><td>Auto-connects; works for audits/tags/sitemaps.</td></tr>
<tr><td>PDFPilot</td><td><code>https://mcp.ionity.co.za/pdfpilot/mcp</code></td><td>Auto-connects (info/audit work without token; token unlocks more).</td></tr>
<tr><td>Ionity Scraper</td><td><code>https://mcp.ionity.co.za/scraper/mcp</code></td><td>Auto-connects.</td></tr>
<tr><td>Sky AIOS</td><td><code>https://mcp.ionity.co.za/sky/mcp</code></td><td>Auto-connects when the Sky origin is reachable.</td></tr>
<tr><td>IONITY NFT</td><td><code>https://mcp.ionity.co.za/nft/mcp</code></td><td>Auto-connects when the NFT origin is reachable.</td></tr>
<tr><td>Scope</td><td><code>https://scope.ionity.co.za/mcp</code></td><td>Installed + enabled; needs a signed-in Scope/Firebase ID token or Ionity <code>mpk_</code> API key in the Authorization header field, then press Connect.</td></tr>
<tr><td>TaxPilot</td><td><code>https://mcp.ionity.co.za/taxpilot/mcp</code></td><td>Installed + enabled; same Bearer-token requirement as Scope.</td></tr>
<tr><td>ai.ionity Roadmap + INT</td><td><code>https://ai.ionity.co.za/api/roadmap/mcp</code></td><td>Auto-connects (zero-auth; capability key protects roadmap writes/recall).</td></tr>
</tbody></table></div>
<h2>Questions, answered plainly</h2>
{faq_html(INT_FAQ)}
<div class="card"><a class="btn btn-primary" href="cli.html">CLI &amp; SDK reference</a> <a class="btn btn-ghost" href="agent-manager.html">Agents &amp; IDE parity</a> <a class="btn btn-ghost" href="local-memory.html">ai.ionity folder memory</a> <a class="btn btn-ghost" href="trust.html">Trust centre</a></div>"""
int_ld = {
    "@context": "https://schema.org",
    "@graph": [
        org_ld(),
        {"@type": "TechArticle", "headline": "Ionity-Neuro-Technology INT + ai.ionity folder system + roadmap.ionity", "description": "Plain-language explanation of Ionity-Neuro-Technology INT (formerly Neumathway): deterministic neuro-symbolic routing, GAT-lite graph attention, POPIA/WIPO guardrails, ai.ionity folder memory, top-level roadmap.ionity and MCP tools.", "author": {"@type": "Organization", "name": "Ionity Global (Pty) Ltd", "url": "https://www.ionity.co.za"}, "publisher": org_ld()},
        {"@type": "HowTo", "name": "Remember a roadmap with ai.ionity and recall it from any AI", "step": [
            {"@type": "HowToStep", "text": "Run fusion roadmap --workspace . to create the top-level roadmap.ionity file."},
            {"@type": "HowToStep", "text": "Add items with fusion roadmap --add or edit roadmap.ionity directly."},
            {"@type": "HowToStep", "text": "Run fusion roadmap --push or call the roadmap_push MCP tool with the workspace_key."},
            {"@type": "HowToStep", "text": "From any AI system, call roadmap_recall over https://ai.ionity.co.za/api/roadmap/mcp or GET /api/roadmap/recall?key=..."},
        ]},
        faq_ld(INT_FAQ),
    ],
}
write("neuro-technology.html", head("Ionity-Neuro-Technology INT, ai.ionity folder system & roadmap.ionity - Ionity Fusion", "What Ionity-Neuro-Technology INT (formerly Neumathway) does, how it works with AEDi and any AI system, the ai.ionity folder system, top-level roadmap.ionity, server-side roadmap memory and auto-added Ionity subdomain tooling.", "neuro-technology.html", int_ld) + int_body + foot())

# ---------------------------------------------------------------------------
# 9) AEO files
# ---------------------------------------------------------------------------
(SITE / ".well-known").mkdir(exist_ok=True)
SECURITY_TXT = f"""Contact: mailto:{CONTACT}
Contact: tel:+27-646-999-877
Expires: 2027-12-31T23:59:59.000Z
Preferred-Languages: en
Canonical: {BASE}/.well-known/security.txt
Policy: {BASE}/trust.html
Encryption: {BASE}/assets/ionity-security-pgp.asc
Acknowledgments: {BASE}/changelog.html
# Ionity Global (Pty) Ltd - Ionity Fusion security reports go to {CONTACT}.
# PGP key fingerprint: 71D1 54DB 203E ABE7 1557 9A2E AE80 92DC 7832 6CBA
# Public key: {BASE}/assets/ionity-security-pgp.asc (private key is held offline by Ionity, never in this repository).
"""
(SITE / ".well-known" / "security.txt").write_text(SECURITY_TXT, encoding="utf-8", newline="\n")
(SITE / "security.txt").write_text(SECURITY_TXT, encoding="utf-8", newline="\n")

agent_card = {
    "name": "Ionity Fusion - Ionity-Neuro-Technology INT Agent",
    "description": "Ionity Fusion by Ionity Global (Pty) Ltd: a local-first agentic coding and development workspace with Ionity-Neuro-Technology INT (formerly Neumathway), a deterministic neuro-symbolic layer for the AEDi Framework and any AI system. Use /api/neuro-technology/plan for intent routing, GAT-lite graph attention and POPIA de-identification previews, and /api/roadmap/mcp for the ai.ionity roadmap.ionity server memory (roadmap_push, roadmap_recall, int_plan).",
    "url": BASE + "/",
    "provider": {"organization": "Ionity Global (Pty) Ltd", "url": "https://www.ionity.co.za", "email": CONTACT},
    "version": APP_VERSION,
    "protocolVersion": "0.3.0",
    "documentationUrl": BASE + "/neuro-technology",
    "iconUrl": BASE + "/assets/icon-512.png",
    "capabilities": {"streaming": False, "pushNotifications": False, "stateTransitionHistory": False},
    "defaultInputModes": ["text/plain", "application/json"],
    "defaultOutputModes": ["application/json", "text/plain"],
    "skills": [
        {
            "id": "int-plan",
            "name": "Ionity-Neuro-Technology INT deterministic plan",
            "description": "Map a request to symbolic intent routes, policy guardrails and GAT-lite graph attention over supplied nodes/relations, with a de-identified preview.",
            "tags": ["agentic", "rag", "mcp", "planning", "popia", "deterministic"],
            "examples": ["build a RAG search over my folder and zip the docs", "inspect a PE binary for malware indicators and zip the findings"],
            "inputModes": ["application/json"],
            "outputModes": ["application/json"],
            "endpoint": BASE + "/api/neuro-technology/plan",
        },
        {
            "id": "int-health",
            "name": "Ionity-Neuro-Technology INT health",
            "description": "Returns engine metadata and symbolic rule identifiers.",
            "tags": ["health", "discovery"],
            "inputModes": ["text/plain"],
            "outputModes": ["application/json"],
            "endpoint": BASE + "/api/neuro-technology/health",
            "legacyEndpoint": BASE + "/api/neumathway/health",
        },
        {
            "id": "int-roadmap-memory",
            "name": "ai.ionity roadmap memory (MCP)",
            "description": "Remember and recall a top-level roadmap.ionity server-side. Tools: roadmap_push, roadmap_recall, roadmap_append (MCP tools/call); HTTP: POST /api/roadmap/push, GET /api/roadmap/recall?key=..., POST /api/roadmap/append.",
            "tags": ["memory", "roadmap", "mcp", "ai.ionity", "recall"],
            "examples": ["roadmap_recall with the workspace_key from roadmap.ionity"],
            "inputModes": ["application/json"],
            "outputModes": ["application/json"],
            "endpoint": BASE + "/api/roadmap/mcp",
        },
    ],
    "endpoints": {
        "plan": BASE + "/api/neuro-technology/plan",
        "health": BASE + "/api/neuro-technology/health",
        "legacyPlan": BASE + "/api/neumathway/plan",
        "mcp": BASE + "/api/roadmap/mcp",
        "mcpAlias": BASE + "/api/neuro-technology/mcp",
        "roadmapPush": BASE + "/api/roadmap/push",
        "roadmapRecall": BASE + "/api/roadmap/recall?key=<workspace_key>",
        "neuroTechnologyDocs": BASE + "/neuro-technology",
        "mcpHub": "https://mcp.ionity.co.za/",
        "mcpRegistryManifest": BASE + "/server.json",
        "llmsFull": BASE + "/llms-full.txt",
        "cliDocs": BASE + "/cli.html",
        "versions": BASE + "/versions.json",
        "versionsApi": BASE + "/api/versions",
        "changelog": BASE + "/changelog.html",
    },
    "contact": {"email": CONTACT, "phone": "+27646999877", "url": "https://www.ionity.co.za", "security": BASE + "/.well-known/security.txt"},
    "security": {"pgpKey": BASE + "/assets/ionity-security-pgp.asc", "fingerprint": "71D154DB203EABE715579A2EAE8092DC78326CBA"},
}
agent_json = json.dumps(agent_card, indent=2, ensure_ascii=False) + "\n"
(SITE / ".well-known" / "agent.json").write_text(agent_json, encoding="utf-8", newline="\n")
(SITE / ".well-known" / "agent-card.json").write_text(agent_json, encoding="utf-8", newline="\n")

mcp_server = {
    "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
    "name": "za.co.ionity/mcp-hub",
    "title": "Ionity MCP Hub",
    "description": "Ionity MCP Hub: PDFPilot plus federated SEO, Scope, Sky AIOS, NFT, TaxPilot and Scraper MCP tools.",
    "version": MCP_HUB_VERSION,
    "websiteUrl": "https://mcp.ionity.co.za/",
    "repository": {"url": "https://github.com/AntwerpDesignsIonity/ionity-fusion", "source": "github", "subfolder": "mcp"},
    "icons": [{"src": BASE + "/assets/icon-512.png", "mimeType": "image/png", "sizes": ["512x512"], "theme": "light"}],
    "remotes": [
        {"type": "streamable-http", "url": "https://mcp.ionity.co.za/pdfpilot/mcp"},
        {"type": "streamable-http", "url": "https://mcp.ionity.co.za/seo/mcp"},
        {"type": "streamable-http", "url": "https://mcp.ionity.co.za/scope/mcp"},
        {"type": "streamable-http", "url": "https://mcp.ionity.co.za/sky/mcp"},
        {"type": "streamable-http", "url": "https://mcp.ionity.co.za/nft/mcp"},
        {"type": "streamable-http", "url": "https://mcp.ionity.co.za/taxpilot/mcp"},
        {"type": "streamable-http", "url": "https://mcp.ionity.co.za/scraper/mcp"},
    ],
}
mcp_text = json.dumps(mcp_server, indent=2, ensure_ascii=False) + "\n"
(ROOT / "server.json").write_text(mcp_text, encoding="utf-8", newline="\n")
(SITE / "server.json").write_text(mcp_text, encoding="utf-8", newline="\n")

(SITE / "humans.txt").write_text(f"""/* TEAM */
Organisation: Ionity Global (Pty) Ltd
Founder: Johan Wilhelm van Antwerp
Contact: {CONTACT}
Security: {CONTACT} (PGP fingerprint 71D1 54DB 203E ABE7 1557 9A2E AE80 92DC 7832 6CBA)
Location: Centurion, Gauteng, South Africa
Website: https://www.ionity.co.za
Product: Ionity Fusion - {BASE}/

/* SITE */
Standards: HTML5, CSS, JavaScript, JSON-LD, PWA, RFC 9116 security.txt, A2A agent card, MCP server.json, CycloneDX SBOM, llms.txt / llms-full.txt
Components: Cloudflare Worker Static Assets, Ionity-Neuro-Technology INT deterministic API, local fonts, no third-party trackers beyond Cloudflare aggregate analytics
Language: en-ZA
Doctype: HTML5
Licence: MIT core - License AED 900 - Policy 986 AED - All Rights Reserved
""", encoding="utf-8", newline="\n")

llms_full = f"""# Ionity Fusion - full product context

Ionity Fusion by Ionity Global (Pty) Ltd is a local-first agentic coding and development workspace and Cross-System AI Programming Interface. Main AI plans; an open-source OpenCode Agent reads code, edits files, runs tests, calls MCP tools and verifies deliverables. It runs on Windows x64 and Linux x64 desktop builds, as an installable PWA on iOS and Android, as a VS Code extension (VSIX), and as a CLI/local API.

Canonical site: {BASE}/  |  Governing law/region: South Africa (POPIA) + GDPR posture  |  Contact: {CONTACT}  |  +27 646 999 877

## Core capabilities
- ai.ionity folder system (brand): top-level roadmap.ionity at the workspace root (never nested in .Ionity Fusion/AEDi; phases/status/notes/tags + random workspace_key) and append-only hash-chained .ionity.ai folder memory (SHA-256 chain from GENESIS). Fusion creates roadmap.ionity automatically on first unlock and injects open items into AI prompts.
- AI Nest: nested .Ionity Fusion/AEDi/<device>/<workspace>/ layers rag, vectors, ml, datasets, relations, telemetry, presets, documents, snapshots. Human folders remain structured; AI file location is configurable in Settings -> AI Nest & training.
- Hybrid RAG: local vector + keyword retrieval with citations to exact files and lines.
- Agentic workspace: streaming with live tool telemetry, Stop, Plan / Prep / Work modes, Ionity Horse multi-pass persistence, Effort Auto/low/medium/high/max.
- Agent Manager canvas (Mission Control): parallel background agents displayed as live cards (status, mode, latest output, tool count, worktree branch); optional Git worktree isolation; shared chat handoff with Main AI.
- Artifacts viewer: structured plans, task lists, walkthroughs/changes and test reports with inline line comments, review evidence (edits, commands/tests, screenshots/recordings, files), export to Markdown or standalone HTML, and an explicit "I reviewed this" approval gate before Approve & Execute/Verify.
- Diff review / approval gates: desktop editor inline AI and FIM completions show red/green diff proposals with Accept edit / Reject (Tab accepts); VS Code "Propose Patch for Selection" opens a native diff with Apply/Reject modal and stale-selection confirmation.
- Code: CodeMirror 6 multi-tab editor, Ctrl+I inline AI, Ctrl+Space/Alt+Space completion, Git diff, checkpoints/rollback, structured Artifact reviewer, live PTY terminal, in-app browser and browser subagent (console/network errors, page text, proof screenshot), Scope forensic workbench (PE/ELF headers, entropy, crypto constants, IoCs, hex, binary diff), isolated Dropzone for script testing and malware inspection.
- CDP browser-agent verify loop: fusion verify --url <url> [--actions JSON] [--expect text] [--expect-selector css] [--screenshot proof.png] [--json] launches headless Edge/Chrome over the Chrome DevTools Protocol, records console/network errors, checks assertions, exits non-zero on failure.
- Tab autocomplete (FIM) + LSP: VS Code extension registers inline completion ghost text accepted with Tab, calling only local runtimes (Ollama /api/generate with suffix or localhost OpenAI-compatible /v1/completions; non-local hosts refused). Desktop editor calls local FIM when the assigned model route is local. LSP diagnostics come from VS Code language extensions and are surfaced via a Fusion LSP status-bar counter and Show Language Diagnostics command. fusion serve exposes POST /v1/fim (local only).
- VS Code extension v1.0.0 (VSIX): Open Agent Panel, Run Prompt (Headless), Explain Selection, Propose Patch for Selection (Diff Review), Verify Page (CDP), Show Language Diagnostics (LSP), Check Local Server Health, Tab FIM. JetBrains plugin is planned next, not shipped.
- CLI: fusion run "<prompt>" (headless OpenCode engine with deterministic offline workspace-analyst fallback), fusion --mini, fusion int / fusion plan (deterministic Ionity-Neuro-Technology INT), fusion roadmap [--add|--push|--recall] (top-level roadmap.ionity + ai.ionity server memory), fusion serve (local HTTP + NDJSON + WebSocket + FIM + /v1/int/plan + /v1/roadmap*), fusion verify (CDP).
- SDKs: Python (sdk/python, FusionClient: health, plan, run, stream, ws_url) and TypeScript (sdk/typescript, ESM + types) with no dependencies.
- Connectors: 31+ MCP connector templates (GitHub, Slack, Notion, Linear, Sentry, Stripe, Supabase, Canva, Figma, Google Workspace, custom) and HTTPS CLI providers. On first unlock Fusion auto-adds Ionity subdomain tooling: Ionity Index (https://index.ionity.co.za/mcp, zero-auth), SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, TaxPilot (Ionity MCP Hub https://mcp.ionity.co.za/<tool>/mcp), Scope (https://scope.ionity.co.za/mcp) and ai.ionity Roadmap + INT (https://ai.ionity.co.za/api/roadmap/mcp). Zero-auth endpoints auto-connect; Scope and TaxPilot stay installed/enabled and accept a signed-in Firebase ID token or Ionity mpk_ API key in the Authorization header field (their endpoints return 401 without a Bearer token).
- Models: OpenCode accounts, API keys, or local models via Ollama, LM Studio, llama.cpp, vLLM, Jan.
- Security: AES-256-GCM vault (ionity-vault/1; fresh 96-bit nonce per save; AAD "ionity-vault/1"; Argon2id m=19456 KiB, t=2, p=1, 32-byte key, 16-byte salt); device-key mode (random 32-byte secret protected with Windows DPAPI current-user or 0600 key file on Linux/macOS); WIPO + GDPR/POPIA guardrails; no telemetry by default; opt-in de-identified ML sharing; DPO {CONTACT}.
- No-network mode: opt-in backend-enforced switch in Settings -> Vault & privacy. Blocks non-local model routes for chat/agent/AEDi/delegated/sub-agents/missions, turns off ML sharing, MCP auto-connect, geolocation lookups and Autopilot, rejects conflicting preference changes; local runtimes and local features keep working. Firewall guidance published on /trust.
- Ionity-Neuro-Technology INT (formerly Neumathway; legacy /api/neumathway/* aliases kept): deterministic neuro-symbolic layer for the AEDi Framework and any AI system. Canonical health/plan: {BASE}/api/neuro-technology/health and {BASE}/api/neuro-technology/plan. Symbolic intent routes, GAT-lite graph attention (0.78 own + 0.22 neighbour average), WIPO + POPIA/GDPR guardrails, de-identified preview, zero model calls, ~1 ms budget. MCP server: {BASE}/api/roadmap/mcp (alias /api/neuro-technology/mcp) with tools int_plan, int_health, roadmap_recall, roadmap_push, roadmap_append. VM worker: tools/neuro-technology-worker.mjs (legacy tools/neumathway-worker.mjs alias). Explainer: {BASE}/neuro-technology.
- ai.ionity server-side roadmap memory: POST {BASE}/api/roadmap/push (body: key, name?, workspace?, items[], replace?), GET {BASE}/api/roadmap/recall?key=<workspace_key>, POST {BASE}/api/roadmap/append. Stored in Cloudflare KV; only roadmap items, folder display name and workspace_key are sent - never files, prompts or the full local path.
- Governance PDFs: Fusion Governance Statement v1.0 ({BASE}/assets/Fusion-Governance-Statement-v1.0.pdf) and Vault & Folder-Memory Crypto Specification v1.0 ({BASE}/assets/Fusion-Vault-Crypto-Spec-v1.0.pdf; source docs/VAULT_CRYPTO_SPEC.md).

## Platforms & downloads
- Windows x64: installer (Ionity.Fusion_1.0.0_x64-setup.exe, 112.1 MB) and portable (IonityFusion.exe, 22.9 MB), v1.0.0, 2026-12-27, unsigned (SmartScreen may warn), SHA-256 published; private GitHub mirror release carries the same assets for in-app auto-update.
- Linux x64: AppImage, .deb, portable tar.gz, binary; v1.0.0, 2026-12-21 previous build; SHA-256 published.
- iOS / Android: installable PWA from {BASE}/.
- macOS universal: NOT yet published (request via {CONTACT}); no binary or hash is claimed.
- Browser extension: Manifest V3 side panel for Chrome, Edge, Brave (offline OCR, native bridge); zip unsigned.
- VS Code extension: ionity-fusion-1.0.0.vsix (82 KB, 2026-12-27, SHA-256 8b1599b4013097fb2b5a430712191b6bf0b8dbc9d072a835587d39127109bab3), unsigned VSIX.
- SBOM: CycloneDX 1.5, 624 npm/Cargo components, {BASE}/assets/SBOM.cdx.json (also release asset SBOM.cdx.json).
- Release signing: SHA-256 for every asset; keyless Sigstore cosign signing wired into the release workflow for the next tag; existing v1.0.0 assets predate signatures and state this plainly. Authenticode signing pending.
- Download page: {BASE}/download.html

## Pricing
Free local-first core (desktop app + PWA, local profiles, folder memory, RAG, 31 MCP connectors, local models or your own keys). AI UNCAPPED usage in the AEDi framework is contact-for-pricing, segmented For School, For Office and For Home. Contact {CONTACT} or +27 646 999 877. See {BASE}/pricing.html

## Comparison positioning (different by design, not "better")
Fusion is built for governed, local-first, cross-system agentic development. Proof-based comparison vs Google Antigravity, opencode, Claude Code and Cursor on: local-first desktop workspace, AES-256 local vault, per-folder hash-chained memory, RAG, 31 MCP connectors, Agent Manager canvas, Artifacts + approval gates, VS Code extension + Tab FIM + LSP, CDP verify loop, local/small models, strict no-network mode, POPIA/GDPR guardrails, South African residence, CLI + local HTTP/WS API + SDKs. Competitor features change; verify current vendor documentation. See {BASE}/compare.html
- Proof pages: {BASE}/neuro-technology.html, {BASE}/agent-manager.html, {BASE}/local-memory.html, {BASE}/vault.html, {BASE}/mcp.html, {BASE}/cli.html, {BASE}/trust.html

## AEO / discovery files
- {BASE}/llms.txt and {BASE}/llms-full.txt
- {BASE}/.well-known/security.txt (RFC 9116; Contact mailto:{CONTACT}; PGP key {BASE}/assets/ionity-security-pgp.asc; fingerprint 71D154DB203EABE715579A2EAE8092DC78326CBA)
- {BASE}/.well-known/agent.json and {BASE}/.well-known/agent-card.json (A2A agent card for Ionity-Neuro-Technology INT plan/health)
- {BASE}/server.json (MCP registry manifest for za.co.ionity/mcp-hub; also repository root server.json)
- {BASE}/humans.txt
- {BASE}/sitemap.xml (includes changelog and all product pages)
- {BASE}/changelog.html

## Trust & compliance
- Governance Statement v1.0 PDF: {BASE}/assets/Fusion-Governance-Statement-v1.0.pdf
- Vault & Folder-Memory Crypto Spec v1.0 PDF: {BASE}/assets/Fusion-Vault-Crypto-Spec-v1.0.pdf (Markdown: {BASE}/assets/VAULT_CRYPTO_SPEC.md)
- Trust centre, data-flow diagram, how to stop egress, no-network mode: {BASE}/trust.html
- Security contact: {CONTACT}; {BASE}/.well-known/security.txt
- Free-tier cloud quotes/status (Cloudflare live; Firebase Spark, Auth0, FCM, Crashlytics, Cloud Run, BigQuery, Cloud Storage, Cloud Observability, Tunnel, VM quote-only, owner action required): docs/CLOUD_FREE_STACK.md in the source repository; summary on {BASE}/trust.html

## Pages
{chr(10).join(f'- {BASE}/{(href[:-5] if href.endswith(".html") and href != "index.html" else "")} - {label}' for href, label in NAV)}
- {BASE}/local-memory.html - local folder memory & RAG
- {BASE}/vault.html - encrypted vault & POPIA/GDPR
- {BASE}/mcp.html - MCP tools & connectors
- {BASE}/trust.html - trust centre, no-network mode, PDFs
- {BASE}/neuro-technology.html - Ionity-Neuro-Technology INT, ai.ionity folder system, roadmap.ionity & auto-added Ionity tooling
- {BASE}/llms-full.txt - this file

## Contact
Ionity Global (Pty) Ltd - Centurion, Gauteng, South Africa - {CONTACT} - +27 646 999 877 - https://www.ionity.co.za
Licence: MIT core - License AED 900 - Policy 986 AED - All Rights Reserved. Proudly South African.
"""
(SITE / "llms-full.txt").write_text(llms_full, encoding="utf-8", newline="\n")
versions_text = json.dumps(VERSIONS, indent=2, ensure_ascii=False) + "\n"
(SITE / "versions.json").write_text(versions_text, encoding="utf-8", newline="\n")
(SITE / ".well-known" / "ionity-versions.json").write_text(versions_text, encoding="utf-8", newline="\n")
# Publish repo changelogs with the site so every domain row links to a real file.
_cl_src = ROOT / "changelogs"
_cl_dst = SITE / "changelogs"
_cl_dst.mkdir(parents=True, exist_ok=True)
if _cl_src.exists():
    for _f in _cl_src.glob("*.md"):
        (_cl_dst / _f.name).write_text(_f.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
if (ROOT / "CHANGELOG.md").exists():
    (_cl_dst / "CHANGELOG.md").write_text((ROOT / "CHANGELOG.md").read_text(encoding="utf-8"), encoding="utf-8", newline="\n")
llms_versions = "## Versions & changelogs\n- Current platform version: " + APP_VERSION + " (build " + BUILD_DATE + "). Machine-readable registry: " + BASE + "/versions.json and " + BASE + "/api/versions; mirror " + BASE + "/.well-known/ionity-versions.json.\n- Domains/subdomains: " + "; ".join(d["host"] + " " + d["version"] for d in VERSIONS["domains"]) + ".\n- Per-domain changelogs: " + REPO + "/tree/main/changelogs and " + BASE + "/changelog.html; root changelog: " + REPO + "/blob/main/CHANGELOG.md.\n\n"
llms_path = SITE / "llms-full.txt"
llms_text = llms_path.read_text(encoding="utf-8")
if "## Versions & changelogs" not in llms_text:
    llms_text = llms_text.replace("## Contact\n", llms_versions + "## Contact\n", 1)
    llms_path.write_text(llms_text, encoding="utf-8", newline="\n")

# 10) Sitemap
pages = ["", "download.html", "agent-manager.html", "pricing.html", "faq.html", "compare.html", "trust.html", "changelog.html", "cli.html", "neuro-technology.html", "local-memory.html", "vault.html", "mcp.html"]
urls = "".join(f"  <url><loc>{BASE}/{(p[:-5] if p.endswith('.html') else p)}</loc><lastmod>{UPDATED}</lastmod><changefreq>weekly</changefreq><priority>{'1.0' if p == '' else '0.8'}</priority></url>\n" for p in pages)
(SITE / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + "</urlset>\n", encoding="utf-8", newline="\n")
crypto_doc = ROOT / "docs" / "VAULT_CRYPTO_SPEC.md"
if crypto_doc.exists():
    (SITE / "assets" / "VAULT_CRYPTO_SPEC.md").write_text(crypto_doc.read_text(encoding="utf-8"), encoding="utf-8", newline="\n")

# Clean URLs: generated pages, canonical/og:url, sitemap and llms files use extensionless
# routes (/download, /trust, ...), which Cloudflare Static Assets serves with HTTP 200.
PAGE_FILES = {p for p in pages if p.endswith(".html")}
PAGE_FILES.add("index.html")
def clean_route(p):
    return "/" if p == "index.html" else "/" + p[:-5]
for fname in [p for p in pages if p.endswith(".html")]:
    fpath = SITE / fname
    txt = fpath.read_text(encoding="utf-8")
    for pf in PAGE_FILES:
        for q in ('"', "'"):
            txt = txt.replace(f"href={q}{pf}{q}", f"href={q}{clean_route(pf)}{q}")
    txt = txt.replace(f'href="index.html#', 'href="/#')
    for pf in PAGE_FILES:
        if pf != "index.html":
            txt = txt.replace(f'href="{pf}#', f'href="/{pf[:-5]}#')
    # canonical / og:url absolute .html -> clean
    import re as _re
    txt = _re.sub(r'(https://ai\.ionity\.co\.za/)((?:[a-z0-9-]+)\.html)(?=["#<])', lambda m: m.group(1) + m.group(2)[:-5], txt)
    fpath.write_text(txt, encoding="utf-8", newline="\n")
for fname in ("llms-full.txt", "llms.txt"):
    fpath = SITE / fname
    if fpath.exists():
        txt = fpath.read_text(encoding="utf-8")
        for pf in PAGE_FILES:
            if pf != "index.html":
                txt = txt.replace(f"{BASE}/{pf}", f"{BASE}/{pf[:-5]}")
        fpath.write_text(txt, encoding="utf-8", newline="\n")
print("Built pages:", ", ".join(p for p in pages if p))
