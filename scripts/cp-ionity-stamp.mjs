// Generate CP-IONITY.meta.json — the provenance manifest for the CP-ionity module.
// Usage: node scripts/cp-ionity-stamp.mjs
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = [
  "LICENSE-CP-IONITY.md",
  "src-tauri/src/cliproviders.rs",
  "src-tauri/src/sandbox.rs",
  "src/components/CliProviders.tsx",
  "src/components/SandboxPage.tsx",
  "docs/CLI_PROVIDERS.md",
  "docs/SANDBOX.md",
];
const entries = {};
for (const rel of files) {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) continue;
  const bytes = fs.readFileSync(abs);
  entries[rel] = { sha256: crypto.createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length };
}
const meta = {
  format: "ionity-cp-ionity-meta/1",
  module: "CP-ionity",
  description: "CLI Providers (HTTPS-only auth bridge) and Sandbox (environment copy, folder structure, scoped access) connector layer for Ionity Fusion",
  license: "LicenseRef-CP-ionity",
  governance: { policy: "Policy 986 AED (AEDPOL986M0149)", license: "License AED 900" },
  author: { name: "Johan Wilhelm van Antwerp", orcid: "0009-0005-7181-0347" },
  entity: "Ionity Global (Pty) Ltd · Antwerp Designs",
  repository: "https://github.com/AntwerpDesignsIonity/ionity-fusion",
  private_stamp_tag: "cp-ionity-v1",
  generated_at: new Date().toISOString(),
  files: entries,
};
fs.writeFileSync(path.join(root, "CP-IONITY.meta.json"), JSON.stringify(meta, null, 2) + "\n", "utf8");
console.log(`CP-IONITY.meta.json written (${Object.keys(entries).length} files)`);
