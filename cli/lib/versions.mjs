// Version registry + changelog helpers shared by `fusion versions` and `fusion changelog`.
import fs from "node:fs";
import path from "node:path";
import { REPO_ROOT } from "./engine.mjs";

const REGISTRY_FILE = path.join(REPO_ROOT, "versions.json");

export function loadVersionRegistry() {
  try {
    const raw = fs.readFileSync(REGISTRY_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && parsed.schema && Array.isArray(parsed.domains)) return parsed;
  } catch {
    /* fall through to embedded minimal registry */
  }
  return {
    schema: "ionity.versions/1",
    updated: "2026-12-27",
    organization: "Ionity Global (Pty) Ltd",
    versioning_policy: "Semantic Versioning for apps/services; calendar releases (YYYY.MM) for corporate web properties. Full registry: versions.json in the repository or https://ai.ionity.co.za/api/versions.",
    app: { name: "Ionity Fusion", version: "1.0.0", build: "2026-12-27", release: "https://github.com/AntwerpDesignsIonity/ionity-fusion/releases/tag/v1.0.0", changelog: "https://ai.ionity.co.za/changelog.html" },
    components: { desktop: "1.0.0", cli: "1.0.0", worker: "1.0.0", int_engine: "INT/1", roadmap_mcp: "2.0.0" },
    domains: [{ host: "ai.ionity.co.za", role: "Ionity Fusion + INT API", version: "1.0.0", changelog: "changelogs/ai.ionity.co.za.md" }],
    mcp_endpoints: [],
  };
}

export function formatVersionRegistry(registry) {
  const lines = [];
  lines.push(`${registry.app?.name || "Ionity Fusion"} platform v${registry.app?.version || "1.0.0"}${registry.app?.build ? ` (build ${registry.app.build})` : ""}`);
  lines.push(`Registry schema: ${registry.schema} · updated ${registry.updated || "unknown"} · ${registry.organization || "Ionity Global (Pty) Ltd"}`);
  if (registry.versioning_policy) lines.push(`Policy: ${registry.versioning_policy}`);
  if (registry.app?.release) lines.push(`Release: ${registry.app.release}`);
  if (registry.app?.changelog) lines.push(`Changelog: ${registry.app.changelog}`);
  lines.push("");
  lines.push("Domains & subdomains:");
  for (const d of registry.domains || []) {
    const extra = [d.role, d.changelog].filter(Boolean).join(" · ");
    lines.push(`  ${String(d.host).padEnd(24)} ${String(d.version).padEnd(9)} ${extra}`);
  }
  if (Array.isArray(registry.mcp_endpoints) && registry.mcp_endpoints.length) {
    lines.push("");
    lines.push("MCP endpoints:");
    for (const m of registry.mcp_endpoints) {
      lines.push(`  ${String(m.name).padEnd(24)} ${String(m.version).padEnd(9)} ${m.status || ""} · ${m.url}`);
    }
  }
  if (registry.components && Object.keys(registry.components).length) {
    lines.push("");
    lines.push("Components:");
    for (const [k, v] of Object.entries(registry.components)) lines.push(`  ${String(k).padEnd(24)} ${v}`);
  }
  lines.push("");
  lines.push("Live registry: https://ai.ionity.co.za/api/versions · https://ai.ionity.co.za/versions.json");
  return lines.join("\n");
}

export function readChangelog(query) {
  const clean = String(query || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const registry = loadVersionRegistry();
  let file = path.join(REPO_ROOT, "CHANGELOG.md");
  let title = "Ionity Fusion changelog";
  let domain = null;
  if (clean) {
    const match = (registry.domains || []).find((d) => {
      const host = String(d.host || "").toLowerCase();
      return host === clean || host === clean.replace(/^www\./, "") || String(d.changelog || "").toLowerCase().includes(clean);
    });
    if (match) {
      domain = match;
      const candidate = path.join(REPO_ROOT, match.changelog || "");
      if (match.changelog && fs.existsSync(candidate)) {
        file = candidate;
        title = `Changelog — ${match.host} (v${match.version})`;
      } else {
        title = `No changelog file found for ${match.host} (expected ${match.changelog})`;
      }
    } else {
      title = `No domain matched '${query}'. Showing the root Ionity Fusion changelog.`;
    }
  }
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    text = `Changelog file not found: ${file}`;
  }
  return { title, file, domain, text };
}
