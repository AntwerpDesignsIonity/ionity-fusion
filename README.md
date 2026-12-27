# Ionity Fusion

**The software of 2027 — a native-AI desktop workspace for Windows and Linux with folders that remember.**

Ionity Fusion is a branded desktop application built on the MIT-licensed OpenCode engine
(`AntwerpDesignsIonity/opencode`) and Ionity Global brand assets
(`Ionity-Global/ionity-assets-ionity-global-jwva`). It gives AEDi a real workspace: every folder
carries an append-only, hash-chained `.ionity.ai` memory, a hybrid semantic index and an encrypted
memory vault; MCP connectors and skills extend what the agent can do.

## Versions, changelogs, notifications, auto-update, Terraform & QoL (2026-12-27)

- **Version registry:** [`versions.json`](versions.json) is the single source of truth for Ionity Fusion and every Ionity domain/subdomain (11 hosts), components/schemas and changelog paths. It is served at `https://ai.ionity.co.za/versions.json`, `/.well-known/ionity-versions.json` and `https://ai.ionity.co.za/api/versions`; every site page footer states `Platform v1.0.0 · build 2026-12-27`, and the changelog page lists all domains/subdomains. Human guide: [`docs/VERSIONS.md`](docs/VERSIONS.md); history: [`CHANGELOG.md`](CHANGELOG.md) and [`changelogs/`](changelogs/).
- **Notifications & updates:** top-right title-bar bell (blue idle, green working, orange waiting for AI, red attention) with history/update panel and native Windows toasts; auto-update checks the private repo `AntwerpDesignsIonity/ionity-fusion-private` first (optional token saved in the bell), falls back to the public mirror, and launches approved GitHub release installers.
- **Profile pictures — AETHER by Ionity:** every local profile gets a unique generated avatar (shuffleable AETHER gradient/orbit/particle seed) and users can upload their own local photo (256 px square, stored only on this PC); change it at profile creation or via the title-bar profile button.
- **Chat QoL:** transparent glass user bubble with pointer-follow glare; AI turn metrics next to each reply's time (elapsed time AI took, estimated tokens, tool process count) with live counters while streaming; every AI reply shows a `Sources & context` block (local files open Canvas, online sources pre-fill the in-chat browser, no-source replies labelled); web tools become `[Wn]` citations; GFM tables render as scrollable sheets; in-chat browser, Canvas and Mindmap stay docked in Chat.
- **Terraform:** real Cloudflare free-tier configuration in [`infra/terraform/`](infra/terraform/) (KV/D1/R2, Workers Custom Domain, opt-in DNS records, outputs, tfvars example, `.github/workflows/terraform.yml`). Worker code/assets remain Wrangler-deployed; Terraform never manages unknown DNS unless you add it.
- **CLI/maintenance QoL:** `fusion versions [--json]`, `fusion changelog [domain]`, `npm run test:versions`, `.editorconfig`, and `qa/versions-test.mjs` guarding version/changelog/site/Worker/Terraform consistency.
- **Tests:** `node qa/versions-test.mjs`, `node qa/aeo-test.mjs`, `node qa/roadmap-test.mjs`, `node qa/neumathway-test.mjs`, `node qa/cli-test.mjs`.

## Ionity-Neuro-Technology INT, ai.ionity roadmap.ionity & auto-added tooling (2026-12-27)

- **Rebrand:** Neumathway is now **Ionity-Neuro-Technology INT** (short name **INT**), Ionity's own deterministic neuro-symbolic layer for the AEDi Framework and any AI system. Canonical API: `GET https://ai.ionity.co.za/api/neuro-technology/health` and `POST https://ai.ionity.co.za/api/neuro-technology/plan`; legacy `/api/neumathway/*` routes and `Neumathway/1` engine id remain as aliases. CLI: `fusion int "<intent>"` (alias `fusion plan`). Explainer: https://ai.ionity.co.za/neuro-technology · `docs/IONITY_NEURO_TECHNOLOGY.md`.
- **ai.ionity folder system:** the folder memory system is branded **ai.ionity**. `.ionity.ai` remains the append-only hash-chained folder note; **`roadmap.ionity`** is a new visible **top-level** file at each workspace root (never nested in `.Ionity Fusion/AEDi`) with phases/status/notes/tags and a random `workspace_key`. `AppState::bootstrap()` creates it automatically once unlocked and AI prompts include open roadmap items.
- **Server-side roadmap memory + MCP:** Cloudflare KV binding `ROADMAP_KV` backs `POST /api/roadmap/push`, `GET /api/roadmap/recall?key=...`, `POST /api/roadmap/append` and the MCP streamable-HTTP server `https://ai.ionity.co.za/api/roadmap/mcp` (alias `/api/neuro-technology/mcp`). MCP tools: `int_plan`, `int_health`, `roadmap_recall`, `roadmap_push`, `roadmap_append` — usable by AEDi and any AI system. CLI: `fusion roadmap [--add|--push|--recall]`.
- **Ionity subdomain tooling auto-added:** on first unlock `mcp::ensure_ionity_tooling` seeds Ionity Index (`https://index.ionity.co.za/mcp`), SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, TaxPilot (`https://mcp.ionity.co.za/<tool>/mcp`), Scope (`https://scope.ionity.co.za/mcp`) and the ai.ionity Roadmap + INT MCP. Zero-auth endpoints auto-connect. Scope and TaxPilot are installed and enabled, but stay paused until a signed-in Firebase ID token or Ionity `mpk_` API key is placed in their Authorization header field (their endpoints return 401 anonymously). Seeding is one-time (`ionity_tooling_seeded`), so removed connectors are not re-added.
- **Tests:** `node qa/neumathway-test.mjs` (INT), `node qa/roadmap-test.mjs` (INT + roadmap HTTP/KV/MCP), `node qa/cli-test.mjs` (CLI int/roadmap, server, SDKs), `cargo test` (roadmap module + MCP seed catalog).

## Parity, AEO, governance & IDE update (2026-12-26)

- **Proof & downloads:** `site/download.html` lists every asset with SHA-256, size, date and code-signing status (Windows installer/portable, Linux AppImage/.deb/tarball/binary, browser extension, VS Code VSIX, SBOM, macOS "not yet published"). Release assets now include `ionity-fusion-1.0.0.vsix`, `SBOM.cdx.json` (CycloneDX 1.5, 624 npm/Cargo components) and its checksum.
- **CLI + local API + SDKs:** `cli/` provides `fusion run`, `fusion --mini`, `fusion plan`, `fusion serve` (HTTP + NDJSON streaming + WebSocket + local-only FIM) and `fusion verify` (CDP browser-agent verify loop). `sdk/python` and `sdk/typescript` are zero-dependency clients. Root `package.json` exposes the `fusion` bin; install the pinned release tarball `ionity-fusion-1.0.0.tgz` (107 KB) with `npm install -g <release-tarball-url>`.
- **VS Code extension:** `extensions/vscode/` (VSIX in `dist/ionity-fusion-1.0.0.vsix`) adds an Agent Panel, Explain Selection, Propose Patch with native diff + Apply/Reject gate, local FIM Tab autocomplete, LSP diagnostics status/command, CDP Verify Page and server health. JetBrains is planned next.
- **Desktop UI:** Mission Control is now an **Agent Manager canvas** (live parallel-agent cards); Artifact Reviewer exports Markdown/standalone HTML, lists evidence (edits/commands/tests/screenshots/recordings/files) and gates approval behind a reviewed checkbox; inline AI/FIM proposals show red/green diffs with Accept/Reject (Tab accepts). Local FIM runs against local model runtimes when assigned.
- **No-network mode:** opt-in backend-enforced toggle in Settings → Vault & privacy (blocks non-local model routes for chat/agents/sub-agents/missions and disables ML sharing, MCP auto-connect, geolocation and Autopilot). See `site/trust.html`.
- **AEO & governance:** `site/llms-full.txt`, `.well-known/security.txt` (RFC 9116, PGP fingerprint `71D154DB203EABE715579A2EAE8092DC78326CBA`, key + detached signature), `.well-known/agent.json` / `agent-card.json`, `server.json` (MCP registry manifest, validated with `mcp-publisher`), `humans.txt`, `sitemap.xml`, `pricing.html`, `faq.html`, `compare.html`, `agent-manager.html`, `local-memory.html`, `vault.html`, `mcp.html`, `trust.html`, `changelog.html`, `cli.html`, deeper homepage `sameAs` JSON-LD.
- **Governance PDFs:** `site/assets/Fusion-Governance-Statement-v1.0.pdf` and `site/assets/Fusion-Vault-Crypto-Spec-v1.0.pdf` (source `docs/VAULT_CRYPTO_SPEC.md`, exact Argon2id params, AES-256-GCM nonce discipline and `.ionity.ai` chain rule).
- **Signing/SBOM:** `scripts/generate-sbom.mjs` builds the SBOM; keyless Sigstore `cosign` signing is wired into `.github/workflows/release.yml` for the next tag. Existing v1.0.0 assets are unsigned (stated on the Download page) and ship with SHA-256 + SBOM only.
- **Build the site pages:** `python scripts/build_site_pages.py`; verify with `node qa/aeo-test.mjs`, `node qa/cli-test.mjs`, `node qa/vscode-extension-test.mjs`, `node qa/site-smoke.mjs`.
- **Registry note:** `server.json` is published at `https://ai.ionity.co.za/server.json` and validated by `mcp-publisher validate`; listing in the public MCP registry still requires the owner's registry login (not yet performed).

> **Live site:** <https://ai.ionity.co.za> (Cloudflare Worker Static Assets, custom domain on `ionity.co.za`; landing page, downloads, quick-actions preview and references PDF) · deploy with `pwsh scripts\deploy-site.ps1`.
>
> **Status:** Windows x64 release 1.0.0 · Legal pack `IF-LEGAL-2026.1` · Policy 986 AED · Licence AED 900
>
> **Public source:** <https://github.com/AntwerpDesignsIonity/ionity-fusion> · OpenCode engine fork: <https://github.com/AntwerpDesignsIonity/opencode> · Brand/assets: <https://github.com/Ionity-Global/ionity-assets-ionity-global-jwva> · Brand & legal reference: <https://index.ionity.co.za>
>
> The prebuilt `opencode.exe` engine and Windows binaries are not committed to git (GitHub file-size limits);
> build the engine with `scripts/build-opencode.ps1` and install the app with `npm run build:app`, or download
> them from the repository's Releases page.
>
> **Start with:** [POC.md](POC.md) (what is proven and how to demo it) · [NEXT_STEPS.md](NEXT_STEPS.md)
> (P0/P1/P2 production roadmap) · [docs/QA.md](docs/QA.md) · [docs/AGENTIC.md](docs/AGENTIC.md) ·
> [docs/CONNECTORS.md](docs/CONNECTORS.md) · [docs/INTEGRATION_LOGOS.md](docs/INTEGRATION_LOGOS.md) ·
> [docs/RELEASE_NOTES_v1.0.0.md](docs/RELEASE_NOTES_v1.0.0.md).

---

> **CP-ionity update — CLI Providers, SANDBOX, permissions & site refresh**
>
> - **Connections → CLI Providers (`LicenseRef-CP-ionity`):** HTTPS-only authentication for Google Cloud (`gcloud`), Microsoft Azure (`az`), Cloudflare (`wrangler`), GoDaddy (HTTPS API key:secret), GitHub (`gh`), AWS, GitLab, DigitalOcean, Vercel, Netlify, Firebase, Supabase, Docker and npm. Vendor CLIs handle browser/device OAuth where available; token-only providers are validated against allowlisted HTTPS endpoints before being stored encrypted in the vault. Every line shows a **green / orange / red** dot + label (green connected, orange sign-in needed / login in progress, red CLI missing / not connected). Credentials reach Agent runs only as env vars.
> - **SANDBOX — own sidebar item:** create managed working folders with **Copy all environments** (default ON, optional per group: OS env vars, CLI Providers, database DSNs, AI keys — encrypted in the vault, values never shown raw), a **folder-structure builder** with presets and live preview, and three scopes: **Sandbox only** (green), **Sandbox + extra folders** (orange), **Whole machine** (red — full host filesystem access with explicit confirmation checkbox on save plus a second permission modal on every activation, logged and revocable). Agent/CLI runs use the sandbox root, scope and copied env snapshot; Chat shows a `SANDBOX · <name>` badge.
> - **Permission prompts:** whole-machine activation requires an explicit in-app permission modal; copying/refreshing secret environment groups asks for confirmation; existing Chat out-of-scope path prompt and Strict/Balanced/Speedy modes still apply.
> - **CP-ionity licence + META stamp:** `LICENSE-CP-IONITY.md` (SPDX `LicenseRef-CP-ionity`, Policy 986 AED / License AED 900, MIT core preserved), `CP-IONITY.meta.json` provenance manifest with SHA-256 digests (`scripts/cp-ionity-stamp.mjs`), docs in `docs/CLI_PROVIDERS.md` and `docs/SANDBOX.md`; private repo tag `cp-ionity-v1`.
> - **Site refresh:** `https://ai.ionity.co.za` redesigned to a clean professional light look inspired by taxpilot.co.za (Ionity wordmark, AI Workspace Simplified hero, feature/persona/security grids, quick-actions band, downloads and SOLID UNSEEN references).
>
> **Autopilot & automation update — seamless by default**
>
> - **Autopilot (ON by default):** on unlock Fusion imports detected environment API keys into your encrypted vault and, if no Main AI is assigned, automatically picks the best available source on this PC (OpenCode account > environment key > local runtime like Ollama) and assigns a sensible chat model. No more clicking Quick Scan or choosing models manually. Toggle in Settings → Workspace & safety.
> - **One-click automation starters:** AEDi → Automation recipes now has **Auto-enable recommended** (schedules Morning workspace briefing + Weekly workspace health check at once); quick actions, per-reply handoff, orchestration, automatic ML folder refresh, MCP auto-connect and Quick Scan remain automatic.
> - **Seamless onboarding:** single legal checkbox, vault created directly in OS device-key mode; passphrase login stays in Settings.
>
## What changed in the agentic update

> **AI ML folder — user profile, engagement & working ways**
>
> - The AI-owned `ml/` folder now also publishes **`profile.json` + `USER_PROFILE.md`** (identity, tone, language, currency, focus areas, do/don't rules learned from memories, preferred sources, projects), **`engagement.json` + `ENGAGEMENT.md`** (local engagement score/level, streak, active days, chats/turns, tool calls, feedback, automations, top topics and next best actions) and **`ways.json` + `WAYS.md`** (working ways, playbook and agent directives such as permission mode, orchestration and currency).
> - These are also mirrored into the encrypted Memory vault as auto-maintained memories **AI User Profile**, **AI Working Ways** and **AI Engagement Snapshot**, vectorised with the rest of memory, and injected into every Main AI / AEDi / Agent prompt so answers and agent runs follow your ways.
> - AEDi → Learning has a **User profile, engagement & ways** panel with Refresh insights; everything stays local (no telemetry).
> - **What else the ML files are good for:** personalisation and consistent agent behaviour; memory/RAG recall; cross-PC migration via the encrypted vault export/import; a local usage/engagement dashboard; automation suggestions; a stripped, secret-free dataset for local evaluation or fine-tuning experiments; audit/transparency of what the AI learned; onboarding new projects with the same working style; and comparing answer quality against learned preferences.
>
> **GUI & orchestration update**
>
> - **Clean code-editor style file tree on the side:** Canvas → Files and the navigation drawer now render a proper collapsible folder tree (expand/collapse chevrons, folder and file icons, indentation, selected-file highlight, search with auto-expanded matches). Generated ML internals and raw `.ionity.ai` notes stay out of the tree — project files only, with a single “AI ML folder (ml/)” quick link in Canvas. Tree expansion is remembered per workspace.
> - **Main AI ↔ Agent handoff sync (orchestration ON by default):** Main AI and the Agent share the same conversation, workspace, memory, ML folder and tools. Every handoff prompt labels each prior message as Main AI / AEDi / Agent and injects a HANDOFF SYNC block with the last responder and files it touched, so neither side repeats completed work. Chat has an **Orchestration ON/OFF** pill in the header, a delegated toast/badge, and **Hand off to Agent / Hand off to Main AI** under every assistant reply. The default is active; toggle it in Chat or AEDi → Automation.
> - **More automation:** AEDi → Automation adds an **Orchestration** card plus six one-click **Automation recipes** that create scheduled tasks on the OpenCode engine — Morning workspace briefing (daily 08:00), End-of-day work log (daily 17:00), Weekly workspace health check (Mon 08:00), Secrets & dependency sweep (Fri 14:00), Encrypted backup reminder (Fri 15:30) and AI memory & learning review (Sun 18:00). Scheduled recipes are marked, listed in Chat → Tasks and can be run now, edited or deleted there.

> **Latest build — delegation, local/small AI, optional login, environment & SOLID UNSEEN references**
>
> - **Main AI delegates workloads to the Agent (secondary AI):** in Answer mode, hands-on requests (create, build, fix, edit, run, test, connect, index…) are detected by the backend heuristic and executed by the Agent using the AEDi/secondary role model, then reported back with a “Main AI → Agent · delegated” badge. Pure questions stay read-only with Main AI. Toggle: Settings → Agent → “Let Main AI delegate workloads”. The bundled OpenCode server is kept warm for faster repeated turns.
> - **Local AI & smaller models:** Connections → AI Providers now has a **Local AI & smaller models** panel that scans Ollama, LM Studio, llama.cpp (`llama-server`), vLLM and Jan, lists their models, and lets you assign any of them to Main AI, AEDi or the Agent with one click — no cloud key. Ollama users can pull small models directly from Fusion (`llama3.2:1b`, `qwen2.5:1.5b`, `gemma3:1b`, `phi4-mini`, `smollm2:360m` or any tag), fully offline after download. The Add AI provider dialog also includes llama.cpp, vLLM, Jan and generic local OpenAI-compatible presets.
> - **Passphrase login OFF by default:** new vaults are encrypted with a random 256-bit key wrapped by the OS device key (Windows DPAPI; Linux 0600 key file fallback), so Fusion opens instantly on this trusted PC. First-run creates the vault directly with the OS device key (no passphrase fields — less clutter); a launch passphrase can be switched on/off in Settings → Vault & privacy (re-encrypts the vault and clears/stores the device key). Manual Lock still works and shows “Unlock with this PC’s device key” plus a passphrase fallback. Vault encryption stays AES-256-GCM.
> - **Folders optional:** Chat, Canvas, Browser and Agent work without a workspace. Agent/AEDi run in Fusion’s download/chat folder with CLI, env keys and database profiles available; Canvas shows downloads, pasted images, captures and chat artifacts; the sidebar workspace card is compact and optional with a searchable folder tree.
> - **Chat paste, images & external-directory permission prompt:** paste text at the cursor or paste/drop clipboard images (saved to `<download>/pasted/` and attached via `--file`); when the engine still denies an external folder, Chat shows a permission prompt to grant read access and retry the turn.
> - **Environment tab (Connections → Environment · CLI, keys & DBs):** scans CLIs on PATH (git, gh, node, python, docker, cloud CLIs, database CLIs…), masked environment API keys (one-click import to the encrypted vault), local AI runtimes, env files and database variables. Save/edit/test/toggle/delete encrypted database profiles (PostgreSQL, MySQL, MSSQL, MongoDB, Redis, SQLite). DSNs are never shown raw or logged; Agent runs receive them only as `IONITY_DB_<NAME>_URL` / `IONITY_DATABASE_URL` environment variables.
> - **ML folder published automatically every 30s:** `<workspace>/ml/` (or app-data `ml/` with no folder) is refreshed and indexed on unlock and every 30 seconds, writing `vectors.jsonl`, `vectors.json`, `memories.json`, segmented memory `frames/*.json + *.md`, `dataset.jsonl`, `model.json`, `preferences.json`, `README.md` and `INDEX.json`. Unchanged content is skipped; Agent/Answer prompts remind the AI it may read and write this folder. AEDi → Learning has a **Publish ML folder now** button and status.
> - **Memory import files:** Memory → **Import files** parses Markdown, text, JSON, JSONL and CSV into the encrypted memory vault (alongside encrypted `.ionityvault` import).
> - **Browser tiles — Connect for AI:** every platform tile in the In-app Browser has **Connect for AI**, which adds and starts that platform’s official MCP connector (OAuth opens automatically), prompts once for Google Workspace OAuth client ID/secret when needed, and opens the platform in Fusion’s browser to sign in.
> - **Custom Ionity icons & edge MENU glare:** custom geometric Ionity icons replace generic icons in the primary shell (sidebar navigation, title bar, edge tab, lock); the left-edge MENU tab now has a bright brand gradient, glow pulse and moving crystal glare.
> - **SOLID UNSEEN references PDF:** `dist/Ionity-Global-Johan-van-Antwerp-References.pdf` is generated live from the Ionity Index API (`scripts/build-references.mjs`): all public sites, social profiles, public repositories (private counts only, no private names), gallery samples, official logos, licences, markets, security systems and a Microsoft ecosystem section with public links plus pending login-gated items.

- **Connections → AI Providers & Accounts:** spring-loaded Quick Scan of this PC (OpenCode connected accounts, environment keys, Ollama, LM Studio), automatic first connection as Main AI, native **Anthropic Claude**, **Google Gemini**, OpenAI-compatible, Ollama and OpenCode-account gateway adapters, per-provider model lists, role assignment (Main AI / AEDi), Test buttons, encrypted key storage.
- **Full-bleed Chat on the OpenCode engine:** the whole Chat now runs through the bundled OpenCode engine in every mode — **Answer** (Main AI with read-only workspace tools), **AEDi** (agent runtime with tools) and **Agent** (full workspace tools, MCP connectors and CLI). OpenCode-connected accounts run natively; other provider connections are bridged into the engine as provider definitions, so every mode can open documents, show exact local paths and use the local CLI. Navigation is an edge-sliding drawer, conversations live in a compact popover, and unnecessary header badges/logos were removed.
- **Chat Projects & scheduled Tasks:** create Projects with a name, description and custom instructions that are injected into every conversation and scheduled task inside them; filter conversations by project or move chats between projects. The **Tasks** panel adds reminders and scheduled AEDi prompts (once / daily / weekly) with project assignment, "Run now", due/overdue labels and links to the resulting chat. While Fusion is unlocked, the app scheduler claims due tasks atomically, runs prompts on the OpenCode engine (read-only Answer agent), saves the result as a new chat in the project and logs it to `.ionity.ai`.
- **In-app Browser with persistent cookies:** a Fusion-owned browser (WebView2 on Windows, WebKitGTK on Linux) launched from the title bar, Chat header or navigation drawer. Quick-launch tiles for **Canva, Figma, Gmail, Google Drive, Google Calendar, Google Docs, GitHub, Slack, Notion, Linear, Stripe and Supabase** plus any URL open in their own window using Fusion's persistent cookie/session profile, separate from your daily browser. MCP connectors remain the way AEDi/Agent get tools for those platforms.
- **Chrome / Edge Capture extension + offline OCR + native bridge:** `chrome-extension/` is a Manifest V3 side-panel extension (Chrome, Edge, Brave) that captures the page title/URL/text/selection and visible-tab screenshot, offers **on-demand local OCR** via bundled Tesseract.js (`eng` + `afr`, no remote code, no network calls), and sends captures through Chrome Native Messaging to `IonityFusion.exe --native-bridge`. The bridge writes Markdown + screenshot into `<active workspace>/inbox/`, appends a `capture` entry to the root `.ionity.ai`, and returns immediately (no open port). The Windows installer registers the native host for Chrome/Edge/Chromium/Brave; `scripts/install-native-host.ps1` / `.sh` handle portable and Linux setups. Release asset: `IonityFusion-chrome-extension.zip`.
- **Chat attachments (`--file`):** paperclip button in Chat attaches up to 8 local files (validated against workspace, grants and downloads); paths are passed to the OpenCode engine with its native `--file` flag and stored with the user message as clickable Canvas chips.
- **Official integration logos:** bundled brand marks (Simple Icons, local SVGs in `public/integrations/`) now appear on the connector catalog, installed connector cards and the In-app Browser tiles; see `docs/INTEGRATION_LOGOS.md`.
- **Faster Chat runs:** read-only Answer turns no longer start MCP connector processes, and only connectors that are enabled **and online** are attached to AEDi/Agent engine runs (previously every enabled connector was spawned on every turn). The composer shows elapsed time while a turn runs; AEDi run cards are now compact with a **View report** link that opens the full report in a modal instead of dumping long details inline.
- **Chat Canvas:** a docked panel with **Files**, **Images**, **Relations** and **CLI** tabs. File/note citations and tool chips open local previews (text, code, HTML `.ionity.ai`, images, PDF/binary hand-off) with full local paths, copy/reveal/open actions; the relations graph connects the workspace, folders, folder notes, files, memories and files used in the current chat; the CLI tab runs local workspace commands and can open a system terminal. Every CLI run is logged to `.ionity.ai`.
- **AEDi agent layer:** separate AEDi role model (or inherit Main AI), built-in sub-agents (Code Reviewer, Debugger, QA Tester, Security Reviewer, Librarian), real pipeline runs (`Run review`, `Debug pass`, `Enrich folder`) that append `aedi` entries to `.ionity.ai`, opt-in automation after indexing with an hourly run budget, run history, Skills moved under AEDi.
- **Ionity Index built in:** syncs `index.ionity.co.za` public corpus into the encrypted vault, cites it as `[I]` with the required Policy 986 AED attribution, live `/api/rag` search, and legal snapshot `IONITY-INDEX-SOURCES.md` in the in-app legal reader.
- **2027-ready integrity:** Vault & privacy now shows SHA-256 of the vault file, vector index digest (dimension, chunk + memory vectors), Ionity Index snapshot digest, and verification of every `.ionity.ai` hash chain in the active workspace.
- **Less clutter:** 6-item sidebar (Home, Chat, Workspace, AEDi, Connections, Settings), tabbed hubs, gear shortcut in the title bar, compact spacing, setup-guide popups instead of long static explanations, branded opening page with official Ionity ecosystem relations.
- **MCP health test:** an online connector's **Test** button performs a real read-only `tools/call` (for example Memory graph `read_graph`) after `initialize` + `tools/list`, reporting protocol, latency and result.
- **Download folder:** Settings → Download folder controls connector package caches, exports and run artifacts (reconnects connectors on change).
- **Official remote MCP connectors with browser OAuth:** GitHub remote (`https://api.githubcopilot.com/mcp/`), **Canva**, **Slack**, **Figma**, **Atlassian Jira & Confluence**, Notion, Linear, Sentry, Stripe, Supabase, any custom remote URL, Local folder/Drive (full permission) and Google Drive helper — connected through `mcp-remote` (opens the browser), with optional header tokens, `Test` doing a real `tools/call`, and sessions cached in the download folder.
- **Google Workspace official remote connectors:** **Gmail, Google Drive, Google Calendar, Google Docs, Google Sheets, Google Tasks, Google Chat, Google Slides and Google Contacts (People API)** via Google's official `*mcp.googleapis.com/mcp/v1` servers. These use a static Google OAuth Web client (DCR is not supported by Google); each connector has a fixed loopback callback port (45101–45109) so you register the redirect URIs once. See [docs/CONNECTORS.md](docs/CONNECTORS.md).
- **Multiple keys per provider:** add the same provider twice (for example separate Main AI and AEDi/agent keys) and assign each independently.
- **Google Sign-In + Firebase free-tier cloud backup:** OAuth 2.0 Authorization Code + PKCE in the system browser, Firebase Identity Toolkit sign-in (Spark plan, no VM), and Firestore backup of the locally encrypted `.ionityvault` (zero-knowledge ciphertext only). Restore downloads the encrypted backup to your download folder.
- **ML / online learning pipeline:** Helpful / Not helpful feedback in Chat updates RAG weights and boosts in real time, writes stripped secret-free examples to `<app data>/ml/{dataset.jsonl,model.json,preferences.json}`, and maintains a separate “AEDi learning profile” memory. AEDi → Learning shows all artifacts.
- **Agent permissions, grants & cache access:** Strict / Balanced (default, asks before critical tool-using runs) / Speedy modes; grant any drive or folder Read or Read+write permission; optional read-only access to downloads/cache for agents, all logged in `.ionity.ai`.

### How Fusion uses OpenCode (and what is intentionally not copied)

The full OpenCode engine is bundled and started by Fusion; the repo also keeps the branded fork
(`AntwerpDesignsIonity/opencode`) and reproducible engine build scripts. Fusion exposes these
OpenCode functions through its own UI:

- Connected accounts and model catalogue (`auth list`, `models`) → Connections → Quick Scan.
- `run --standalone --format json` with models, agents (`--agent fusion-answer`), auto-approval
  (`--auto`), file attachments (`--file`), skills, MCP servers, workspace working directory and JSONL
  tool events → Chat (Answer / AEDi / Agent), tool chips and Canvas.
- MCP servers, skills, permissions and local CLI via the engine config and process environment.

Not copied into the branded UI (available upstream in OpenCode, deliberately not surfaced as separate
screens): OpenCode's own interactive TUI/`mini`, ACP server, remote machine/pairing, share service,
plugin manager UI, and its update/uninstall commands. Fusion ships its own UI, encrypted vault,
memory and release channel around the engine; if you want any of those upstream commands exposed as
buttons in Fusion, they can be added without changing the bundle (the full `opencode.exe` CLI is in
`resources/opencode/`).

---

## Deliverables

| Artefact | Where |
| --- | --- |
| Windows application (portable EXE) | `dist/IonityFusion.exe` |
| Branded Windows installer (NSIS) | `dist/Ionity Fusion_1.0.0_x64-setup.exe` |
| Application source | `ionity-fusion/` |
| OpenCode fork + branding overlay | `opencode/` (see `opencode/BRANDING.md`) |
| Ionity brand, policy and legal source assets | `ionity-assets/` |
| Legal pack shipped and shown in the app | `ionity-fusion/src-tauri/resources/legal/` |
| SOLID UNSEEN references PDF | `dist/Ionity-Global-Johan-van-Antwerp-References.pdf` |
| Chrome/Edge capture extension | `dist/IonityFusion-chrome-extension.zip` |

The installer is branded end to end (icon, header, sidebar, wizard copy, finish page, legal page
with acceptance checkbox, Open-with registration for `.ai`/`.ionity.ai` documents, folder context
menu "Open in Ionity Fusion", uninstaller cleanup). The registered verbs actually work: launching
`ionity-fusion.exe "<folder>"` or `ionity-fusion.exe "<file>.ionity.ai|.ai"` queues that folder or
document, and Fusion opens it right after the vault is unlocked (folders are opened and indexed;
HTML `.ai` documents open in the rendered/source viewer). It is **not code-signed** — a production
release needs an Authenticode certificate; Windows SmartScreen will warn until then.

---

## What is inside

### 1. Folder memory — `.ionity.ai`

Open a folder and Fusion creates `.ionity.ai`; when indexing with per-folder notes enabled, every
indexed subfolder gets its own `.ionity.ai` too.

- It is an **ordinary HTML5 document** saved as `.ionity.ai`. Double-click it in a browser, open it
  as text, or open it in Fusion's viewer (rendered HTML or source).
- It contains a readable **"What is alive in this folder"** overview, a newest-first log, and a
  machine-readable `<script type="application/json" id="ionity-ai-state">` block used by Fusion.
- **Append-only:** entries are never removed or rewritten. Each entry is linked to the previous
  entry's SHA-256 hash (`prev_hash` → `hash`) so edits are detectable. Fusion refuses to append to a
  note whose chain is broken.
- **What gets logged:** genesis/adoption, workspace opened, index scans, files added/modified/removed
  per folder, manual notes, memory saves/removals, chat questions/answers, OpenCode agent runs,
  connector add/connect/remove, skill add/import/remove, vault imports/exports, geolocation refresh.
- **Metadata on every entry:** timestamp (local offset), kind, title, summary, details, files, tags,
  workspace/folder paths, plus actor = client ID, device ID, PC hostname, Windows user, locale,
  timezone and — only with explicit consent — coarse IP geolocation (city, region, country,
  latitude/longitude, source).
- **Foreign files are never destroyed.** If a `.ionity.ai` file already exists in another format,
  Fusion backs it up intact as `.ionity.ai.bak-<timestamp>`, records an `adopted` entry with an
  excerpt, then starts a verifiable chain.

### 2. Hybrid RAG and semantic indexing

- Scans up to 6,000 text files per workspace (768 KB per file), skipping build/dependency folders
  (`node_modules`, `.git`, `target`, `dist`, `build`, `.venv`, …), chunking with a two-line overlap.
- Incremental: unchanged files keep their vectors; only changed files are re-chunked/re-embedded;
  deleted files are removed from the index and logged as removals.
- **Embedding engines**
  - **Local vectors (default, offline):** deterministic 384-dimensional concept-hash embeddings over
    tokens, token bigrams and character trigrams. No model download, no network, strong for code and
    keyword-heavy recall. It is *not* a neural language model — the UI says so.
  - **Ollama embeddings:** real embedding vectors from a local Ollama server (default
    `nomic-embed-text` via `/api/embeddings`). If Ollama is unreachable at scan time, Fusion falls
    back to local vectors and records a warning in the scan report and `.ionity.ai` entry.
- **Retrieval:** blended score = 0.62 × vector cosine + 0.38 × keyword coverage + small path/title
  and memory-priority boosts. Documents and memories are ranked together; memories carry a small
  +0.06 prior.
- Every chat turn and agent run receives the top 6 chunks, top 4 memories and the latest entries of
  the active folder's `.ionity.ai` with citable labels `[1]`, `[M1]`, `[N]`.

### 3. Encrypted vault, memory and portability

- One local vault (`fusion.vault` in the app data folder) holds memories, chunks and vectors, files
  metadata, conversations, activity, connector settings/tokens and the chat-model API key.
- **AES-256-GCM** authenticated encryption; **Argon2id** (19 MiB, t=2, p=1, 32-byte key); fresh salt
  on creation, fresh 96-bit nonce on every save; key zeroized when the vault is locked or closed.
- **Memory vault UI:** add/edit/delete memories with tags, links to other memories and related file
  paths; a retrieval test panel shows the exact hits and blended scores; a relations view shows
  explicit links, file relations and shared-tag relations.
- **Encrypted export/import (`.ionityvault`):** export creates a fresh passphrase-encrypted bundle
  containing memories, indexed chunks/vectors, conversations, activity and custom skills. Import
  decrypts it and loads the exported index so the AI immediately "knows" those workspaces on the new
  PC. API keys and connector secrets are **never** exported. Built-in skills travel with the app.
- **Device & client memory:** each installation stores a client ID, device ID, hostname, Windows
  user, OS, locale, timezone, first/last seen and optional coarse location; all activities are kept
  in the vault's activity log (last 400) and surfaced in Home / Vault & privacy.

### 4. Automated MCP connectors

- Catalog: Filesystem (scoped to the active workspace), Memory graph, Sequential thinking, GitHub,
  Brave Search, Slack and the official Everything demo server, plus custom local stdio servers.
- Adding a connector is one click (plus a token field when needed). Fusion provisions it with
  `npx -y`, spawns it hidden, performs a real MCP JSON-RPC handshake (`initialize` →
  `notifications/initialized` → `tools/list`) and stores the discovered tools on the connector card.
- Enabled connectors and the Fusion skills directory are injected into every OpenCode agent run via
  `OPENCODE_CONFIG_CONTENT` in OpenCode v2 shape (`mcp.servers.<name>` with `type: "local"`,
  `command`, `environment`) and can be written to `opencode/fusion-config.json` on demand.
- Secrets live in the encrypted vault; connectors can auto-connect once per unlock.

### 5. Skills

- Open `SKILL.md` convention (YAML frontmatter + Markdown body), compatible with Claude- and
  OpenCode-style skills.
- Five built-in skills: `folder-notes`, `rag-memory`, `security-review`, `mcp-connectors`,
  `ionity-brand`.
- Create skills in-app, import any folder containing `SKILL.md`, enable/disable, view; custom skills
  can be deleted and are included in encrypted exports. Enabled skills are injected into AEDi's
  system prompt (budgeted) and discovered by OpenCode through the `skills` config path.

### 6. Chat and the OpenCode agent

- **Answer mode:** grounded completion using your configured model — any OpenAI-compatible
  `/chat/completions` endpoint (OpenAI, OpenRouter, LM Studio, vLLM, …) or a local Ollama server
  (`/api/chat`). Streaming is not used; replies are saved to the encrypted vault with citations.
- **Agent mode:** launches the bundled OpenCode engine (`opencode.exe`, built from the pulled
  `AntwerpDesignsIonity/opencode` source) with `opencode run --standalone --format default` in the
  active workspace. Fusion injects RAG context, the folder note and its generated config (skills +
  MCP connectors). The agent's final reply and sources are saved to chat and appended to
  `.ionity.ai` as an `agent` entry.
- `--auto` (tool auto-approval) is **off by default** and only enabled by an explicit Settings
  switch with a warning.
- The engine default is `dev` build `v0.0.0-dev-202612201112`; set an Agent model override
  (e.g. `openai/gpt-4o-mini`) or configure OpenCode's own global config as you normally would.

### 7. GUI

A custom, frameless, light-first desktop UI (dark mode and "follow Windows" included) built with
React, Vite and hand-written CSS: title bar, workspace sidebar, dashboard with RAG hero search,
file browser + preview, folder memory viewer, chat with citations, memory/RAG lab, connector
manager, skills library, vault & privacy centre, settings and a legal reader. Palette and voice
follow Ionity's navy/blue identity and the calm, professional feel of taxpilot.co.za.

---

## Quick start (installed app)

1. Run `Ionity Fusion_1.0.0_x64-setup.exe`. Accept the legal pack (EULA + www.ionity.co.za terms and
   privacy notice + Policy 986 AED + Licence AED 900). The installer is per-user (no admin prompt).
2. On first launch create a vault passphrase (min 8 characters). It cannot be recovered.
3. Open Settings → **AI & models** and add an API key + model (or select Ollama), then **Save & test
   connection**.
4. On Home press **Open folder**. Fusion creates `.ionity.ai`, indexes the folder and opens the
   Workspace page.
5. Ask AEDi from Home, Chat or the workspace; save memories in **Memory & RAG**; add tools in
   **Connectors**; manage instructions in **Skills**.

## Build from source

**One command (recommended):**

```powershell
pwsh scripts/bootstrap.ps1          # downloads Bun 1.4.4, builds the OpenCode engine, npm ci, tests, NSIS build, packages ..\dist
```

Prerequisites on Windows x64: Node.js 24+, npm 11+, Rust stable (MSVC toolchain + Visual Studio
2022 C++ build tools), WebView2 runtime (included in Windows 11), network access for crates/npm and
the NSIS toolchain that Tauri downloads automatically. Manual steps:

```powershell
# 1. Frontend + Tauri app + NSIS installer
cd ionity-fusion
npm install
npm run build:app          # -> src-tauri/target/release/ionity-fusion.exe + NSIS setup

# 2. Tests and checks
npm run test:rust          # 12 backend tests (crypto, notes, RAG, indexer, MCP/config mapping) + 1 ignored live handshake test
npm run build              # TypeScript + Vite production build

# 3. Rebuild the OpenCode engine (already done in this workspace)
#    OpenCode 2.6.6's build script requires Bun ^1.4.4.
$bun = "E:\.DeepSeek\.Ionity Fusion\tools\bun-1.4.4\bun-windows-x64\bun.exe"
cd ..\opencode
& $bun install --frozen-lockfile
cd packages\cli
& $bun run script/build.ts --single --skip-web-ui --skip-install --outdir=dist-fusion
copy dist-fusion\cli-windows-x64\bin\opencode.exe ..\..\..\ionity-fusion\src-tauri\resources\opencode\opencode.exe
```

The generated installer lands in `ionity-fusion/src-tauri/target/release/bundle/nsis/` and is copied
to `dist/` for delivery. See `docs/BUILD.md` for details and release checks.

## Linux build (deb + AppImage)

The same source builds on Linux x64 (Ubuntu 22.04/24.04 or similar) with GTK/WebKitGTK 4.1.

```bash
# One command: engine + npm + tests + deb/AppImage + SHA256SUMS-linux.txt in ../dist-linux
bash scripts/bootstrap.sh
# Or manually:
bash scripts/build-opencode.sh        # builds src-tauri/resources/opencode/opencode with Bun 1.4.4
npm ci && npm run build
npx tauri build --bundles deb,appimage
```

- The app resolves the bundled engine as `opencode` on Linux (and `opencode.exe` on Windows), sets the
  executable bit automatically, and accepts any platform path in Settings → OpenCode engine.
- `scripts/build-opencode.sh` builds the Linux engine with the public OpenCode fork; the prebuilt
  binary is not committed.
- Install with `sudo apt install ./dist-linux/IonityFusion_1.0.0_amd64.deb` or run the `.AppImage`
  (`chmod +x`). The `.deb` declares WebKitGTK 4.1 and related dependencies; AppImage bundles the app.
- GitHub Actions **Release (Linux deb + AppImage)** (`.github/workflows/release-linux.yml`) builds and
  attaches Linux assets to the same release; run it manually with the tag `v1.0.0`.
- Linux notes: installer branding is Windows NSIS-specific; on Linux the app uses the native window
  frame (custom title-bar drag regions still work in most desktops), and file associations/“Open with”
  rely on the desktop environment. Credential storage remains the encrypted Fusion vault.
- Linux deliverables (built locally in an Ubuntu 22.04 Docker container and attached to the release):
  `dist-linux/IonityFusion-linux-x64.tar.gz` (portable binary + `resources/`), `*.deb`,
  `*.AppImage`, `SHA256SUMS-linux.txt`; the unpacked `IonityFusion-linux-x64` and `resources/` are
  also kept in `dist-linux/`.
- Chrome/Edge capture extension with on-demand offline OCR and a native-messaging bridge is planned as
  the next companion (see `NEXT_STEPS.md` P1 item 9).

## Repository layout

```
.
├── opencode/                  pulled AntwerpDesignsIonity/opencode (engine source + fork overlay)
├── ionity-assets/             pulled Ionity-Global asset repository (brand, Policy 986 AED, EULA)
├── tools/bun-1.4.4/           Bun 1.4.4 used to build the OpenCode engine
├── dist/                      IonityFusion.exe + branded NSIS installer + checksums
└── ionity-fusion/
    ├── src/                   React + TypeScript UI
    ├── src-tauri/
    │   ├── src/               Rust backend (vault, notes, RAG, indexer, MCP, skills, OpenCode)
    │   ├── resources/         legal pack, built-in skills, brand art, bundled opencode.exe
    │   ├── installer/         NSIS hooks and bitmap art
    │   └── tauri.conf.json
    ├── docs/                  architecture, security, legal, build and QA notes
    └── scripts/make-assets.py brand asset generator
```

## Honest limitations of this starter release

- **Unsigned binaries.** No Authenticode certificate is available here; sign before public
  distribution. The OpenCode engine is a 273 MB Bun single-file executable, so the installer is
  large (~130 MB compressed).
- **Local embeddings are concept-hash vectors**, not a bundled transformer model. Select Ollama
  embeddings in Settings for neural embeddings; re-index after switching.
- **Agent mode needs a configured model.** Fusion passes `OPENAI_API_KEY` / `OPENAI_BASE_URL` for
  OpenAI-style providers and an optional `--model`; other OpenCode providers follow OpenCode's own
  global configuration. It has not been exercised against a paid live model in this offline build.
- **Licence AED 900 source PDF** in `ionity-assets` is titled Version 1.13 with "AED 990
  EDSTAMP-ZAR01251124B64". It is shipped unmodified and referenced as Licence AED 900 per Policy 986
  AED §6.2. Confirm the current commercial instrument with the Rights-Holder (ai@ionity.today).
- **Passphrase login is optional (off by default):** the vault is always AES-256-GCM encrypted and protected by the OS device key; turn on a launch passphrase in Settings → Vault & privacy. There is no passphrase-rotation UI yet beyond switching passphrase login on/off; export an encrypted backup and keep it safe. Lost passphrases
  are unrecoverable by design.
- **`.ai` files:** Fusion-created `.ionity.ai` and HTML `.ai` documents are rendered as HTML. Binary
  Adobe Illustrator `.ai` files are not parsed.
- **MCP connectors** download npm packages on first connect and run locally with your user rights;
  package availability and tool names belong to their upstream projects. The GitHub/Slack/Brave
  templates use the official `@modelcontextprotocol/server-*` packages as published at build time.
- **First connect / Ollama** need network or a running local Ollama server; failures are reported on
  the connector/card and in the chat error banner rather than silently ignored.

## Legal

Code in this repository is MIT-licensed (see `LICENSE` and the legal folder). Ionity names,
wordmarks, AEDi artwork, icons, templates and documentation remain Ionity Protected Material
governed by **Policy 986 AED** and **Licence AED 900**. The complete pack — Fusion EULA, the
www.ionity.co.za Terms of Use and Privacy Notice, Policy 986 AED v8.0 PDF + text, the AED licence
instrument PDF + text, Ionity EULA, Ionity licence models, asset and OpenCode MIT licences and
third-party notices — is in `src-tauri/resources/legal/` and readable inside the app under
**Legal & licences**.

Ionity Global (Pty) Ltd · Centurion, South Africa · ai@ionity.today · +27 646 999 877 ·
[www.ionity.co.za](https://www.ionity.co.za)

## Hosted site — ai.ionity.co.za

- **Live:** <https://ai.ionity.co.za> - light professional site + installable PWA served by Cloudflare Worker Static Assets `ionity-fusion-ai` with custom domain `ai.ionity.co.za` (HTTP 200; `/references.pdf`, `/llms.txt`, `/sw.js`, `/manifest.webmanifest` and assets 200).
- **Mobile / PWA:** standalone app shell for iOS, Android and desktop browsers - self-hosted Inter + JetBrains Mono fonts, mobile app dock with active section indicator, safe-area insets, install prompt (Android/Chromium) or Add to Home Screen sheet (iOS Safari), offline service worker shell, uniform 36/18 px icon tiles, magnetic/3D mouse-follow heading, nav links, cards and header brand with glare, reduced-motion friendly.
- **Ionity-Neuro-Technology INT API (free Cloudflare Worker):** `GET /api/neuro-technology/health` and `POST /api/neuro-technology/plan` - deterministic neuro-symbolic intent routing + GAT-lite graph attention + de-identification preview (`docs/NEUMATHWAY.md`; VM perma-worker `node tools/neuro-technology-worker.mjs --port 8790`).
- **Tests:** `npm run test:site-ui` (Playwright cross-device smoke + visual fit across 9 viewports + install/SW/manifest/icon/3D checks, screenshots in `../screens/site-mobile/`), `npm run test:site` (live smoke) and `node qa/neumathway-test.mjs`.
- **Cloud cost notes:** `docs/CLOUD_FREE_STACK.md` (free-tier only; Firebase/Auth0/GCP/VM not provisioned - credentials/terms required), Terraform plan-only for Cloudflare KV/D1/R2/domain in `infra/terraform/`; brand pack synced to `Ionity-Global/ionity-assets-ionity-global-jwva` (`assets/ionity-fusion/`).
- **Mirror:** <https://antwerpdesignsionity.github.io/ionity-fusion/> - same `site/` published to the `gh-pages` branch (with `CNAME` = `ai.ionity.co.za` and `.nojekyll`).
- **Deploy:** `pwsh scripts/deploy-site.ps1` syncs `site/references.pdf` and deploys to the Cloudflare Worker (`-GitHubPages` publishes the gh-pages mirror; `-SkipDeploy` only refreshes the PDF). It tries `CLOUDFLARE_API_TOKEN` first and falls back to the local wrangler OAuth session if that token lacks Workers Scripts: Edit + Workers Routes: Edit. CI: `.github/workflows/ci.yml` runs the site UI smoke; `.github/workflows/deploy-site.yml` deploys on `site/**`/worker changes when the `CLOUDFLARE_API_TOKEN` repository secret is configured.
