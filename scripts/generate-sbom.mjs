#!/usr/bin/env node
// Generate a CycloneDX 1.5 SBOM from package-lock.json + src-tauri/Cargo.lock.
// Outputs: dist/SBOM.cdx.json, site/assets/SBOM.cdx.json and their SHA-256 files.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));

function npmPurl(name, version) {
  const enc = name.startsWith("@") ? `%40${name.slice(1).replace("/", "%2F")}` : encodeURIComponent(name);
  return `pkg:npm/${enc}@${version}`;
}
function cargoPurl(name, version) {
  return `pkg:cargo/${encodeURIComponent(name)}@${version}`;
}

const components = [];
const seen = new Set();
for (const [key, meta] of Object.entries(lock.packages || {})) {
  if (!key || !meta || !meta.version) continue;
  let name = meta.name;
  if (!name) {
    const idx = key.lastIndexOf("node_modules/");
    name = idx >= 0 ? key.slice(idx + "node_modules/".length) : key;
  }
  const purl = npmPurl(name, meta.version);
  if (seen.has(purl)) continue;
  seen.add(purl);
  const comp = {
    type: "library",
    "bom-ref": purl,
    name,
    version: meta.version,
    purl,
    scope: meta.dev ? "optional" : "required",
    properties: [{ name: "ionity:ecosystem", value: "npm" }],
  };
  if (meta.resolved) comp.properties.push({ name: "ionity:resolved", value: String(meta.resolved) });
  if (meta.integrity) comp.hashes = [{ alg: "SHA-512", content: String(meta.integrity).replace(/^sha512-/, "") }];
  if (meta.license) comp.licenses = [{ license: { name: String(meta.license) } }];
  components.push(comp);
}

const cargoLock = path.join(root, "src-tauri", "Cargo.lock");
if (fs.existsSync(cargoLock)) {
  const txt = fs.readFileSync(cargoLock, "utf8");
  for (const block of txt.split(/\r?\n\[\[package\]\]\r?\n/).slice(1)) {
    const name = (block.match(/^name = "([^"]+)"/m) || [])[1];
    const version = (block.match(/^version = "([^"]+)"/m) || [])[1];
    const source = (block.match(/^source = "([^"]+)"/m) || [])[1] || "";
    const checksum = (block.match(/^checksum = "([0-9a-f]+)"/m) || [])[1];
    if (!name || !version) continue;
    const purl = cargoPurl(name, version);
    if (seen.has(purl)) continue;
    seen.add(purl);
    const comp = {
      type: "library",
      "bom-ref": purl,
      name,
      version,
      purl,
      scope: source ? "required" : "optional",
      properties: [{ name: "ionity:ecosystem", value: "cargo" }],
    };
    if (source) comp.properties.push({ name: "ionity:source", value: source });
    if (checksum) comp.hashes = [{ alg: "SHA-256", content: checksum }];
    components.push(comp);
  }
}
components.sort((a, b) => a["bom-ref"].localeCompare(b["bom-ref"]));

const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  serialNumber: `urn:uuid:${crypto.randomUUID()}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [{ vendor: "Ionity Global (Pty) Ltd", name: "ionity-fusion-sbom-generator", version: "1.0.0" }],
    component: {
      type: "application",
      "bom-ref": `pkg:generic/ionity-fusion@${pkg.version}`,
      name: "Ionity Fusion",
      version: pkg.version,
      description: pkg.description,
      licenses: [{ license: { id: "MIT" } }],
      supplier: { name: "Ionity Global (Pty) Ltd", url: ["https://www.ionity.co.za"] },
      externalReferences: [
        { type: "website", url: "https://ai.ionity.co.za/" },
        { type: "vcs", url: "https://github.com/AntwerpDesignsIonity/ionity-fusion" },
      ],
    },
    properties: [
      { name: "ionity:licence", value: "MIT core - License AED 900 - Policy 986 AED - All Rights Reserved" },
      { name: "ionity:npm_components", value: String(components.filter((c) => c.properties.some((p) => p.value === "npm")).length) },
      { name: "ionity:cargo_components", value: String(components.filter((c) => c.properties.some((p) => p.value === "cargo")).length) },
    ],
  },
  components,
};
const text = `${JSON.stringify(sbom, null, 2)}\n`;
const sha = crypto.createHash("sha256").update(text).digest("hex");
for (const dir of [path.join(root, "dist"), path.join(root, "site", "assets")]) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "SBOM.cdx.json"), text);
  fs.writeFileSync(path.join(dir, "SBOM.cdx.json.sha256"), `${sha}  SBOM.cdx.json\n`);
}
console.log(`SBOM.cdx.json written: ${components.length} components, sha256 ${sha}`);
