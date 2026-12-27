# Changelog — Ionity Fusion & Ionity platform

All notable changes to Ionity Fusion, the Ionity-Neuro-Technology INT layer, the site, Worker, CLI, SDKs and Ionity domains are documented here. Machine-readable versions live in [`versions.json`](versions.json); per-domain changelogs live in [`changelogs/`](changelogs/).

**Versioning policy:** Semantic Versioning (`MAJOR.MINOR.PATCH`) for apps, CLI, SDKs, extensions, Worker and MCP services; calendar releases (`YYYY.MM`) for corporate web properties. When a service has no independent release yet, its baseline is `1.0.0` and is marked as tracked in `versions.json`.

## v1.0.0 — 2026-12-27 maintenance stream (Ionity Fusion 1.0.0)

### Notifications, desktop & updates
- Top-right title-bar notification bell with live AI state colours: blue idle, green working, orange waiting for AI, red needs attention.
- Notification panel with AI wait/reply/error notices, system messages, update status, unread badge and Clear all.
- Native Windows toast notifications for long AI waits while in the background, replies/errors while unfocused, and permission needs.
- Auto-update service checks the private GitHub repo `AntwerpDesignsIonity/ionity-fusion-private` first (with optional token stored in the bell panel or env), then the public mirror; checks on launch and every 6 hours; downloads approved GitHub release assets into `<app-data>/updates/` and can launch the installer.
- Private mirror release `v1.0.0` published with the same installer/portable assets as the public release.

### Chat, sources & UI
- User message bubble is transparent gradient glass with pointer-follow glare and subtle 3D tilt.
- Every AI reply shows **AI turn metrics next to the message time**: how long the AI took (from your message to its reply), an estimated token count (prompt + reply, ~4 chars/token) and the number of tool processes executed. While a reply is streaming, live timer, token estimate and process counters update in the typing row.
- Every AI reply now shows a **Sources & context** block below it: local files open Canvas, online/web sources pre-fill the in-chat browser, and no-source replies are labelled.
- Backend prompt requires a References section, forbids invented URLs/paths, and turns web tool URLs into `[Wn]` citations.
- GFM tables render as scrollable sheet cards inside chat; in-chat browser, Canvas and Mindmap remain docked inside Chat.
- StartGate lock and setup card follow the mouse; saved profiles use a dropdown; hub tabs have glare, running light and mouse-follow tilt.
- Chat welcome wordmark fades in, fades out while typing and returns after 15 seconds idle; composer has a white light running around its border and pointer-follow glow; suggestions are transparent glass with a personalised "Ask AEDi about Ionity Fusion" prompt.
- **AETHER profile pictures:** Ionity's local random **AETHER** generator creates a unique gradient/orbit/particle avatar for every profile (deterministic from the profile name, shuffle for a new seed); users can upload a custom photo (resized square to 256 px on this PC). Avatar picker appears on profile creation, saved profiles show their pictures, and the title-bar profile button reopens the editor in-app.
- First-login Terms & Conditions gate per profile (`IF-AI-TERMS-2026.1`) covering AI limits, indemnity, liability, local/shared data, caches, relations, cookies, POPIA and GDPR/PDPR; full text in the legal pack as `ai-terms`.

### INT, ai.ionity & tooling
- Rebranded Neumathway to **Ionity-Neuro-Technology INT** with legacy `/api/neumathway/*` aliases retained.
- Canonical INT routes `/api/neuro-technology/health|plan`; roadmap MCP at `/api/roadmap/mcp` (alias `/api/neuro-technology/mcp`) with `int_plan`, `int_health`, `roadmap_recall`, `roadmap_push`, `roadmap_append`.
- Top-level `roadmap.ionity` (schema `ionity.roadmap/1`) plus Cloudflare KV server memory (`ROADMAP_KV`, prefix `roadmap:v1:`) and MCP recall/push.
- Auto-added Ionity tooling connectors on first unlock: Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot, Roadmap + INT; Scope and TaxPilot stay enabled but wait for a Bearer token.
- CLI `fusion int` / `fusion plan`, `fusion roadmap [--add|--push|--recall]`, `fusion versions`, `fusion changelog`; local server `/v1/int/plan` and `/v1/roadmap*`.

### Platform, versions, Terraform & QoL
- Added `versions.json` as the single version registry for Ionity domains/subdomains, components, schemas and changelogs.
- Added `CHANGELOG.md` and per-domain changelogs in `changelogs/`; site footer shows the platform version; changelog page lists every domain/subdomain version.
- Added Worker `/api/versions` and static `/versions.json` + `/.well-known/ionity-versions.json`.
- Added real Terraform configuration under `infra/terraform/` (Cloudflare provider, KV/D1/R2, Worker custom domain, opt-in DNS records, outputs, tfvars example, CI workflow).
- Added `qa/versions-test.mjs` and `npm run test:versions` to verify version consistency across package/Cargo/tauri/CLI/SDK/extension/registry/site/changelogs.
- Added `.editorconfig` and version/changelog CLI helpers for quality of life.

## v1.0.0 — 2026-12-20 initial release

- Local-first governed agentic workspace: Main AI / Agent handoff, streaming tool telemetry, Stop, Plan / Prep / Work modes, Ionity Horse, Effort Auto–Max.
- Append-only `.ionity.ai` folder memory, nested AI Nest RAG/ML/relations, encrypted AES-256-GCM vault with device key unlock.
- CodeMirror editor, inline AI/FIM with Accept/Reject, Git diff/checkpoints/rollback, live PTY terminal, browser subagent, Scope forensic workbench, isolated Dropzone.
- Hybrid RAG, 31+ MCP connector templates, skills, scheduled tasks, search and Command Palette.
- Windows x64 installer/portable, Linux x64 builds, PWA, Chrome extension, VS Code extension source, CLI, local HTTP/NDJSON/WS server, Python and TypeScript SDKs.
- Cloudflare Worker Static Assets at `ai.ionity.co.za`, deterministic Ionity-Neuro-Technology INT API, free-tier Terraform notes, AEO files (`llms.txt`, `agent.json`, `security.txt`, `humans.txt`, SBOM) and Policy 986 AED / Licence AED 900 governance.
