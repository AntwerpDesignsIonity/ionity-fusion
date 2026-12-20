# Ionity Fusion — Proof of Concept (POC)

**Version:** 1.0.0 (agentic release) · **Date:** 20 December 2026
**Publisher:** Ionity Global (Pty) Ltd · **Legal pack:** IF-LEGAL-2026.1 · Policy 986 AED · Licence AED 900
**Public source:** https://github.com/AntwerpDesignsIonity/ionity-fusion
**Private mirror:** https://github.com/AntwerpDesignsIonity/ionity-fusion-private (private)

This POC proves that Ionity Fusion is not a mock-up: it is a working Windows desktop application that
connects real accounts, performs real MCP handshakes and tool calls, syncs the official Ionity Index,
runs real AEDi sub-agent reviews through connected models, learns from feedback, and protects its
memory with authenticated encryption and SHA-256 provenance.

---

## 1. What the POC demonstrates

| Capability | POC proof |
| --- | --- |
| **Windows app + branded installer** | Native Tauri 2 app and NSIS installer (per-user, branded icon/header/sidebar/wizard copy, licence page with checkbox, Open-with & folder verbs, uninstaller). Silent install, launch and uninstall verified. |
| **`.ionity.ai` folder memory** | Plain HTML `.ionity.ai` created in workspace root and every indexed subfolder; append-only SHA-256 hash-chained log; rendered + source viewer; foreign files adopted with backup; tamper detection refuses append. |
| **Hybrid RAG + semantic indexing** | Incremental index of workspace files into chunks/vectors; retrieval blends vector similarity and keyword coverage; active folder note latest entries injected as `[N]`; citations rendered in Chat. |
| **Encrypted vault & portability** | AES-256-GCM + Argon2id; wrong passphrase rejected; encrypted `.ionityvault` export/import moves memories, chunks/vectors, chats, custom skills, ML state and Ionity Index snapshot without credentials. |
| **Connections hub + spring-loaded Quick Scan** | Opening Connections scanned this PC and found 5 sources: OpenCode accounts (DeepSeek, GitHub Copilot, Google AI Ultra plan, OpenCode), local Ollama (14 models); auto-connected DeepSeek as Main AI; real Test returned `Connected to DeepSeek · deepseek/deepseek-flash — reply: OK`. Native Anthropic/Google/OpenAI-compatible/Ollama adapters plus OpenCode-account gateway implemented; same provider can be added twice with separate keys. |
| **Projects, Tasks & scheduling** | Chat Projects with description + custom instructions, project filter and per-chat project assignment; Tasks panel with due date/time, once/daily/weekly recurrence, project, prompt, Run now, done/reopen, delete, due/overdue labels and result links. The app scheduler runs due prompts on the OpenCode engine and saves each result as a new chat in the project (logged to `.ionity.ai`). |
| **Chrome/Edge Capture extension + offline OCR + native bridge** | Manifest V3 side-panel extension (`chrome-extension/`, pinned ID) captures page/selection/screenshot, runs on-demand local Tesseract.js OCR (`eng` + `afr`, bundled, no remote code) and sends captures via Chrome Native Messaging to `IonityFusion.exe --native-bridge`; the bridge writes `inbox/` Markdown + PNG and appends a `capture` entry to `.ionity.ai` (no open port). Installer registers the host for Chrome/Edge/Chromium/Brave; portable scripts included; release asset `IonityFusion-chrome-extension.zip`. Verified 5/5 in real Chromium: bridge ping, page+screenshot capture, OCR text extraction, send-to-Fusion inbox/note and fallback. |
| **Chat `--file` attachments** | Paperclip picker attaches up to 8 local files (workspace/grants/downloads, validated canonical paths); files are passed to OpenCode with repeated `--file` flags, stored on the user message as clickable Canvas chips, and verified with DeepSeek (two attached files read and summarised correctly). |
| **In-app Browser + official logos** | Fusion-owned WebView windows with persistent cookies/sessions for Canva, Google Drive, Gmail, Google Calendar, Google Docs, GitHub, Slack, Figma, Notion, Linear, Stripe, Supabase and any URL. Official brand marks (bundled locally) appear on the connector catalog, installed connectors and browser tiles. |
| **Compact AEDi reports** | AEDi runs list shows short cards (title, status, summary, agents, model, duration) with a **View report** link; the full Markdown report opens in a modal instead of expanding inline. |
| **Full-bleed Chat + Canvas + edge navigation** | Navigation is an edge-sliding drawer (only a slim left-edge MENU tab takes space); Chat spans the full window with conversations in a popover; non-essential badges/logos removed. A docked **Canvas** shows searchable **Files**, workspace **Images**, a **Relations** graph (workspace, folders, `.ionity.ai` notes, files, memories, chat files) and a local **CLI** runner. File/note citations and tool chips open local previews with the exact absolute path, copy/reveal/open actions. |
| **Whole Chat on the OpenCode engine** | Answer (read-only `fusion-answer` agent), AEDi and Agent modes all execute through `opencode run --standalone --format json`; JSONL tool events become tool chips and Canvas file links. OpenCode accounts run natively; other provider connections are bridged into the engine via `OPENCODE_CONFIG_CONTENT`. Answer can open documents with read/glob/grep/list; AEDi/Agent add edits, shell/CLI and MCP tools under Strict/Balanced/Speedy. |
| **AEDi agent layer** | Separate AEDi role (inherits or overrides Main AI), five built-in sub-agents, real `Run review` (Code Reviewer + Security Reviewer) and `Enrich folder` (Librarian) runs completed via connected model; run cards + `aedi` entries appended to `.ionity.ai`; hourly budget; opt-in post-index automation. |
| **MCP connectors (working)** | One-click install + connect of Memory graph (`npx -y @modelcontextprotocol/server-memory`); `initialize` + `tools/list` + real `tools/call read_graph` passed (protocol 2025-06-18, ~4 ms). Test button and tool list shown. |
| **Official remote MCP + OAuth connectors** | Catalog includes GitHub official remote (`https://api.githubcopilot.com/mcp/`), **Canva** (`https://mcp.canva.com/mcp`), **Slack**, **Figma**, **Atlassian Jira & Confluence**, Notion, Linear, Sentry, Stripe, Supabase and custom remote URL via `npx -y mcp-remote`, Local folder/Drive (full path permission) and Google Drive helper. **Google Workspace official remote servers** — Gmail, Drive, Calendar, Docs, Sheets, Tasks, Chat, Slides, Contacts (People) — use a static Google OAuth Web client with fixed loopback callback ports 45101–45109 and secrets kept in env placeholders. Header/token fields stored encrypted; remote OAuth opens the browser on first connect. |
| **Ionity Index built in** | Snapshot sync from `index.ionity.co.za` (llms.txt + sites/socials/assets/repos) into encrypted vault; live `/api/rag` query returned 6 hits; Main AI answer cited `[I] Ionity Index` and referenced the official attribution line; legal snapshot readable in-app. |
| **ML / online learning pipeline** | Helpful feedback updated RAG weights in real time; stripped examples written to `ml/dataset.jsonl`, weights to `ml/model.json`, human-readable preferences to `ml/preferences.json`; separate “AEDi learning profile” memory created and searchable. |
| **Permissions, grants & cache** | Strict / Balanced (default asks before critical tool-using Agent runs) / Speedy modes; extra drives/folders with Read or Read+write grants; read-only download/cache access for agents; all logged in `.ionity.ai`. |
| **Google Sign-In + Firebase** | OAuth 2.0 Authorization Code + PKCE loopback flow and Firebase Identity Toolkit exchange implemented; Firestore encrypted backup upload/list/download; Setup-steps popup renders correctly. Live sign-in requires the user's Google/Firebase configuration. |
| **2027-ready integrity** | Vault & privacy shows SHA-256 of the vault file, vector index manifest, Ionity Index snapshot and verified `.ionity.ai` chain heads. |
| **Brand & opening page** | Official Ionity wordmark, AEDi artwork, installer art, custom `.ionity.ai` icon; opening page shows ecosystem relations (ionity.co.za, index.ionity.co.za, ionity.today, GitHub, LinkedIn) and Policy 986 AED line. |

### Linux parity

The repository contains a Linux build pipeline for the same codebase: `scripts/build-opencode.sh`,
`scripts/bootstrap.sh`, cross-platform engine resolution (`opencode` vs `opencode.exe`) and the
`.github/workflows/release-linux.yml` workflow that builds `IonityFusion-linux-x64`, `.deb` and
`.AppImage` on Ubuntu 22.04 and attaches them to the GitHub Release. Linux assets are built for the
same features; Windows-only NSIS installer branding does not apply on Linux.

## 2. Verification summary

- **Rust tests:** 29 passed, 0 failed, 1 ignored (live npx test; covered by UI). Includes crypto, note
  chain, tamper detection, retrieval, indexer, provider role resolution, AEDi seeding, Ionity Index
  context, cloud PKCE/callback parsing, ML redaction/default weights, OpenCode JSONL tool-event
  parsing/path confinement, provider bridging and the expanded connector catalog.
- **TypeScript + Vite build:** passed.
- **End-to-end UI smoke (`qa/smoke.mjs`):** 18 passed, 0 failed on the Windows build, using real
  OpenCode connected accounts, real MCP package + JSON-RPC call, real Ionity Index API, real Chat
  tool execution and local previews, a real Canvas CLI run, and real encrypted export/import.
- **Feature check (`Browser`, projects, tasks/scheduler, logos, compact reports):** 6 checks passed on
  the same packaged build, including an automatic due-task run, a Run-now task, opening Canva in the
  in-app browser and opening an AEDi report modal. See `docs/QA.md`.
- **Extension check (real Chromium + packaged bridge):** 5 passed, 0 failed — bridge connected,
  page + screenshot captured, offline Tesseract OCR extracted the page text, capture landed in
  `inbox/` + `.ionity.ai`, save-as-files fallback ready. A direct `--native-bridge` framed-JSON test
  also passed, and repeated `opencode run --file` attachments were verified with DeepSeek.
- **Deliverables:** `dist/IonityFusion.exe` (portable + `resources/`) and
  `dist/Ionity Fusion_1.0.0_x64-setup.exe` (NSIS installer), checksums in `dist/SHA256SUMS.txt`.
- **GitHub:** public source repo (`AntwerpDesignsIonity/ionity-fusion`) and private mirror
  (`AntwerpDesignsIonity/ionity-fusion-private`) with tag `v1.0.0` release assets.

## 3. Five-minute POC demo script

1. Run `dist/Ionity Fusion_1.0.0_x64-setup.exe` (or portable `IonityFusion.exe` with `resources/`).
   Accept the legal pack, create a vault passphrase. Note the branded opening page and ecosystem links.
2. Open **Connections** → watch Quick Scan auto-connect the best OpenCode account as Main AI; review
   sources (OpenCode accounts, environment keys, Ollama/LM Studio), assign AEDi or add a second key.
3. Open **MCP Tools** → add **Memory graph** → connect → press **Test** (shows `initialize`,
   `tools/list`, `tools/call read_graph`, latency). Notice remote OAuth templates in the catalog.
4. Open **Ionity Index** tab → **Sync Ionity Index now** → ask a live query. Then in Chat ask an
   Ionity question and see the `[I]` citation and attribution.
5. Open any real project folder → indexing creates `.ionity.ai` in root and subfolders; open the note
   viewer, append an entry, inspect source and hash chain.
6. Open **AEDi** → **Run review** (Code Reviewer + Security Reviewer) and **Enrich folder**; inspect
   Runs and the new `aedi` entry in `.ionity.ai`. Check **Automation** for permission modes, grants,
   cache access and budget; **Learning** shows ML artifacts.
7. In **Chat** (use the slim left-edge **MENU** tab to navigate) ask the project to open files or
   inspect auth (Answer / AEDi / Agent modes), click file tool chips/citations to open the **Canvas**
   preview with its local path, explore **Images**, **Relations** and run a command in **CLI**, then
   click **Helpful** on an answer and inspect **AEDi → Learning** and `<app data>/ml/`.
8. Open **Settings → Vault & privacy** to see SHA-256 integrity manifests; **Google & cloud backup**
   for the optional Firebase flow; **General & storage** to change the download folder; and **Open
   legal pack** to read the combined EULA, Policy 986 AED, Licence AED 900 and Ionity Index terms.

## 4. POC boundaries (what is not yet production-proven)

- Installer and binaries are **not code-signed** (no Authenticode certificate in this POC).
- **Chrome/Edge capture extension + OCR** is proposed as the next companion (Manifest V3 side panel,
  capture page/screenshot/selection, offline OCR only on demand, native-messaging bridge into the
  workspace inbox/Canvas) — see `NEXT_STEPS.md` P1 item 9. It is not part of this build yet.
- **Google Sign-In + Firebase** live sign-in and Firestore backup were not exercised end-to-end without
  user-provided Google OAuth Desktop client and Firebase project credentials; unit tests cover PKCE,
  callback parsing, URL construction and status redaction. The same applies to live Google Workspace
  remote MCP OAuth (needs your Google OAuth Web client and enabled APIs/services).
- **Remote MCP OAuth** browser flows depend on each provider's OAuth support and `mcp-remote`; local
  stdio install → handshake → tool call is what was live-verified. For Google Workspace remote
  connectors, your own Google OAuth Web client with the fixed callback ports (45101–45109) and enabled
  APIs/services is required — see `docs/CONNECTORS.md`.
- **Google Drive helper** depends on the upstream `@modelcontextprotocol/server-gdrive` and a Google
  OAuth credentials JSON.
- **Agent path grants** and downloads/cache access are passed via prompt/environment and logged, with
  Speedy/Balanced/Strict control, but OpenCode is not additionally OS-sandboxed. The local Canvas CLI
  runs commands only inside the workspace/grants/downloads, has a 60 s timeout and logs every run.
- **Full-stack environment choice:** Fusion uses the full-stack workspace agent (files, CLI, MCP)
  rather than an isolated container sandbox, with Answer mode restricted to a read-only OpenCode
  agent and AEDi/Agent gated by the permission mode.
- **AEDi pipeline** (review/enrich) is advisory; editing happens only through Chat → Agent.
- **ML** is online preference/retrieval learning; it is not neural-network fine-tuning.
- **Local embeddings** are deterministic concept-hash vectors; real neural embeddings are available by
  selecting Ollama in Connections (a local Ollama with 14 models was detected in testing).

## 5. Where the evidence lives

- `docs/QA.md` — detailed verification record and limitations.
- `qa/smoke.mjs` + `qa/README.md` — reproducible E2E smoke test (creates its own temp workspace; no
  demo data is committed).
- `docs/AGENTIC.md` — architecture of provider hub, AEDi, Ionity Index, ML, cloud, MCP and permissions.
- `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/LEGAL.md`, `docs/BUILD.md`.
- `docs/RELEASE_NOTES_v1.0.0.md` — release notes.
- `NEXT_STEPS.md` — the prioritised roadmap to move from POC to production.


## 6. Post-release update — what else is proven

- **Delegation:** `looks_like_workload` unit tests (Rust) verify hands-on verbs delegate to the Agent while pure questions stay read-only with Main AI; the Chat UI shows a delegated badge and returns the secondary model label.
- **Local & small AI:** Local AI panel scans 5 runtimes, shows models, assigns roles; Ollama pull runs through the local CLI; provider presets extended in backend and UI.
- **Device-key vault:** 35 Rust tests pass including DPAPI wrap/unwrap roundtrip, DSN masking/slug/parsing, delegation. Smoke covers default-OFF onboarding, wrong-passphrase rejection, device-key unlock after manual Lock, and switching passphrase login in Settings → Vault & privacy.
- **Environment:** a SQLite profile saved via the Environment tab is stored encrypted, never shown raw, tested, and removed; env keys stay masked until imported.
- **ML folder:** `publish_ml_folder` writes and indexes `INDEX.json`, `vectors.jsonl`, `memories.json`, `frames/*` under `<workspace>/ml/` and runs on unlock + every 30s; verified from the AEDi Learning UI.
- **Browser:** all 12 platform tiles expose Connect-for-AI automation; Google Workspace tiles prompt for OAuth client keys.
- **References PDF:** generated from live Index APIs at build time; includes every public site/profile/public repo and counts-only private repos, visual gallery sample, logos, licences, markets, security systems and Microsoft public/pending split.
- **Honest limits unchanged:** remote OAuth/MCP accounts and Google/Firebase live sign-in were not completed against real accounts; the Microsoft Partner Center public URL/store listings are login-gated/pending; Windows binaries remain unsigned; Linux GUI runtime was not launched (headless container build).

- **GUI cleanup & clean side file tree:** collapsible folder tree in Canvas → Files and the navigation drawer (chevrons, icons, indentation, selected highlight, remembered expansion, search auto-expand); project-only view with one AI ML folder link; RAG index excludes generated `ml/` artifacts.
- **Orchestration & handoff sync:** Main AI → Agent delegation is ON by default, shared thread/workspace/memory context with mode-labelled history and HANDOFF SYNC prompt block; Chat has an **Orchestration ON/OFF** pill, delegated badge/toast and per-reply **Hand off to Agent / Hand off to Main AI**.
- **Automation recipes:** six one-click scheduled automations in AEDi → Automation creating real Chat tasks (daily briefing, work log, weekly health check, secrets/dependency sweep, backup reminder, AI memory review) — verified end-to-end in smoke.
