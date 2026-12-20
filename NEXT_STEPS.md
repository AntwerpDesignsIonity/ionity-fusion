# Ionity Fusion — Required Next Steps (POC → Production)

The POC is complete and working. These are the steps required to take Ionity Fusion from a proven
proof of concept to a signed, fully automated, production-grade product.

## P0 — Required before public distribution

1. **Code signing (Authenticode)**
   - Obtain an OV/EV code-signing certificate (or Azure Trusted Signing).
   - Configure `bundle.windows.certificateThumbprint`, `digestAlgorithm` and `timestampUrl` (or Tauri
     Signing credentials in CI).
   - Sign both `IonityFusion.exe` and the NSIS installer, then verify SmartScreen reputation over time.
   - Store secrets in GitHub Actions secrets (`TAURI_SIGNING_PRIVATE_KEY`, certificate, password).

2. **Run the live Google Sign-In + Firebase acceptance test**
   - Create a Google Cloud project → OAuth consent screen (External/Test) → OAuth Client ID (Desktop
     app) → Google Client ID + secret.
   - Create a Firebase project (Spark free plan) → add Web app → copy Web API key + project ID →
     enable Google provider in Authentication → enable Firestore (region e.g. `africa-south1`) →
     security rules restricting `users/{uid}/**` to the owning user.
   - Paste values in Settings → Google & cloud backup, complete sign-in, run backup → list → download →
     import restore; confirm wrong passphrase rejection and that only ciphertext is in Firestore.
   - Paste the rules from `docs/FIREBASE_RULES.txt` into Firestore → Rules → Publish (users can only
     read/write `users/{uid}/backups/{backupId}`; everything else denied).

3. **Live remote MCP OAuth tests**
   - Verify GitHub official remote (`https://api.githubcopilot.com/mcp/`) in browser OAuth and with a
     PAT header; verify Canva, Slack, Figma, Atlassian, Notion, Linear, Sentry, Stripe and Supabase
     endpoints with real accounts.
   - Create a Google OAuth Web client with **Use this client for an AI-powered agent**, register the
     fixed callback URIs `http://localhost:45101–45109/oauth/callback`, enable the Google Workspace
     MCP services/APIs, then sign in to Gmail, Drive, Calendar, Docs, Sheets, Tasks, Chat, Slides and
     People connectors and verify read/write scopes (see `docs/CONNECTORS.md`).
   - Confirm `mcp-remote` session persistence under `<download dir>/mcp-auth`, token revocation on
     connector removal, and timeout/error UX.
   - Add a live MCP OAuth test checklist and capture connector tool lists as evidence.

4. **Installer GUI + upgrade/uninstall QA**
   - Run interactive installer QA on clean Windows 10/11 VMs (welcome → licence checkbox → directory →
     install → finish), upgrade from previous version, uninstall with and without “Delete app data”.
   - Verify file association / “Open in Ionity Fusion” context menu on a clean machine (no dev tools).

5. **Vault passphrase rotation and recovery**
   - Add “Change passphrase” (re-derive key with new salt, re-seal vault atomically).
   - Optional recovery kit export (encrypted recovery key) and documented lost-passphrase procedure.

6. **Auto-update with signed manifests**
   - Add Tauri updater plugin, signed update artifacts in the release workflow, update channel
     selection, and signature verification. Keep manual installer path as fallback.

7. **CI hardening**
   - Ensure `.github/workflows/ci.yml` and `release.yml` pass on GitHub-hosted runners; add Dependabot,
     secret scanning/push protection, code scanning (CodeQL), and branch protection on `main`.
   - Pin Actions to commit SHAs and enable npm provenance / lockfile enforcement.

## P1 — Enhancements for the 2027 product

1. **Neural memory by default**
   - Bundle or auto-provision a small local embedding model (e.g. via Ollama or an embedded ONNX
     model), with automatic migration/re-embedding of existing chunks when the engine changes.
   - Surface vector dimensions, engine, and migration progress in Connections → AI Providers.

2. **Memory graph visualization & traversal**
   - Interactive graph view of memories, files, tags, folders and `.ionity.ai` entries (already
     collected as relations); click a node to open the memory/file/note; expand neighbours in RAG
     context; highlight learned boosts from ML.

3. **Agent fix mode with approval gates**
   - Extend AEDi pipeline from advisory findings to optional proposed patches / test runs.
   - Require per-fix approval in Balanced mode; full auto-fix only in Speedy with explicit per-workspace
     consent; capture diffs, test results and rollback artifacts in `.ionity.ai`.

4. **OS-level sandboxing for agents**
   - Run OpenCode agent processes with restricted tokens/AppContainer or Windows Sandbox for Strict mode.
   - Enforce read-only grants at the filesystem layer (not just prompt/env), and log actual reads of the
     download/cache folder for audit.

5. **Cloud sync and multi-device memory**
   - Optional account-backed sync of encrypted vault deltas (Firebase or Ionity backend), conflict
     resolution for memories and notes, device list and remote revoke.
   - Signed invite/team spaces with shared memory and role-based access.

6. **ML pipeline upgrades**
   - Add explicit thumbs-up/down capture for Main AI, AEDi and Agent modes; preference editor / reset.
   - Dataset export/import, evaluation harness, A/B retrieval evaluation, and optional fine-tune
     export (stripped dataset) for future local models. Keep privacy redaction tests mandatory.

7. **MCP depth**
   - Remote MCP streamable-HTTP/SSE directly in Rust (remove npx proxy dependency for remote servers).
   - Connector-specific tool permission policy (read-only auto-approve vs critical-action prompt).
   - Live tool-call playground in MCP Tools with audit logging.

8. **RAG quality**
   - Index summaries (not full logs) of `.ionity.ai` per folder; configurable context budgets;
     hybrid reranker; citation coverage metrics; query rewriting for follow-ups.

9. **Chrome / Edge capture extension + OCR companion (MVP shipped; remaining production items)**
   - Shipped: Manifest V3 side-panel extension (`chrome-extension/`) with page/selection/screenshot
     capture, on-demand offline Tesseract.js OCR (`eng`/`afr` bundled), right-click selection send,
     "Save as files" fallback and Chrome Native Messaging bridge (`IonityFusion.exe --native-bridge`)
     that writes `inbox/` Markdown + screenshot and appends a `capture` entry to `.ionity.ai`.
     Installer hooks register the host for Chrome/Edge/Chromium/Brave; portable scripts are in
     `scripts/install-native-host.ps1` / `.sh`.
   - Remaining: publish to Chrome Web Store / Edge Add-ons (review, listing assets, privacy form),
     auto-update the native host manifest when the exe moves, configurable OCR languages download,
     selectable screen-region capture, and a side-by-side web-capture card in Canvas.
   - Extend Canvas with **Extract text (OCR)** for images/PDF pages already in the workspace
     (Windows.Media.Ocr or a bundled Tesseract sidecar; OCR text indexed and searchable), image
     zoom/annotation.
   - Treat captured web text as untrusted input: show source URL, warn on prompt-injection patterns,
     keep domain allow/deny controls and no telemetry.

10. **Streaming agent progress and cancel**
   - Read the OpenCode `--format json` stdout incrementally and emit Tauri events for tool start,
     tool finish and partial text; show live tool chips, elapsed time and a Cancel button that kills
     the engine process tree. Today the run completes before tool activity is returned.

## P2 — Scale, compliance and ecosystem

1. **Enterprise & legal**
   - Complete Data Processing Agreement, POPIA/GDPR DPIA, sub-processor list, retention controls.
   - Licence AED 900 commercial packaging: activation, entitlement checks, invoicing hooks (per
     Rights-Holder terms). Clarify the AED 900 vs AED 990 PDF discrepancy with the Rights-Holder.
   - Signed SBOM + third-party notices automation; licence scanning in CI.

2. **Provider expansion**
   - Additional native adapters (AWS Bedrock, Azure OpenAI, Vertex AI, Mistral native) and model
     capability metadata/cost estimates.
   - Per-role token/cost budgets with alerts; provider fallbacks; offline mode indicator.

3. **UX polish**
   - Onboarding wizard for Google account, Quick Scan and first workspace in one flow.
   - Keyboard palette, accessibility audit (keyboard nav, ARIA, contrast), localization (af-ZA, en-ZA).
   - Optional compact/comfortable density toggle (current default is compact).

4. **Distribution**
   - Winget/Chocolatey package, Microsoft Store (via Ionity XYZ publisher), portable ZIP with
     resources, checksum verification page.
   - Update `README.md`, `POC.md`, `NEXT_STEPS.md` and release assets automatically via the release
     workflow.

## Required accounts, secrets and decisions

| Item | Owner | Needed for |
| --- | --- | --- |
| Windows code-signing certificate / Azure Trusted Signing | Ionity | Signed EXE + installer (P0) |
| Google OAuth Desktop client ID + secret | Ionity/Johan | Live Google Sign-In |
| Firebase project (Web API key, project ID, Firestore, Google provider enabled, rules) | Ionity/Johan | Live cloud backup |
| GitHub org permissions / Actions secrets | Ionity | CI + signed releases |
| Test accounts for Canva, Slack, Figma, Atlassian, Notion, Linear, Sentry, Stripe, Supabase, GitHub OAuth | Ionity | Live remote MCP OAuth verification |
| Google OAuth Web client for Workspace MCP (AI-powered agent setting, redirect URIs 45101–45109, APIs/MCP services enabled) | Ionity/Johan | Live Gmail, Drive, Calendar, Docs, Sheets, Tasks, Chat, Slides, People connectors |
| Decision: AED 900 vs AED 990 licence wording | Rights-Holder | Licence text consistency |
| Decision: cloud region (`africa-south1` recommended) | Ionity | POPIA-aligned Firebase setup |

## Automation already in the repo

- `.github/workflows/ci.yml` — Rust tests, TypeScript/Vite build, repository hygiene checks.
- `.github/workflows/release.yml` — builds the OpenCode engine with Bun 1.4.4, builds Tauri + NSIS
  installer, packages `dist/` with SHA-256, uploads artifacts and publishes a GitHub Release on tags.
- `.github/workflows/release-linux.yml` — Ubuntu 22.04 Linux build: builds the Linux OpenCode engine,
  runs tests, produces `IonityFusion-linux-x64`, `.deb` and `.AppImage` with `SHA256SUMS.txt`, and
  attaches them to the same GitHub Release (manual dispatch with tag `v1.0.0` or on `v*` tags).
- `scripts/bootstrap.sh` + `scripts/build-opencode.sh` — Linux one-command bootstrap and engine build.
  When GitHub Actions is unavailable, the same steps can run inside an `ubuntu:22.04` Docker container
  and the resulting `.deb`/`.AppImage`/portable binary are attached to the GitHub Release.
- **Linux P0 follow-ups:** interactive `.deb`/AppImage QA on Ubuntu 22.04/24.04 + Fedora, AppImage
  sandbox/FUSE verification, desktop file association for `.ai`/`.ionity.ai`, and Linux code-signing /
  repository hosting (APT repo / Flathub) for production.
- `scripts/bootstrap.ps1` — one-command local setup/build/package.
- `scripts/build-opencode.ps1` — reproducible engine build from the public fork.
- `scripts/package.ps1` — copies EXE/installer/resources to `../dist` and writes `SHA256SUMS.txt`.
- `qa/smoke.mjs` — self-contained E2E smoke test using temp data (no demo data in the repo).

## Definition of done for production

- [ ] Signed installer and portable EXE with verified SmartScreen/reputation.
- [ ] Live Google/Firebase sign-in + encrypted backup/restore evidenced.
- [ ] Live remote MCP OAuth sign-in evidenced across target providers.
- [ ] Interactive installer, upgrade and uninstall QA on clean VMs.
- [ ] Passphrase rotation, signed auto-update and recovery documentation shipped.
- [ ] CI + release workflow green and protected; release notes/SBOM automatically published.
- [ ] Live security review and tabletop incident exercise completed; Policy 986 AED / Licence AED 900
      pack re-confirmed by the Rights-Holder.


## Post-release update — shipped

- Main AI → Agent workload delegation (backend heuristic + `auto_delegate` setting + Chat badge).
- Local AI runtimes (Ollama, LM Studio, llama.cpp, vLLM, Jan, local OpenAI-compatible) and one-click small-model pull.
- Passphrase login OFF by default with DPAPI device-key auto-unlock; Settings toggle to enable/disable; device-key unlock after manual Lock.
- Optional folders: Agent/AEDi in download/chat folder; Canvas from downloads/pasted/captures; compact sidebar workspace + folder search; Environment tab with CLIs, masked env keys, local AI and encrypted DB profiles injected as env only.
- Chat paste text/images, external-directory permission prompt + retry; Memory import files; ML folder auto-published every 30s; Browser Connect-for-AI; custom Ionity icons and edge MENU glare; SOLID UNSEEN references PDF.
- Remaining: live Firebase/Google config, live remote OAuth MCP accounts, Microsoft Partner Center/store URLs, code-signing, interactive Linux QA.
