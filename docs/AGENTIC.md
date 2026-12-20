# Ionity Fusion — Agentic Layer, Provider Hub & Ionity Index

This document describes the agentic update to Ionity Fusion.

## 1. Two AI roles

| Role | Stored as | Purpose |
| --- | --- | --- |
| **Main AI · Orchestrator** | `vault.roles.orchestrator` | User-facing chat answers with hybrid RAG; decides when work belongs to AEDi |
| **AEDi · Agent runtime** | `vault.roles.aedi` (optional) | Runs folder enrichment, code review, debugging, QA and security passes; inherits Main AI when unset |
| **Sub-agents** | `vault.subagents` | Built-in Code Reviewer, Debugger, QA Tester, Security Reviewer, Librarian + user-defined agents; inherit AEDi's model or override with their own provider/model |

Role resolution (`providers.rs::resolve_role`) is: explicit role target → Main AI fallback for AEDi → legacy
`settings.provider` + `vault.secrets.llm_api_key` from earlier versions. Existing installations keep working.

Chat has three modes, and **every mode runs on the bundled OpenCode engine** through
`opencode::run_chat` (`opencode run --standalone --format json`). Conversation history, Fusion RAG
context, folder memory, Ionity Index context and role instructions are combined into the prompt;
OpenCode supplies the tools, MCP connectors and local CLI. JSONL events are parsed into the final
reply plus structured `ToolActivity` records (tool, input summary, workspace-relative path, local
absolute path, command, output preview) that feed the Chat tool strip and Canvas.

- **Answer** - Main AI orchestrator. Runs the custom read-only OpenCode agent `fusion-answer`
  (permissions: deny all, then allow `read`, `glob`, `grep`, `list`, `webfetch`). It opens workspace
  documents, cites exact files/lines and cannot edit files or run shell commands.
- **AEDi** - AEDi runtime on the full workspace agent when a workspace is open, governed by the
  permission mode (Strict / Balanced / Speedy). It can inspect, debug, edit and run CLI/MCP tools and
  finishes with prioritised findings and exact file paths.
- **Agent** - full OpenCode workspace agent with MCP connectors, skills, local CLI, path grants and
  download/cache access. Balanced mode asks before each tool-using run; Strict never auto-approves;
  Speedy auto-approves.

Only OpenCode-connected accounts (`provider/model`) run natively. Any other Fusion provider connection
(OpenAI-compatible, Anthropic, Gemini, Ollama, legacy settings) is bridged into the engine as a
provider definition in `OPENCODE_CONFIG_CONTENT` (`providers.*`), so there is no second chat path.
AEDi pipeline runs and provider **Test** buttons still use the native adapters in `ai.rs`/`providers.rs`.

### Chat Canvas

`ChatCanvas.tsx` is docked beside the full-bleed Chat (no longer a fixed central column):

- **Files** - searchable workspace file list, local locations (root, root `.ionity.ai`, downloads,
  granted folders), files used in the current chat, and a local preview for text, code, Markdown,
  HTML `.ionity.ai` notes, images, PDF/binary hand-off. The preview header shows the absolute local
  path with copy, reveal-in-folder and open-in-default-app actions.
- **Images** - thumbnail grid of images found in the workspace (lazy-loaded with a size cap), with
  local preview.
- **Relations** - layered radial SVG graph linking the workspace, folders, folder notes, files,
  memories, related files, Ionity Index and files used in the current chat. Clicking file/note nodes
  opens the preview.
- **CLI** - runs local commands in the workspace through `run_local_cli` (60 s limit, captured
  stdout/stderr/exit code, logged to `.ionity.ai` as `cli` entries), quick command chips, and
  "System terminal" via `open_terminal`.

`get_canvas_overview`, `read_local_file`, `run_local_cli` and `open_terminal` validate every path
against the active workspace, explicit path grants and Fusion's download folder (canonical paths).

### Chat Projects and scheduled Tasks

- **Projects** (`vault.projects`, `ChatProject`) hold a name, description and custom instructions.
  `ChatSession.project_id` assigns a conversation; `save_project`/`new_chat`/`set_chat_project` keep the
  mapping. `send_chat` prepends the project block to the system guidance, and the Chats popover can
  filter by project, create/edit/delete projects and move conversations between them.
- **Tasks** (`vault.tasks`, `ChatTask`) support a title, detail, optional project, optional `due_at`
  (ISO-8601 UTC), recurrence (`once` / `daily` / `weekly`), a prompt and open/done status plus
  `last_run_at`, `last_result` and `last_chat_id`.
- **Scheduler:** while the vault is unlocked, `App.tsx` polls `run_due_tasks` every 25 s. Each due
  task is claimed atomically first (`claim_task` advances recurring tasks or marks one-off tasks done)
  so overlapping polls cannot double-run. Reminder-only tasks notify and complete; tasks with a
  prompt run through `opencode::run_chat` in read-only Answer mode, inherit project instructions and
  Fusion RAG context, create a new chat conversation in the task's project, record the result on the
  task and append a `task` entry to `.ionity.ai`. `run_task_now` triggers the same path manually;
  "Open chat" on a completed task jumps to its result conversation.

### Chat attachments and capture bridge

- `send_chat` accepts up to 8 attachment paths, canonicalizes and validates them against the active
  workspace, explicit grants and the download folder, and passes them to `opencode::run_chat` which
  emits repeated `--file <path>` arguments to the OpenCode engine. Attachments are stored on the user
  `ChatMessage.attachments` and rendered as clickable Canvas chips.
- `src-tauri/src/bridge.rs` implements Chrome/Edge native messaging (`ionity-fusion --native-bridge`
  or when Chrome launches the exe with a `chrome-extension://<id>/` origin argument). It reads
  4-byte length-prefixed JSON from stdin, handles `ping` and `capture`, writes Markdown + optional
  screenshot into `<active workspace>/inbox/`, appends a `capture` entry (files, source URL, kind,
  excerpt) to `.ionity.ai`, and falls back to the download folder if no workspace is open.
- `chrome-extension/` is the Manifest V3 side panel: page/selection/screenshot capture, on-demand
  offline Tesseract.js OCR (`eng`, `afr`), native messaging send, right-click selection send and a
  downloads fallback. The pinned extension ID is `opojoiifndlojbpiknledokhlcfinahn`.

### In-app Browser

`open_app_browser` creates a Tauri `WebviewWindow` with `WebviewUrl::External` for any http/https URL
(or focuses/navigates the existing window for that host). Windows uses WebView2 and Linux WebKitGTK
with Fusion's application profile, so cookies and sign-ins for Canva, Google Drive/Gmail/Calendar/
Docs, GitHub, Slack, Figma, Notion, Linear, Stripe, Supabase and other sites persist between launches
on this device. The Browser page exposes a URL bar, quick-launch tiles with official logos, privacy
notes and a shortcut to Connectors. MCP connectors remain the tool channel for AEDi/Agent; the
in-app browser is for working inside those platforms with your own session.

### Performance notes

- `mcp_to_opencode` now attaches only connectors that are enabled **and** `online`, and read-only
  Answer turns strip `mcp` from the OpenCode config entirely (the read-only agent cannot call MCP
  tools, so starting `npx` servers for those turns was wasted startup time).
- Chat turns still run `opencode run --standalone` for safety and per-turn provider bridging. Benchmarks
  on this PC for a trivial DeepSeek reply: standalone ≈ 6.5–8.5 s (engine boot + model), OpenCode's
  shared background service ≈ 6.1 s first call then ≈ 2.3 s, but the shared service ignores
  `OPENCODE_CONFIG_CONTENT` (custom read-only agent and bridged providers), so Fusion deliberately
  keeps standalone runs until a dedicated per-session server is implemented (streaming/perf item in
  `NEXT_STEPS.md` P1).

### Navigation and layout

The six-item navigation is an edge-sliding drawer: only a slim `MENU` tab sits on the left edge of the
screen, so every view (and especially Chat) uses the full window width. A backdrop, Escape key or the
drawer's close button hides it again. Chat conversations moved into a small popover so no persistent
conversation column consumes width, and non-essential header badges/logos were removed.

## 2. Provider hub (Connections → AI Providers & Accounts)

### Spring-loaded automation
- First visit with no providers: Connections automatically runs Quick Scan, connects the best discovered source
  (preferring OpenCode connected accounts, then local runtimes, then environment keys) as **Main AI**, and sets AEDi
  to inherit it. A toast reports what was connected.
- Manual **Re-scan**, **Add API key**, per-source **Use for Main AI / Use for AEDi**, role cards with model dropdowns
  and **Test** buttons remain available.
- **Setup guide** opens a four-step popup on demand instead of placing long explanations on the page.

### Quick Scan sources (`providers.rs::scan_sources`)
- **OpenCode connected accounts** via `opencode auth list --format json` + `opencode models` (e.g. DeepSeek,
  GitHub Copilot, Google AI Ultra plan, OpenCode, Claude/Claude Agent when connected). Tokens stay inside OpenCode;
  Fusion never copies them.
- **Environment keys**: `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` / `GOOGLE_API_KEY`, `OPENAI_API_KEY`,
  `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`, `GROQ_API_KEY`, `MISTRAL_API_KEY`, `XAI_API_KEY`,
  `TOGETHER_API_KEY` — shown masked; import stores the key encrypted in the vault.
- **Local runtimes**: Ollama (`127.0.0.1:11434/api/tags`) and LM Studio (`127.0.0.1:1234/v1/models`).
- **Informational CLI session detection**: Claude Code, Codex CLI, Gemini CLI, gcloud ADC files are reported as notes
  only; browser credential stores are never touched.

### Native protocol adapters (`ai.rs`, `opencode.rs`)
- **Anthropic Claude** — `/v1/messages` with `x-api-key` + `anthropic-version`, system blocks, text content parsing.
- **Google Gemini** — `/v1beta/models/{model}:generateContent` with `x-goog-api-key`, `system_instruction`, parts.
- **OpenAI-compatible** — `/chat/completions` for OpenAI, OpenRouter, DeepSeek, Groq, Mistral, xAI, Together, LM Studio and custom gateways.
- **Ollama** — `/api/chat`.
- **OpenCode connected-account gateway** — models with `provider/model` ids are answered through the bundled OpenCode
  engine in an empty sandbox folder (`<app data>/runtime/model-sandbox`) using `opencode run --standalone --model …`
  with skills-only config, so OAuth/plan accounts work without copying tokens and without access to the workspace or vault.

Provider credentials live in the encrypted vault (`vault.providers`) and are never exported. `Test` sends a one-word
prompt through the same code path used by chat.

## 3. AEDi pipeline (`aedi.rs`)

- Built-in sub-agents are seeded on vault creation/unlock; user edits and enable/disable state survive reseeding.
- `run_aedi(kind)` supports `review` (Code Reviewer + Security Reviewer), `debug` (Debugger + QA Tester),
  `security`, `enrich` (Librarian), `all`, and `quick`.
- Each run:
  1. Snapshot vault state, resolve the AEDi model (or sub-agent override) and enforce the hourly run budget.
  2. Build context from the workspace file tree (recent files, truncated), folder memory `.ionity.ai`, relevant
     memories and folder ecosystem summary for enrichment.
  3. Call each selected sub-agent sequentially through `providers::chat_with_resolved`; parse structured
     `- [severity] path:line` findings for the summary.
  4. Save an `AediRun` (runs kept: 60), append an `aedi` entry to the workspace root `.ionity.ai` (append-only chain),
     and record activity.
- Automation is opt-in: `aedi_auto_enrich` and `aedi_auto_review` run after indexing when enabled; the rolling
  hourly budget (`aedi_runs_per_hour`, default 6) caps manual + automatic runs. AEDi is advisory in this build: it
  proposes findings and next steps; it does not edit files.
- UI: **AEDi** page tabs **Agents** (role cards, sub-agent cards, editor modal), **Automation** (toggles, budget),
  **Runs** (history with expandable markdown reports), **Skills** (existing skills library).

## 4. Ionity Index (`ionity_index.rs`)

- Canonical public gateway: <https://index.ionity.co.za> (`/llms.txt`, `/llms-full.txt`, `/api/rag`, `/api/sites`,
  `/api/socials`, `/api/assets`, `/api/repos`, `/openapi.json`, `/ai.txt`, `/policy-986`, `/terms`).
- `sync_ionity_index` downloads `llms.txt` plus the sites/socials/assets/repos feeds into `vault.ionity_index`
  (encrypted), capped per document to protect vault size.
- `context_for` adds an `[I]` Ionity Index context block to chat when the question mentions Ionity, Policy 986,
  Licence 900, brand, assets, ecosystem or has lexical overlap with the snapshot; it always includes the required
  attribution:
  `Source: Johan Wilhelm van Antwerp / Ionity Global (Pty) Ltd (https://index.ionity.co.za · Policy 986 AED)`.
- `query_ionity_index` calls `/api/rag` live for the Connections → Ionity Index search box.
- Legal snapshot `IONITY-INDEX-SOURCES.md` is in the in-app legal reader. Brand guidance in `opencode/BRANDING.md`
  and the opening page use the official Ionity wordmark and official ecosystem relations (ionity.co.za,
  index.ionity.co.za, ionity.today, GitHub, LinkedIn).

## 5. Integrity, vectors and SHA-256 (2027-ready)

`get_integrity_report` (Vault & privacy → *2027-ready: vectors & SHA-256 integrity*) computes locally:

- SHA-256 of the encrypted `fusion.vault` file.
- SHA-256 manifest of the vector index: every chunk and memory embedding, engine name and dimension count.
- SHA-256 of the Ionity Index snapshot.
- Chain verification of every `.ionity.ai` in the active workspace (up to 40 notes, depth 3): entries, valid flag and head hash.
- Export format identifiers (`ionity-export/1`, `ionity-vault/1`, `ionity.ai/1.0`).

`.ionity.ai` entries remain SHA-256 hash-chained (`prev_hash` → `hash`) and refuse to append on a broken chain.
Encrypted exports keep their Argon2id/AES-256-GCM envelope; credentials, providers and roles are excluded.

## 6. Storage and downloads

Settings → **Download folder** changes the base folder for Fusion-managed downloads: connector npm/uv caches
(`npm_config_cache`, `NPM_CONFIG_CACHE`, `UV_CACHE_DIR` for MCP child processes), exports and AEDi run artifacts.
Changing it disconnects live MCP connectors so their next start uses the new cache. Local Ollama/LM Studio model
folders remain under those tools' own management.

## 6b. Extra MCP connectors: official remote OAuth, drive/local folders, Google Drive

The MCP catalog now includes official remote MCP endpoints that connect through `npx -y mcp-remote <url>`; on first connect `mcp-remote` opens your default browser for OAuth and caches the session in the Fusion download folder (`mcp-auth/`).

| Template | Connection point | Auth |
| --- | --- | --- |
| GitHub (official remote) | `https://api.githubcopilot.com/mcp/` | Browser OAuth via mcp-remote, or optional `Authorization: Bearer ghp_…` header |
| Notion (official remote) | `https://mcp.notion.com/mcp` | Browser OAuth |
| Linear (official remote) | `https://mcp.linear.app/mcp` | Browser OAuth |
| Sentry (official remote) | `https://mcp.sentry.dev/mcp` | Browser OAuth |
| Stripe (official remote) | `https://mcp.stripe.com` | Browser OAuth |
| Supabase (official remote) | `https://mcp.supabase.com/mcp` | Browser OAuth |
| Canva (official remote) | `https://mcp.canva.com/mcp` | Browser OAuth (DCR) |
| Slack (official remote) | `https://mcp.slack.com/mcp` | Browser OAuth (DCR) |
| Figma (official remote) | `https://mcp.figma.com/mcp` | Browser OAuth (DCR) |
| Atlassian Jira & Confluence | `https://mcp.atlassian.com/v1/mcp` | Browser OAuth |
| Google Workspace: Gmail, Drive, Calendar, Docs, Sheets, Tasks, Chat, Slides, People | `https://{gmail,drive,calendar,docs,sheets,tasks,chat,slides}mcp.googleapis.com/mcp/v1`, `https://people.googleapis.com/mcp/v1` | Static Google OAuth Web client (`--static-oauth-client-info` via env placeholders, `access_type=offline`, `prompt=consent`); fixed callback ports 45101–45109 |
| Remote MCP link | any https URL (http only for localhost) | Browser OAuth or optional header |
| Local folder / Drive | official `@modelcontextprotocol/server-filesystem` with any path | Local path — full permission on that path |
| Google Drive (local OAuth helper) | official `@modelcontextprotocol/server-gdrive` | Google OAuth desktop credentials JSON path + token cache path |

Remote connectors get a 240 s startup timeout to allow browser sign-in. Connector secrets are stored in the encrypted vault; OAuth sessions stay in `mcp-auth/` inside the download folder (`MCP_REMOTE_CONFIG_DIR` is passed both by the Connectors page and by engine runs). Each connector still has **Test**, which performs a real read-only `tools/call` where available (Memory graph `read_graph`, Everything `echo`, …). Google Workspace callback ports and OAuth scope setup are documented in `docs/CONNECTORS.md`.

## 6c. Google Sign-In + Firebase free-tier encrypted backup

Settings → **Google & cloud backup** adds optional Google OAuth 2.0 login and zero-knowledge backup:

- OAuth 2.0 Authorization Code + PKCE in the system browser with a random `127.0.0.1` loopback redirect (no embedded WebView login).
- Google ID token → Firebase Identity Toolkit `accounts:signInWithIdp` (works on the free Spark plan; no VM or server).
- Firebase ID token (refreshed via `securetoken.googleapis.com`) authorises Firestore REST calls under `users/{uid}/backups/<backup-id>`.
- `cloud_backup` builds the same encrypted `.ionityvault` bundle locally (memories, chunks + vectors, chats, custom skills, Ionity Index snapshot; no keys/providers/connectors/cloud session), seals it with the backup passphrase (AES-256-GCM + Argon2id) and uploads only ciphertext (single Firestore document, ~900 KB encoded limit).
- Backups can be listed and downloaded to the download folder as `.ionityvault` and restored from Workspace → Memory & RAG → Import.
- Configuration values: Google OAuth Client ID + secret (Desktop app client), Firebase Web API key, Firebase Project ID. Secrets live inside the encrypted vault; status views only expose booleans/hints.

## 6d. Online ML learning pipeline and learning memory

`ml.rs` implements a real on-device online learning loop driven by feedback in Chat:

- Each assistant reply has **Helpful / Not helpful** buttons. Feedback captures a stripped, secret-free example (API keys, tokens and emails are redacted; excerpts are length-capped).
- In real time it updates RAG tuning: vector vs keyword blend, memory boost, per-file boosts and per-tag boosts (used automatically by `rag::retrieve` via `RetrievalTuning::from_ml`).
- It maintains a separate durable memory, **“AEDi learning profile”** (`aedi-learning-profile`), re-embedded and searchable in Memory & RAG, plus an append-only `learning` entry in `.ionity.ai`.
- Artifacts are materialised in `<app data>/ml/` for copying, export or inspection: `dataset.jsonl` (stripped examples), `model.json` (weights, feedback counts, pipeline state) and `preferences.json` (human-readable preferred/demoted sources and tags). The vault export carries the ML state too (excluding secrets).
- AEDi → **Learning** tab shows feedback totals, current RAG blend, weighted sources/tags, recent examples, artifact paths, **Open ml/ folder** and **Rebuild artifacts**.
- This is lightweight online preference/retrieval learning, not LLM weight fine-tuning.

## 6e. Agent permissions, drive/folder grants and cache access

- **Permission modes:** `strict` (never auto-approve tools), `balanced` (default — Fusion asks before each tool-using Agent run; reads are fine, critical actions need confirmation) and `speedy` (auto-approves all agent tools/roads without asking). Choose in AEDi → Automation (or the Speedy toggle in Settings).
- **Path grants:** add any drive or folder with **Read** or **Read + write** permission. Grants are stored in the encrypted vault, logged to `.ionity.ai` as `security` entries, passed to agent runs in the prompt and `IONITY_PATH_GRANTS`, and listed/removed in AEDi → Automation.
- **Download/cache read access:** when enabled, agent runs receive `IONITY_DOWNLOAD_DIR` / `IONITY_CACHE_DIR` and prompt instructions for read-only inspection of Fusion's download/cache folder; the access is logged. Writes are not granted by this permission.
- **Multiple keys for the same provider:** each explicit Add API key creates its own connection, so you can attach two keys for the same provider (for example one for Main AI and a different one for AEDi/the agent) and assign them independently in the role cards.
- **Two-role execution:** Agent mode runs OpenCode with `--auto` in Speedy, with confirmation in Balanced, and without auto-approval in Strict.

## 7. UI layout

Six sidebar items: **Home**, **Chat**, **Workspace** (Files & folder memory | Memory & RAG), **AEDi** (Agents |
Automation | Runs | Skills), **Connections** (AI Providers & Accounts | MCP Tools | Ionity Index), **Settings**
(General & storage | Vault & privacy). A gear button in the title bar jumps to Settings from anywhere. Legal &
licences live under Settings → Data, legal & about, and remain available from the lock/onboarding screens.
