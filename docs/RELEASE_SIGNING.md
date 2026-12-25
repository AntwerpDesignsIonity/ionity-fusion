# Ionity Fusion — Release Signing, SBOM & Verification

**Version:** 1.0 · **Updated:** 2026-12-26 · **Owner:** Ionity Global (Pty) Ltd · Policy 986 AED · License AED 900

This page describes how Ionity Fusion release assets are built, checksummed, attested and verified — and what is **not** signed yet.

## 1. What ships with a tagged release

| Asset | Produced by | Integrity / signature |
| --- | --- | --- |
| `Ionity Fusion_1.0.0_x64-setup.exe` (NSIS) | `npm run build:app` | SHA-256 in `SHA256SUMS.txt`; Authenticode **not yet** applied |
| `IonityFusion.exe` (portable) | `npm run build:app` + `scripts/package.ps1` | SHA-256 in `SHA256SUMS.txt`; Authenticode **not yet** applied |
| `ionity-fusion-1.0.0.vsix` (VS Code) | `node scripts/build-vscode-extension.mjs` | SHA-256 on Download page; VSIX unsigned |
| `SBOM.cdx.json` (+ `.sha256`) | `node scripts/generate-sbom.mjs` | CycloneDX 1.5, SHA-256 published |
| `SHA256SUMS.txt` / `SHA256SUMS-linux.txt` | `scripts/package.ps1` / Linux release workflow | Signed in CI with keyless Sigstore cosign (next tag) |
| `SHA256SUMS.txt.sig` + `SHA256SUMS.txt.pem`, `SBOM.cdx.json.sig` + `SBOM.cdx.json.pem` | `.github/workflows/release.yml` | Keyless Sigstore `cosign sign-blob` (OIDC, no long-lived key) |

> **Honest status for v1.0.0 (2026-12-25/26):** the Sigstore signing steps were added to the release workflow on 2026-12-26. The assets already uploaded for tag `v1.0.0` predate that workflow run, so they ship with SHA-256 checksums and the SBOM **without** `.sig`/`.pem` files. The next tagged release (or a manual re-run of the release workflow) will include them. Do not claim v1.0.0 binaries are signed; they are not.

## 2. Generate the SBOM locally

```bash
node scripts/generate-sbom.mjs
# writes dist/SBOM.cdx.json, dist/SBOM.cdx.json.sha256,
#        site/assets/SBOM.cdx.json, site/assets/SBOM.cdx.json.sha256
```

- Format: CycloneDX 1.5 JSON (`bomFormat`, `specVersion`, `serialNumber`, `metadata`, `components`).
- Sources: `package-lock.json` (npm components with integrity hashes where present) and `src-tauri/Cargo.lock` (Cargo components with checksums and source).
- The current SBOM lists 624 components. The SHA-256 of `SBOM.cdx.json` is published on the Download page and in the release assets (regenerate after dependency changes; the timestamp changes the digest).

## 3. Verify a release

```powershell
# 1. Checksum (PowerShell)
Get-FileHash ".\Ionity Fusion_1.0.0_x64-setup.exe" -Algorithm SHA256
# compare with https://ai.ionity.co.za/download or SHA256SUMS.txt

# 2. VS Code extension
Get-FileHash ".\ionity-fusion-1.0.0.vsix" -Algorithm SHA256

# 3. SBOM digest
Get-FileHash ".\SBOM.cdx.json" -Algorithm SHA256
Get-Content ".\SBOM.cdx.json.sha256"

# 4. Sigstore signature (releases from the next tag onward)
cosign verify-blob SHA256SUMS.txt `
  --certificate SHA256SUMS.txt.pem `
  --signature SHA256SUMS.txt.sig `
  --certificate-identity-regexp "https://github.com/AntwerpDesignsIonity/ionity-fusion/.*" `
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com"
```

On Linux/macOS use `sha256sum` instead of `Get-FileHash`.

## 4. How CI signs (`.github/workflows/release.yml`)

1. Builds the app + NSIS installer and packages deliverables (`scripts/package.ps1`).
2. Builds the VSIX (`scripts/build-vscode-extension.mjs`) into `../dist/`.
3. Generates the SBOM and copies it to `../dist/` with its fresh SHA-256 file.
4. Installs cosign via `sigstore/cosign-installer@v3` and runs keyless `cosign sign-blob` over `SHA256SUMS.txt` and `SBOM.cdx.json`, writing `.sig` + `.pem` files.
5. Uploads VSIX, SBOM, checksums and signatures to the GitHub Release and workflow artifacts.

Workflow permissions include `contents: write` and `id-token: write` (required for keyless OIDC signing). No signing keys are stored in the repository or GitHub secrets.

## 5. Code signing (Authenticode / Apple / Linux)

| Platform | Status | Needed to finish |
| --- | --- | --- |
| Windows Authenticode | Not signed | EV/OV code-signing certificate + `signtool` step after build; SmartScreen reputation builds over time |
| macOS universal | Not built/published | macOS runner + Developer ID Application certificate + `codesign`/`notarytool` |
| Linux `.deb` / AppImage | Checksums only | Optional GPG signing of `SHA256SUMS-linux.txt` (or cosign, as above) |
| VS Code VSIX | Unsigned package | Optional publisher signing / Marketplace publishing (`vsce publish` with a publisher token) |

All of the above are stated plainly on `https://ai.ionity.co.za/download` and in `site/trust.html`.
