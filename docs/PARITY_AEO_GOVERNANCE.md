# Ionity Fusion — Tier 1–4 Parity, AEO & Governance Delivery

**Date:** 2026-12-26 · **Release:** v1.0.0 · **Owner:** Ionity Global (Pty) Ltd · **Site:** https://ai.ionity.co.za

This is the delivery map for the Tier 1–4 request. Every claim points to real code, a shipped asset or a published page; gaps are stated as gaps instead of being dressed up.

## Tier 1 — Proof & downloads

| Item | Implemented | Proof / notes |
| --- | --- | --- |
| `/download` page | `site/download.html` (built by `scripts/build_site_pages.py`) | Windows installer + portable, Linux AppImage/.deb/tarball/binary, browser extension zip, VS Code VSIX, SBOM, PWA, CLI one-liners, macOS "not yet published" (no fake hash), SHA-256, size, date and signing badge per asset. |
| Code-signing status | Honest badges + release signing workflow | Windows binaries, VSIX and browser zip are **unsigned**; Authenticode pending. Keyless Sigstore cosign signing is wired in `.github/workflows/release.yml` for the next tag; v1.0.0 assets predate it. See `docs/RELEASE_SIGNING.md`. |
| Hidden agent/engine copy | Homepage copy is in the DOM and readable without JS; added `<noscript>` reveal styles for `.reveal` sections | Homepage still has visible "Agentic coding engine", "Open-source agent engine", "Main AI ↔ Agent handoffs", "Local & small models"; `qa/site-smoke.mjs` passes across 5 viewports. |
| Release assets added | `ionity-fusion-1.0.0.vsix` (73,876 bytes, SHA-256 `996ef420…1367d`), `SBOM.cdx.json` (415,405 bytes, SHA-256 `372373ce…71e5`), `SBOM.cdx.json.sha256` | Uploaded to GitHub Release `v1.0.0`; hashes on the Download page match downloads. |

## Tier 2 — Parity features

| Item | Implemented | Proof / notes |
| --- | --- | --- |
| `fusion run "prompt"` + `fusion --mini` | `cli/bin/fusion.mjs`, `cli/lib/engine.mjs` | Uses bundled/local OpenCode engine; verified against the real bundled engine (`"Reply with exactly OK"` → `OK`, engine `opencode`). Deterministic offline workspace-analyst fallback with `engine_source` / `engine_error` transparency (`--local` forces it, `--strict` fails instead). |
| Local HTTP/WS server | `cli/lib/server.mjs` | `GET /health`, `POST /v1/plan`, `POST /v1/run`, `POST /v1/run/stream` (NDJSON), `POST /v1/fim` (local only), `WS /v1/ws` (ping/health/plan/run/fim). Loopback default, 1 MiB body cap, optional `FUSION_SERVER_TOKEN` bearer auth. Tested in `qa/cli-test.mjs`. |
| Python + TS SDKs | `sdk/python/ionity_fusion`, `sdk/typescript` | Zero-dependency clients with `health`, `plan`, `run`, `stream`, `ws_url`; both tested against the live local server in `qa/cli-test.mjs`. |
| Agent Manager multi-agent canvas | `src/components/MissionControl.tsx` + CSS `.agent-canvas*` | Live cards per background agent (status, mode, latest output, tool count, worktree branch), lane-style backdrop, Mission Inbox and stream view; optional Git worktree isolation in `missions.rs`. Nav label remains "Missions"; page heading "Agent Manager". |
| Artifacts viewer + export | `src/components/ArtifactPanel.tsx` | Plans, task lists, walkthroughs/changes, test reports, screenshots/recordings & files evidence, inline comments, **MD + standalone HTML export** generated locally, reviewed-gate approval. |
| Inline diff review + approval gates | `src/components/CodeEditor.tsx`, `src/components/ArtifactPanel.tsx`, `extensions/vscode/extension.js` | Editor proposals show red/green diffs; **Accept edit/Reject**; **Tab accepts**. Artifact approval disabled until "I reviewed this" is ticked. VS Code Propose Patch opens native diff + Apply/Reject modal, with stale-selection confirmation. |
| CDP browser-agent verify loop | `cli/lib/cdp.mjs`, `fusion verify` | Launches headless Edge/Chrome with loopback DevTools, actions (click/fill/press/wait/waitFor/eval/screenshot), console/network error capture, text/selector assertions, proof PNG, non-zero exit on failure. Verified on a fixture and live pages. |
| VS Code extension (first) | `extensions/vscode/` + VSIX release asset | Agent Panel, Run Prompt, Explain Selection, Propose Patch (diff review), local FIM Tab completions, LSP status/Show Language Diagnostics, Verify Page (CDP), Server Health. JetBrains is **planned next**, not shipped. |
| Tab autocomplete (FIM) with local models | `cli/lib/fim.mjs` (`POST /v1/fim`), `extensions/vscode` inline provider, Rust `ai::fim_complete` used by `inline_ai_assist` | Local-only: Ollama `/api/generate` with `suffix` or localhost OpenAI-compatible `/v1/completions`; non-local hosts refused with HTTP 400. VS Code ghost text accepted with Tab. Tested with a mocked local Ollama endpoint; no real local model was installed on the build machine. |
| LSP | VS Code language extensions + Fusion LSP status-bar counter and `Show Language Diagnostics (LSP)` command; documented in extension README and site | LSP diagnostics are delegated to VS Code's language servers; the desktop CodeMirror editor has language packs + local FIM, not a full LSP client. |
| `server.json` / MCP registry | `server.json` (repo root) + `site/server.json` | Schema `2025-12-11`, name `za.co.ionity/mcp-hub`, 7 streamable-http remotes for `mcp.ionity.co.za`. Validated with the official `mcp-publisher v1.8.42 validate` (**✅ server.json is valid**). Public registry **listing not yet submitted** — `mcp-publisher publish` requires the owner's registry login (GitHub/DNS/HTTP auth). |

## Tier 3 — AEO & discovery

| Item | Implemented | Proof |
| --- | --- | --- |
| `llms-full.txt` | `site/llms-full.txt` | Full capability, download, pricing, trust, AEO, page and contact context; linked from homepage and llms.txt. |
| `security.txt` (RFC 9116 + PGP) | `site/.well-known/security.txt` (+ root mirror) | `Contact: mailto:ai@ionity.today`, `Expires: 2027-12-31`, `Canonical`, `Policy`, `Encryption`; PGP fingerprint `71D1 54DB 203E ABE7 1557 9A2E AE80 92DC 7832 6CBA`; public key `assets/ionity-security-pgp.asc`; detached signature `.well-known/security.txt.asc` verified with PGPy. Private key + passphrase are stored outside the repo (`../.secrets/security-pgp/`). |
| `.well-known/agent.json` | `site/.well-known/agent.json` + `agent-card.json` alias | A2A card (protocol 0.3.0) with Ionity-Neuro-Technology INT plan/health skills, endpoints, contact and security metadata. |
| `humans.txt` | `site/humans.txt` | Team, security, standards, components, licence. |
| `/pricing`, `/faq`, per-feature pages, `/changelog` | `pricing`, `faq`, `compare`, `agent-manager`, `local-memory`, `vault`, `mcp`, `trust`, `changelog`, `cli` (clean URLs, no `.html`) | FAQPage JSON-LD on FAQ + pricing; HowTo on local-memory + agent-manager; SoftwareApplication on download; FAQ, Pricing, Compare, Agent Manager, Vault, MCP, Trust, CLI and Changelog in `sitemap.xml`. |
| Comparison table | `compare.html` | 16 proof-based rows vs Antigravity, opencode, Claude Code and Cursor ("different by design", with proof links; note to verify competitor docs). |
| Deepened `sameAs` JSON-LD | Homepage Organization `sameAs` now 11 profiles (site, index, seo, mcp, GitHub org/repo, LinkedIn, YouTube, Stack Overflow, ORCID) | Validated by `qa/aeo-test.mjs` (>= 8 and specific profiles). |
| Signed releases + SBOM | `scripts/generate-sbom.mjs`, `.github/workflows/release.yml`, `docs/RELEASE_SIGNING.md`, `assets/SBOM.cdx.json` | CycloneDX 1.5 SBOM (624 components) generated from `package-lock.json` + `Cargo.lock`; cosign keyless signing step added and permissions include `id-token: write`. Existing v1.0.0 assets are **not** yet signed. |

## Tier 4 — Governance

| Item | Implemented | Proof |
| --- | --- | --- |
| Governance Statement v1.0 PDF | `site/assets/Fusion-Governance-Statement-v1.0.pdf` (source `governance.html`) | 62 KB A4 PDF: purpose, data-flow boundary, security controls, POPIA/GDPR roles + DPO, retention, ML distillation, review gates, no-network mode, licensing. |
| `/trust` with data-flow diagram + stop-egress steps | `site/trust.html` | Inline SVG data-flow diagram, six-step "How to stop egress completely" guide, per-data egress table, no-network toggle explanation, security practices, free-tier quote-only notes. |
| Vault crypto spec PDF | `site/assets/Fusion-Vault-Crypto-Spec-v1.0.pdf` (source `docs/VAULT_CRYPTO_SPEC.md` + `vault-crypto.html`) | Exact Argon2id params (`m=19456 KiB, t=2, p=1`, 32-byte key, 16-byte salt), AES-256-GCM nonce discipline (fresh 96-bit nonce per seal, AAD `ionity-vault/1`), device-key mode details, `.ionity.ai` chain rule (`SHA-256_hex(prev_hash + "\n" + canonical_json)`, genesis `GENESIS`). |
| Opt-in no-network mode toggle documented and enforced | Settings → Vault & privacy; `Settings.no_network_mode`; guards in `send_chat`, `opencode` (`run_chat`, `run_chat_streaming`, `run_model_prompt`, `run_agent`), `providers::chat_with_resolved`, `missions::mission_spawn`; UI disables conflicting toggles | Default OFF; enabling clears ML sharing/auto-connect MCP/geo/Autopilot; conflicting prefs rejected; local runtimes allowed. Documented on `/trust`, `docs/SECURITY.md`, `docs/VAULT_CRYPTO_SPEC.md`; unit test `providers::tests::no_network_mode_only_allows_local_routes`. |

## Verification run (2026-12-26)

- `cargo test --manifest-path src-tauri/Cargo.toml` — **58 passed, 0 failed, 2 ignored** (includes new no-network route test).
- `npm run build` — TypeScript + Vite build passed.
- `node qa/cli-test.mjs` — HTTP, NDJSON, WebSocket, FIM local guard, Python SDK, TypeScript SDK, CDP verify fixture: **passed**.
- `node qa/vscode-extension-test.mjs` — activation, 7 commands, webview HTML/CSP, FIM provider, endpoint guard: **passed**.
- `node qa/aeo-test.mjs` — 12 pages, 19 FAQ items, JSON-LD, security.txt + PGP armor/signature, agent card, server.json, sitemap, 274 internal links, SBOM: **passed**.
- `mcp-publisher validate server.json` — **valid** (schema 2025-12-11).
- Live: all 12 page URLs + AEO/governance files return **HTTP 200** (clean URLs; `.html` requests redirect to clean URLs); 11 subpages checked via CDP at desktop + mobile with **0 console / 0 network errors**; subpages have **no horizontal overflow** at 360/390/768/1440; homepage smoke passes 5 viewports; `qa/site-ui-smoke.mjs` passes **179/179** checks across 9 device sizes after enlarging the mobile Get Fusion tap target to 44 px.
- Desktop app rebuilt with the new UI/backend (Tauri NSIS build, installer 112.4 MB), packaged (`scripts/package.ps1`) and installed at `%LOCALAPPDATA%\Ionity Fusion\ionity-fusion.exe`; Windows hashes on the Download page match the refreshed GitHub release digests.
- CLI install was verified from the pinned release tarball (`ionity-fusion-1.0.0.tgz`, 107 KB): `npm install -g <release-tarball>` installs the `fusion` bin; `fusion --version`, `fusion plan`, `fusion --mini --local` and the real bundled-engine run all succeeded. (On Windows npm 11, `npm install -g github:...` produced a broken junction to a cleaned cache dir; the published tarball URL is the reliable install path and is what the site documents.)
- Cloudflare Worker deployed with the final site; version `13596358-ec58-4879-9c2d-6554be036c42` (Worker `ionity-fusion-ai`, custom domain `ai.ionity.co.za`). Live `security.txt` detached PGP signature verifies against the published key (`71D154DB203EABE715579A2EAE8092DC78326CBA`).

## Honest gaps / next actions

1. **MCP public registry listing**: manifest is published and validated; actually listing it on `registry.modelcontextprotocol.io` needs the owner's `mcp-publisher login github` (or DNS/HTTP proof for `ionity.co.za`). Not performed here.
2. **Cosign signatures on v1.0.0**: workflow is wired for the next tag; existing v1.0.0 assets are unsigned and labelled so. Authenticode, Apple notarisation and macOS universal build remain pending certificates/runners.
3. **JetBrains plugin**: planned next; not shipped.
4. **Desktop LSP**: the VS Code extension has language-server diagnostics via VS Code; the desktop CodeMirror editor has language packs + local FIM/proposals, not a full LSP client.
5. **Real local FIM model**: FIM was verified against a mocked local Ollama-format endpoint; no Ollama model was installed on the build PC. Configure `qwen2.5-coder:1.5b` (or similar) to use it live.
6. **GitHub Actions billing lock**: CI / Deploy Site runs for this push failed to start with `The job was not started because your account is locked due to a billing issue` (no steps ran). The workflow files are committed and validated locally; they will execute once the account billing issue is resolved. The site was deployed manually through Cloudflare.
7. **PGP key custody**: private key + passphrase are in `E:\.DeepSeek\.Ionity Fusion\.secrets\security-pgp` (outside the repository); move them into an offline vault/password manager and back them up. The key is published and the detached security.txt signature verifies.

## UI polish follow-up (2026-12-26)

- **App headings:** page titles, card/section titles and hero titles now use calm solid ink with balanced wrapping; the perpetual gradient glare animation was removed. Gradient accent pills remain on eyebrows, buttons, active tabs, icon tiles and core surfaces.
- **Mode selector (image 1):** the inline Answer/Plan/Prep/Work/AEDi/Agent segmented bar is now a compact **Mode** dropdown that opens on hover or click, closes on mouse-leave/outside click/Escape, supports disabled engine-offline modes and shows a short description per mode. Verified in the running app (hover + click).
- **Canvas slide tabs (image 2):** a gradient right-edge **CANVAS** tab slides out the Canvas when closed (mirroring the left-edge **MENU** tab), and a matching tab on the Canvas panel slides it closed. Canvas panel, header, tabs, search and active states use layered blue-violet-cyan gradients. Verified open/closed in the running app.
- **Homepage edits:** added a green-gradient **WhatsApp me** button in the top bar linking to `https://wa.me/27646999877`; removed the download tile summaries, the three Interface card descriptions, the three Agent card descriptions, the "Read → plan → act…" lead line and the interface caption line. `qa/site-ui-smoke.mjs` still passes 179/179 across 9 devices; `qa/site-smoke.mjs` passes 5 viewports.
- **Release refresh:** desktop app rebuilt with the UI polish and installed; Windows installer (SHA-256 `76c3a847…e299`) and portable (SHA-256 `45f5c90b…0df48` → `45f5c90b25f06835f122f62ab1b89652b7dff13c4cd3d9558746c03ee6103b48`) refreshed on the GitHub v1.0.0 release; Download page hashes match release digests.

## Ionity-Neuro-Technology INT, ai.ionity roadmap.ionity & auto-added tooling (2026-12-27)

- **Rebrand:** Neumathway -> **Ionity-Neuro-Technology INT** everywhere (Worker, CLI `fusion int`, agent card, docs, site). Canonical routes `/api/neuro-technology/health|plan`; legacy `/api/neumathway/*` and engine alias `Neumathway/1` kept. Full explainer: `docs/IONITY_NEURO_TECHNOLOGY.md` and live `/neuro-technology`.
- **ai.ionity folder system:** `.ionity.ai` remains append-only hash-chained folder memory; **top-level `roadmap.ionity`** (schema `ionity.roadmap/1`, brand `ai.ionity`, random `workspace_key`) is created automatically at each workspace root (never nested in `.Ionity Fusion/AEDi`) by `AppState::bootstrap()` / `fusion roadmap`. Open items are injected into AI prompts (`roadmap_prompt_block`). Rust commands: `roadmap_get`, `roadmap_add_item`, `roadmap_update_item`, `roadmap_push`, `roadmap_pull`.
- **Server-side roadmap + MCP:** new KV namespace `ionity-fusion-roadmap` (`c0bdf5cd467943068f378a289892574e`, binding `ROADMAP_KV`); Worker routes `/api/roadmap/push`, `/api/roadmap/recall?key=...`, `/api/roadmap/append`, `/api/roadmap/health`, and MCP `/api/roadmap/mcp` (alias `/api/neuro-technology/mcp`) exposing `int_plan`, `int_health`, `roadmap_recall`, `roadmap_push`, `roadmap_append`. Node test `qa/roadmap-test.mjs` covers KV + MCP against a mock KV.
- **Auto-added Ionity tooling:** `mcp::ensure_ionity_tooling` seeds 9 connectors once on first unlock (settings flag `ionity_tooling_seeded`): Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, ai.ionity Roadmap + INT (auto-connect true), plus Scope and TaxPilot (installed + enabled, auto-connect false because both endpoints return 401 without a signed-in Firebase ID token or `mpk_` key in the Authorization header).
- **CLI/server:** `fusion int`, `fusion roadmap [--add|--push|--recall]`, `POST /v1/int/plan`, `GET /v1/roadmap`, `POST /v1/roadmap/push|recall`.
- **Tests:** `node qa/neumathway-test.mjs` (engine identity INT/1 + legacy), `node qa/roadmap-test.mjs` (INT routes + roadmap HTTP/KV/MCP + token gate), `node qa/cli-test.mjs` (INT alias, roadmap API/CLI), `cargo test --lib` 62 passed / 0 failed / 2 ignored (adds roadmap module + MCP seed catalog test), `qa/aeo-test.mjs` 13 pages / 20 FAQs / 316 internal links passed.
- **Deployed live:** Cloudflare Worker version `e6a149fb-e2b7-4404-9598-2c43e0e682d6` (KV binding `ROADMAP_KV`), canonical INT routes, legacy aliases, roadmap HTTP + MCP and `/neuro-technology` all live. Verified live: INT health/plan, roadmap push/recall/append, MCP initialize/tools/list/tools/call (`int_plan`, `roadmap_recall`, `roadmap_append`). Desktop app rebuilt, installed and run: top-level `E:\.Ionity Fusion\roadmap.ionity` was created automatically (`workspace_key ws_758d88f477584d64b693002255bb`) and `.ionity.ai` recorded `Ionity tooling added by default` (9 connectors). Auto-connect came online for Ionity Index, SEOPilot, Scraper, ai.ionity Roadmap and Filesystem (5/10 online); PDFPilot/Sky/NFT were not online at test time (Sky/NFT origin returned 522), Scope/TaxPilot remain paused for Bearer tokens as designed.
- **Release refresh (2026-12-27):** Windows installer SHA-256 `d6b2bcf59f81012ba3edef4a1881f0eb76690f010d5ad75bf9fbed0ee5fd62f4` and portable `8892402c99858277a5e7f6bddbdf2b9a98f2e3f5e01d528c6c46bb05a875ab43` (22.9 MB) uploaded to v1.0.0; VSIX refreshed to `8b1599b4013097fb2b5a430712191b6bf0b8dbc9d072a835587d39127109bab3` (82 KB) with the updated CLI; CLI tarball refreshed to `82ef454d3afdae7a80c253618a81f3bd38bc8c1dd19805594147ce53c64730bd` (107 KB, 29 files, 272 KB unpacked).

