// Version registry, changelog and Terraform consistency checks.
// Ensures every Ionity domain/subdomain has a stated version + changelog in the repo and
// that package/Cargo/Tauri/CLI/SDK/extension/site/Worker metadata agree with versions.json.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(root, rel));

const registry = JSON.parse(read("versions.json"));
assert.equal(registry.schema, "ionity.versions/1", "versions.json schema must be ionity.versions/1");
assert.ok(registry.updated && registry.organization && registry.versioning_policy, "versions.json must state updated/organization/versioning_policy");
const appVersion = registry.app.version;
assert.match(appVersion, /^\d+\.\d+\.\d+$/, "app version must be semver");

// --- app/component versions agree with sources ---
const pkg = JSON.parse(read("package.json"));
assert.equal(pkg.version, appVersion, "package.json version must match versions.json");
assert.equal(pkg.scripts["test:versions"], "node qa/versions-test.mjs", "package.json must expose test:versions");
assert.ok((pkg.files || []).includes("versions.json") && (pkg.files || []).includes("CHANGELOG.md"), "package files must ship versions.json and CHANGELOG.md");

const cargo = read("src-tauri/Cargo.toml");
assert.ok(new RegExp(`^version\\s*=\\s*"${appVersion.replace(/\./g, "\\.")}"`, "m").test(cargo), "Cargo.toml version must match versions.json");
const tauri = JSON.parse(read("src-tauri/tauri.conf.json"));
assert.equal(tauri.version, appVersion, "tauri.conf.json version must match versions.json");
assert.equal(JSON.parse(read("cli/package.json")).version, appVersion, "cli/package.json version mismatch");
const engine = read("cli/lib/engine.mjs");
assert.ok(engine.includes(`CLI_VERSION = "${appVersion}"`), "cli/lib/engine.mjs CLI_VERSION mismatch");
assert.equal(JSON.parse(read("extensions/vscode/package.json")).version, appVersion, "extensions/vscode/package.json version mismatch");
assert.equal(JSON.parse(read("chrome-extension/manifest.json")).version, appVersion, "chrome-extension/manifest.json version mismatch");
assert.equal(JSON.parse(read("sdk/typescript/package.json")).version, appVersion, "sdk/typescript/package.json version mismatch");
const pyproject = read("sdk/python/pyproject.toml");
assert.ok(new RegExp(`^version\\s*=\\s*"${appVersion.replace(/\./g, "\\.")}"`, "m").test(pyproject), "sdk/python/pyproject.toml version mismatch");
const pyInit = read("sdk/python/ionity_fusion/__init__.py");
assert.ok(pyInit.includes(`__version__ = "${appVersion}"`), "sdk/python __version__ mismatch");
assert.equal(registry.components.desktop, appVersion);
assert.equal(registry.components.worker, appVersion);

// --- changelogs in repo ---
assert.ok(exists("CHANGELOG.md") && read("CHANGELOG.md").includes(`v${appVersion}`), "root CHANGELOG.md must mention the app version");
assert.ok(exists("changelogs/README.md"), "changelogs/README.md missing");
assert.ok(exists("docs/VERSIONS.md"), "docs/VERSIONS.md missing");
assert.ok(Array.isArray(registry.domains) && registry.domains.length >= 10, "versions.json must list all Ionity domains/subdomains");
const hosts = new Set();
for (const d of registry.domains) {
  assert.ok(d.host && !hosts.has(d.host), `duplicate or missing domain host: ${d.host}`);
  hosts.add(d.host);
  assert.ok(d.version, `${d.host} must state a version`);
  assert.ok(d.role && d.status && d.url, `${d.host} must state role/status/url`);
  assert.ok(d.changelog && exists(d.changelog), `${d.host} changelog file missing: ${d.changelog}`);
  assert.ok(read(d.changelog).includes(d.version), `${d.changelog} must mention current version ${d.version}`);
}
for (const required of ["ionity.co.za", "www.ionity.co.za", "ai.ionity.co.za", "mcp.ionity.co.za", "index.ionity.co.za", "seo.ionity.co.za", "scope.ionity.co.za", "notify.ionity.co.za", "sso.ionity.co.za", "ionity.today", "ionity.digital"]) {
  assert.ok(hosts.has(required), `versions.json missing domain ${required}`);
}
const aiDomain = registry.domains.find((d) => d.host === "ai.ionity.co.za");
assert.equal(aiDomain.version, appVersion, "ai.ionity.co.za version must match the app version");
const mcpDomain = registry.domains.find((d) => d.host === "mcp.ionity.co.za");
assert.equal(JSON.parse(read("server.json")).version, mcpDomain.version, "server.json version must match mcp.ionity.co.za registry version");

// --- generated site copies, footer, changelog table, agent card ---
const siteRegistry = read("site/versions.json");
assert.equal(siteRegistry, read("versions.json"), "site/versions.json must mirror root versions.json (run scripts/build_site_pages.py)");
assert.equal(read("site/.well-known/ionity-versions.json"), read("versions.json"), "site/.well-known/ionity-versions.json must mirror versions.json");
const agentCard = JSON.parse(read("site/.well-known/agent.json"));
assert.equal(agentCard.version, appVersion, "agent card version must match versions.json");
assert.equal(agentCard.endpoints.versions, "https://ai.ionity.co.za/versions.json");
for (const d of registry.domains) {
  const page = read("site/changelog.html");
  assert.ok(page.includes(`<code>${d.host}</code>`) && page.includes(d.version), `changelog.html must list ${d.host} ${d.version}`);
  assert.ok(page.includes(d.changelog), `changelog.html must link ${d.changelog}`);
}
for (const page of ["site/index.html", "site/download.html", "site/changelog.html", "site/trust.html"]) {
  if (!exists(page)) continue;
  const html = read(page);
  assert.ok(html.includes(`<meta name="ionity-version" content="${appVersion}" />`), `${page} missing ionity-version meta`);
  assert.ok(html.includes(`Platform v${appVersion}`), `${page} missing platform version footer`);
  assert.ok(html.includes("versions.json"), `${page} footer must link versions.json`);
}
assert.ok(read("site/llms.txt").includes("versions.json") && read("site/llms-full.txt").includes("## Versions & changelogs"), "llms files must document versions");

// --- Worker /api/versions route (mock static ASSETS) ---
const worker = await import("../cloudflare/worker/worker.mjs");
assert.ok(worker.intHealth().version === appVersion, "intHealth version must match versions.json");
const mockEnv = { ASSETS: { fetch: async () => new Response(read("versions.json"), { headers: { "content-type": "application/json" } }) } };
const res = await worker.default.fetch(new Request("https://ai.ionity.co.za/api/versions"), mockEnv);
assert.equal(res.status, 200);
const body = await res.json();
assert.equal(body.schema, "ionity.versions/1");
assert.equal(body.app.version, appVersion);
assert.equal(body.domains.length, registry.domains.length);

// --- Terraform files ---
for (const f of ["versions.tf", "variables.tf", "main.tf", "outputs.tf", "terraform.tfvars.example", "README.md"]) {
  assert.ok(exists(`infra/terraform/${f}`), `missing Terraform file infra/terraform/${f}`);
}
const tfMain = read("infra/terraform/main.tf");
for (const resource of ["cloudflare_workers_kv_namespace", "cloudflare_d1_database", "cloudflare_r2_bucket", "cloudflare_workers_custom_domain", "cloudflare_record"]) {
  assert.ok(tfMain.includes(`resource "${resource}"`), `Terraform main.tf missing resource ${resource}`);
}
assert.ok(exists(".github/workflows/terraform.yml"), "Terraform CI workflow missing");
assert.ok(exists(".editorconfig"), ".editorconfig missing");

console.log("VERSIONS + CHANGELOGS + TERRAFORM CHECKS PASSED", JSON.stringify({
  app: appVersion,
  domains: registry.domains.length,
  mcpEndpoints: registry.mcp_endpoints.length,
  changelogs: registry.domains.length,
  terraform: true,
}));
