// AEO, governance and discovery checks for the built site/ folder.
// Validates JSON-LD, required files, security.txt, PGP artifact, PGP signature file,
// sitemap coverage, internal links, external-link policy, server.json and the SBOM.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const site = path.join(root, "site");
const read = (rel) => fs.readFileSync(path.join(site, rel), "utf8");

const PAGES = ["index.html", "download.html", "agent-manager.html", "pricing.html", "faq.html", "compare.html", "trust.html", "changelog.html", "cli.html", "neuro-technology.html", "local-memory.html", "vault.html", "mcp.html"];
const REQUIRED = [
  ...PAGES,
  "offline.html", "llms.txt", "llms-full.txt", "humans.txt", "security.txt", "server.json", "versions.json", "sitemap.xml", "robots.txt", "manifest.webmanifest", "sw.js",
  ".well-known/security.txt", ".well-known/security.txt.asc", ".well-known/agent.json", ".well-known/agent-card.json", ".well-known/ionity-versions.json",
  "changelogs/README.md", "changelogs/ai.ionity.co.za.md", "changelogs/CHANGELOG.md",
  "assets/Fusion-Governance-Statement-v1.0.pdf", "assets/Fusion-Vault-Crypto-Spec-v1.0.pdf", "assets/ionity-security-pgp.asc",
  "assets/SBOM.cdx.json", "assets/SBOM.cdx.json.sha256", "assets/VAULT_CRYPTO_SPEC.md", "assets/og-cover.png", "assets/icon-192.png", "assets/icon-512.png",
];
for (const rel of REQUIRED) {
  const full = path.join(site, rel);
  assert.ok(fs.existsSync(full), `missing required site file: ${rel}`);
  assert.ok(fs.statSync(full).size > 0, `empty required site file: ${rel}`);
}
for (const rel of ["assets/Fusion-Governance-Statement-v1.0.pdf", "assets/Fusion-Vault-Crypto-Spec-v1.0.pdf"]) {
  assert.equal(fs.readFileSync(path.join(site, rel)).subarray(0, 5).toString("latin1"), "%PDF-", `${rel} must be a real PDF`);
}

// --- JSON-LD ---
const ldTypes = {};
for (const page of PAGES) {
  const html = read(page);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.ok(blocks.length >= 1, `${page} must contain JSON-LD`);
  const types = [];
  for (const m of blocks) {
    let data;
    try { data = JSON.parse(m[1]); } catch (err) { throw new Error(`Invalid JSON-LD in ${page}: ${err.message}`); }
    const walk = (node) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) return node.forEach(walk);
      if (node["@type"]) types.push(node["@type"]);
      if (node["@graph"]) walk(node["@graph"]);
    };
    walk(data);
    if (page === "index.html") {
      const graph = data["@graph"] || [];
      const org = graph.find((g) => g["@type"] === "Organization");
      assert.ok(org && Array.isArray(org.sameAs) && org.sameAs.length >= 8, "homepage Organization.sameAs must be deepened (>= 8 profiles)");
      assert.ok(org.sameAs.includes("https://www.ionity.co.za") && org.sameAs.includes("https://github.com/AntwerpDesignsIonity/ionity-fusion") && org.sameAs.includes("https://www.youtube.com/@Ionityglobal"), "homepage sameAs should include site, repo and social profiles");
      assert.ok(org.sameAs.includes("https://www.linkedin.com/in/ionity") && org.sameAs.includes("https://orcid.org/0009-0005-7181-0347"), "homepage sameAs should include LinkedIn and ORCID");
    }
  }
  ldTypes[page] = types;
}
for (const page of PAGES.filter((p) => p !== "index.html")) {
  const canonical = (read(page).match(/rel="canonical" href="([^"]+)"/) || [])[1];
  assert.ok(canonical && !canonical.endsWith(".html"), `${page} canonical must be a clean URL`);
  assert.ok(read(page).includes(`<link rel="canonical" href="https://ai.ionity.co.za/${page.replace(/\.html$/, "")}" />`), `${page} canonical mismatch`);
}
assert.ok(ldTypes["faq.html"].includes("FAQPage"), "faq.html must have FAQPage JSON-LD");
assert.ok(ldTypes["local-memory.html"].includes("HowTo"), "local-memory.html must have HowTo JSON-LD");
assert.ok(ldTypes["agent-manager.html"].includes("HowTo"), "agent-manager.html must have HowTo JSON-LD");
assert.ok(ldTypes["neuro-technology.html"].includes("TechArticle") && ldTypes["neuro-technology.html"].includes("HowTo") && ldTypes["neuro-technology.html"].includes("FAQPage"), "neuro-technology.html must have TechArticle + HowTo + FAQPage JSON-LD");
assert.ok(ldTypes["pricing.html"].includes("FAQPage"), "pricing.html must have FAQPage JSON-LD");
assert.ok(ldTypes["download.html"].includes("SoftwareApplication"), "download.html must have SoftwareApplication JSON-LD");
const faqHtml = read("faq.html");
const faqCount = (faqHtml.match(/<details>/g) || []).length;
assert.ok(faqCount >= 18, `FAQ should answer >= 18 questions (found ${faqCount})`);

// --- security.txt (RFC 9116) ---
const sec = read(".well-known/security.txt");
assert.equal(sec, read("security.txt"), "root security.txt must mirror .well-known/security.txt");
for (const field of ["Contact: mailto:ai@ionity.today", "Expires:", "Preferred-Languages:", "Canonical: https://ai.ionity.co.za/.well-known/security.txt", "Policy: https://ai.ionity.co.za/trust.html", "Encryption: https://ai.ionity.co.za/assets/ionity-security-pgp.asc"]) {
  assert.ok(sec.includes(field), `security.txt missing '${field}'`);
}
const expires = new Date((sec.match(/^Expires:\s*(.+)$/m) || [])[1]);
assert.ok(expires.getTime() > Date.now(), "security.txt Expires must be in the future");
assert.ok(sec.includes("71D1 54DB 203E ABE7 1557 9A2E AE80 92DC 7832 6CBA"), "security.txt should show the PGP fingerprint");
const pgp = read("assets/ionity-security-pgp.asc");
assert.ok(pgp.startsWith("-----BEGIN PGP PUBLIC KEY BLOCK-----") && pgp.includes("-----END PGP PUBLIC KEY BLOCK-----"), "PGP public key block must be valid armor");
assert.ok(read(".well-known/security.txt.asc").startsWith("-----BEGIN PGP SIGNATURE-----"), "security.txt.asc must be a detached PGP signature");

// --- agent card + MCP server.json ---
const card = JSON.parse(read(".well-known/agent.json"));
assert.equal(read(".well-known/agent.json"), read(".well-known/agent-card.json"), "agent-card.json must mirror agent.json");
assert.ok(card.name.includes("Ionity Fusion") && card.protocolVersion && Array.isArray(card.skills) && card.skills.length >= 2, "A2A card must include skills");
assert.equal(card.endpoints.plan, "https://ai.ionity.co.za/api/neuro-technology/plan");
assert.equal(card.endpoints.legacyPlan, "https://ai.ionity.co.za/api/neumathway/plan", "legacy Neumathway endpoint must stay documented as an alias");
assert.equal(card.endpoints.mcp, "https://ai.ionity.co.za/api/roadmap/mcp");
assert.ok(card.skills.some((s) => s.id === "int-plan") && card.skills.some((s) => s.id === "int-roadmap-memory"), "agent card must expose INT plan + ai.ionity roadmap skills");
assert.equal(card.security.fingerprint, "71D154DB203EABE715579A2EAE8092DC78326CBA");
const server = JSON.parse(read("server.json"));
assert.equal(read("server.json"), fs.readFileSync(path.join(root, "server.json"), "utf8"), "root server.json must mirror site/server.json");
assert.equal(server.name, "za.co.ionity/mcp-hub");
assert.ok(server.description.length <= 100, "MCP server.json description must be <= 100 chars");
assert.ok(server.$schema.includes("2025-12-11"), "server.json should use the current 2025-12-11 schema");
assert.ok(Array.isArray(server.remotes) && server.remotes.length === 7 && server.remotes.every((r) => r.type === "streamable-http" && r.url.startsWith("https://mcp.ionity.co.za/")), "server.json must declare the 7 streamable-http hub remotes");

// --- sitemap ---
const sitemap = read("sitemap.xml");
for (const page of PAGES) {
  const loc = page === "index.html" ? "https://ai.ionity.co.za/" : `https://ai.ionity.co.za/${page.replace(/\.html$/, "")}`;
  assert.ok(sitemap.includes(`<loc>${loc}</loc>`), `sitemap missing clean URL ${loc}`);
  assert.ok(!sitemap.includes(`${page}</loc>`), `sitemap must not use .html URLs for ${page}`);
}
assert.ok(sitemap.includes("https://ai.ionity.co.za/changelog</loc>"), "sitemap must link the changelog with a clean URL");

// --- internal links + external link policy ---
const ALLOWED_HOSTS = new Set(["www.ionity.co.za", "ionity.co.za", "index.ionity.co.za", "seo.ionity.co.za", "mcp.ionity.co.za", "ai.ionity.co.za"]);
let checkedLinks = 0;
for (const page of PAGES) {
  if (page === "index.html") continue; // homepage already covered by site smoke; still scan assets below
  const html = read(page);
  for (const m of html.matchAll(/href="([^"]+)"/g)) {
    const href = m[1];
    if (/^(mailto:|tel:|#)/.test(href)) continue;
    if (/^https?:\/\//.test(href)) {
      const host = new URL(href).hostname.toLowerCase();
      const directRelease = host === "github.com" && /^\/AntwerpDesignsIonity\/ionity-fusion\/releases\/download\/v1\.0\.0\//.test(new URL(href).pathname);
      assert.ok(ALLOWED_HOSTS.has(host) || directRelease, `${page}: external link not allowed by public-link policy: ${href}`);
    } else {
      const clean = href.split("#")[0].split("?")[0];
      if (!clean) continue;
      const candidates = [];
      if (clean.startsWith("/")) {
        const p = clean.slice(1);
        candidates.push(path.join(site, p), path.join(site, `${p}.html`), path.join(site, p, "index.html"));
      } else {
        candidates.push(path.join(site, clean), path.join(site, `${clean}.html`));
      }
      assert.ok(candidates.some((c) => fs.existsSync(c)), `${page}: broken internal link '${href}'`);
      assert.ok(!/\.html(?:#|$)/.test(clean) || clean.startsWith("assets/") || clean.startsWith("references"), `${page}: internal page link should be clean, not '${href}'`);
      checkedLinks += 1;
    }
  }
}

// --- llms + humans + governance/crypto content ---
const llmsFull = read("llms-full.txt");
for (const needle of ["fusion run", "fusion --mini", "fusion int", "fusion roadmap", "fusion serve", "fusion verify", "Ionity-Neuro-Technology INT", "roadmap.ionity", "ai.ionity folder system", "/api/roadmap/mcp", "Agent Manager canvas", "Artifacts viewer", "No-network mode", "m=19456", "VS Code extension", "Tab autocomplete (FIM)", "security.txt", "agent.json", "server.json", "llms-full.txt"]) {
  assert.ok(llmsFull.includes(needle), `llms-full.txt missing: ${needle}`);
}
assert.ok(read("llms.txt").includes("llms-full.txt") && read("llms.txt").includes("server.json"), "llms.txt must link discovery files");
assert.ok(read("humans.txt").includes("PGP fingerprint") && read("humans.txt").includes("Ionity Global"), "humans.txt content missing");
const cryptoDoc = read("assets/VAULT_CRYPTO_SPEC.md");
for (const needle of ["m = 19456", "t = 2", "p = 1", "AES-256-GCM", "96-bit", "ionity-vault/1", "GENESIS", "SHA-256_hex(prev_hash"]) {
  assert.ok(cryptoDoc.includes(needle) || cryptoDoc.includes(needle.replace(" = ", "=")), `crypto spec missing: ${needle}`);
}
const trust = read("trust.html");
for (const needle of ["No-network mode", "How to stop egress completely", "Fusion-Governance-Statement-v1.0.pdf", "Fusion-Vault-Crypto-Spec-v1.0.pdf", "ionity-security-pgp.asc", "Fusion LSP", "fusion verify", "Ionity-Neuro-Technology INT", "roadmap.ionity", "Scope"]) {
  assert.ok(trust.includes(needle), `trust.html missing: ${needle}`);
}

// --- SBOM ---
const sbom = JSON.parse(read("assets/SBOM.cdx.json"));
assert.equal(sbom.bomFormat, "CycloneDX");
assert.equal(sbom.specVersion, "1.5");
assert.ok(sbom.components.length >= 500, "SBOM should list >= 500 components");
assert.ok(sbom.components.some((c) => c.purl && c.purl.startsWith("pkg:npm/")), "SBOM should contain npm components");
assert.ok(sbom.components.some((c) => c.purl && c.purl.startsWith("pkg:cargo/")), "SBOM should contain cargo components");

console.log("AEO + GOVERNANCE CHECKS PASSED", JSON.stringify({ pages: PAGES.length, faq: faqCount, sameAs: ">=8", internalLinks: checkedLinks, sbomComponents: sbom.components.length, mcpRemotes: server.remotes.length }));
