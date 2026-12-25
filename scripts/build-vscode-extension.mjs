#!/usr/bin/env node
// Package extensions/vscode into a VSIX (zip + OPC manifest) without network access.
// Output: dist/ionity-fusion-1.0.0.vsix (or ../dist depending on repo layout).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const extDir = path.join(root, "extensions", "vscode");
const pkg = JSON.parse(fs.readFileSync(path.join(extDir, "package.json"), "utf8"));
const outDir = fs.existsSync(path.join(root, "..", "dist")) && path.basename(root) === "ionity-fusion" && fs.existsSync(path.join(root, "..", "dist", "IonityFusion.exe"))
  ? path.join(root, "..", "dist")
  : path.join(root, "dist");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `ionity-fusion-${pkg.version}.vsix`);
const staging = fs.mkdtempSync(path.join(os.tmpdir(), "fusion-vsix-"));

function xml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
}

const contentTypes = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".png" ContentType="image/png"/>
  <Default Extension=".txt" ContentType="text/plain"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>`;

const manifest = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${xml(pkg.name)}" Version="${xml(pkg.version)}" Publisher="${xml(pkg.publisher)}" />
    <DisplayName>${xml(pkg.displayName)}</DisplayName>
    <Description xml:space="preserve">${xml(pkg.description)}</Description>
    <Tags>${xml((pkg.keywords || []).join(","))}</Tags>
    <Categories>${xml((pkg.categories || []).join(","))}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xml(pkg.engines.vscode)}" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace" />
      <Property Id="Microsoft.VisualStudio.Services.GitHubFlavoredMarkdown" Value="true" />
    </Properties>
    <Icon>extension/icon.png</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE.txt" Addressable="true" />
  </Assets>
</PackageManifest>`;

fs.writeFileSync(path.join(staging, "[Content_Types].xml"), contentTypes);
fs.writeFileSync(path.join(staging, "extension.vsixmanifest"), manifest);
const extOut = path.join(staging, "extension");
fs.mkdirSync(extOut, { recursive: true });
for (const name of ["package.json", "extension.js", "README.md", "icon.png", "LICENSE.txt"]) {
  fs.copyFileSync(path.join(extDir, name), path.join(extOut, name));
}
// Include the CLI entry inside the VSIX so the extension can locate it even when
// the workspace is not the Fusion repository (extensionPath/../cli/bin/fusion.mjs
// is resolved via ionityFusion.cliEntry; this bundled copy is the fallback).
const cliOut = path.join(staging, "cli");
fs.mkdirSync(path.join(cliOut, "bin"), { recursive: true });
fs.mkdirSync(path.join(cliOut, "lib"), { recursive: true });
for (const [from, to] of [
  [path.join(root, "cli", "bin", "fusion.mjs"), path.join(cliOut, "bin", "fusion.mjs")],
  ...fs.readdirSync(path.join(root, "cli", "lib")).filter((n) => n.endsWith(".mjs")).map((n) => [path.join(root, "cli", "lib", n), path.join(cliOut, "lib", n)]),
  [path.join(root, "cloudflare", "worker", "worker.mjs"), path.join(staging, "cloudflare", "worker", "worker.mjs")],
]) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

const zipScript = `
import sys, zipfile, os
staging, out_file = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_file, "w", zipfile.ZIP_DEFLATED) as z:
    for base, _dirs, files in os.walk(staging):
        for name in sorted(files):
            full = os.path.join(base, name)
            rel = os.path.relpath(full, staging).replace(os.sep, "/")
            z.write(full, rel)
print(os.path.getsize(out_file))
`;
const res = spawnSync("python", ["-c", zipScript, staging, outFile], { encoding: "utf8" });
fs.rmSync(staging, { recursive: true, force: true });
if (res.status !== 0) {
  console.error(res.stderr || res.stdout || "VSIX packaging failed");
  process.exit(1);
}
console.log(`Built ${outFile} (${res.stdout.trim()} bytes)`);
