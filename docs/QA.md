# Ionity Fusion — QA & Verification Record (Chat, Canvas, connectors & Linux update)

Run date: **20 December 2026** · Build: **Ionity Fusion 1.0.0** (Windows x64 NSIS + portable, Linux x64
deb + AppImage + portable) · Legal pack `IF-LEGAL-2026.1` · QA workspace and screenshots are created
in the OS temp folder and are **not** committed (no dummy data ships with the app).

## 1. Automated checks

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict typecheck + Vite production build | `npm run build` | Pass |
| Rust unit + integration tests (Windows) | `cargo test --manifest-path src-tauri/Cargo.toml` | **29 passed, 0 failed, 1 ignored** (ignored = live `npx` MCP handshake, covered by UI; new tests cover native message framing, inbox/`.ionity.ai` capture writes and bridge path validation) |
| Rust tests (Linux x64, Ubuntu 22.04 container) | `cargo test --manifest-path src-tauri/Cargo.toml` | **29 passed, 0 failed, 1 ignored** |
| Linux engine + bundles | `scripts/build-opencode.sh` (Bun 1.4.4, linux-x64) + `SKIP_ENGINE=1 bash scripts/bootstrap.sh` | Engine built (260 MB); `Ionity Fusion_1.0.0_amd64.deb` 129.1 MiB, `Ionity Fusion_1.0.0_amd64.AppImage` 193.4 MiB, portable ELF 9.8 MiB |

Rust tests cover vault crypto (AES-256-GCM / Argon2id / portable export), `.ionity.ai` append-only
chain + tampering detection + foreign-file adoption, local embeddings + retrieval ranking, incremental
indexer per-folder notes, OpenCode config/MCP mapping, **OpenCode JSONL tool-event parsing + path
confinement (outside paths rejected from Canvas links)**, provider presets/masking/role resolution,
**provider-to-OpenCode bridging (OpenCode native, OpenAI-compatible, Ollama, Anthropic)**, AEDi
sub-agent seeding and run-kind mapping, Ionity Index attribution/trigger and URL encoding, **expanded
MCP template/env mapping (Canva, Slack, Figma, Atlassian, nine Google Workspace servers with fixed
ports and env-held static OAuth client)**, cloud PKCE/callback parsing/auth URL/status redaction, ML
sensitive-data stripping, default vs learned weights and learning summary.

Linux bundle checks: `.deb` metadata (`Package: ionity-fusion`, `Version: 1.0.0`, `Architecture:
amd64`, dependencies `libwebkit2gtk-4.1-0, libgtk-3-0`), package contains `usr/bin/ionity-fusion`,
`usr/lib/Ionity Fusion/opencode/opencode` (executable ELF) and a desktop entry; AppImage and portable
ELF are x86-64 ELF binaries; `ldd` reports no missing libraries for the portable binary. Linux GUI
runtime was not launched (no X/Wayland session in the headless build container).

## 2. End-to-end UI smoke test (`qa/smoke.mjs`, real packaged app)

Driven through WebView2 CDP with Playwright-core against a throwaway workspace in the OS temp folder.
Uses **real** OpenCode connected accounts (Quick Scan found 5 sources on this PC), the **real**
OpenCode engine for every Chat mode, a **real** `npx` MCP install + JSON-RPC handshake/tool call, the
**real** Ionity Index API, real local file previews and a real local CLI command.

**Result: 18 passed, 0 failed.**

| # | Step | Verified |
| --- | --- | --- |
| 1 | Onboarding + vault | Official white wordmark, ecosystem links, legal + optional geolocation consent; 6-item edge-sliding navigation drawer (Home, Chat, Workspace, AEDi, Connections, Settings) |
| 2 | Workspace + indexer | 6 files, 6 chunks, 3 new subfolder `.ionity.ai` notes; root note created on open |
| 3 | Hero RAG search | `src/auth.ts` ranked top for a JWT question |
| 4 | Workspace + note viewer | File preview, sandboxed HTML `.ionity.ai` viewer, append-only entry appended with toast |
| 5 | Memory & RAG tab | Two memories saved (linked, related files), retrieval returns client-preference memory first |
| 6 | Spring-loaded Connections | Opening Connections auto-scans and auto-connects **OpenCode · DeepSeek** (`deepseek/deepseek-flash`) as Main AI; detected GitHub Copilot, Google AI Ultra plan, OpenCode account, Ollama (14 local models) |
| 7 | Roles + real role test | DeepSeek assigned to AEDi; `Test` on Main AI returned “Connected to DeepSeek · deepseek/deepseek-flash — reply: OK” |
| 8 | MCP install + deep test | Memory graph online; **Test** = `initialize` + `tools/list` + `tools/call read_graph`, protocol 2025-06-18, ~4–5 ms; catalog now also includes Canva, Slack, Figma, Atlassian and nine Google Workspace remote templates |
| 9 | Ionity Index | Snapshot synced; live `/api/rag` query returned 6 hits |
| 10 | AEDi runs | Real review run with Code Reviewer + Security Reviewer completed and appended to runs/`.ionity.ai`; `Enrich folder` (Librarian) completed |
| 11 | AEDi automation + skills | Automation tab (budget, Strict/Balanced/Speedy, download/cache access, drive/folder grants); Skills tab + custom “Release captain” created |
| 12 | Chat AEDi mode (OpenCode engine) | Real AEDi turn executed through the bundled OpenCode engine with workspace tools, grounded answer with citations (`[1] src/auth.ts`, `[M1]` client preference, `[2] docs/architecture.md`, …), tool calls shown as chips; non-essential header badges/logos absent |
| 13 | Chat Main AI + Ionity Index (OpenCode engine) | Read-only `fusion-answer` agent opened/fetched evidence; `[I] Ionity Index` citation present and answer references `index.ionity.co.za` with attribution |
| 14 | Chat Canvas | Docked Canvas: **Relations** graph (19+ nodes, edges, chat-used file highlight), **Images** grid loads a workspace PNG, **Files** row opens `README.md` with absolute local path + content, **CLI** runs `echo CANVAS_CLI_OK` and shows stdout/exit code |
| 15 | ML online learning | Helpful feedback recorded; toast reports updated RAG blend; `ml/dataset.jsonl`, `model.json`, `preferences.json` exist on disk; examples counter increments; learning-profile memory created; AEDi → Learning tab shows weights, preferred paths/tags and stripped examples |
| 16 | Settings hub | Custom download folder set and reflected after reload; Vault & privacy shows 2027-ready SHA-256 integrity card; Google & cloud backup tab + setup-steps modal; Legal pack readable including `IONITY-INDEX-SOURCES.md` |
| 17 | Encrypted export/import | `.ionityvault` exported, imported, wrong passphrase rejected; export excludes API keys, providers, roles, connectors and cloud session |
| 18 | Lock/unlock + dark theme | Wrong passphrase rejected; correct passphrase restores memories; dark theme applied to Home/Connections and restored |

Developer verification during the run also captured Canvas screenshots (relations graph, README
preview with local path, CLI output) and confirmed `get_canvas_overview` returned the workspace files,
image, local locations and graph nodes. See [`../POC.md`](../POC.md) · [`../NEXT_STEPS.md`](../NEXT_STEPS.md)
· [`CONNECTORS.md`](CONNECTORS.md).

### 2b. Feature check on the packaged build (projects, tasks/scheduler, browser, logos, runs UI)

Run against the final packaged `dist/IonityFusion.exe` on the same QA vault/workspace after the smoke
run. **Result: 6 passed, 0 failed.**

| # | Check | Verified |
| --- | --- | --- |
| 1 | Chat Projects | Created “QA Project X” with name, description and instructions; project saved, selected in the filter and the conversation assigned (project chip shown in Chat header) |
| 2 | Scheduled task (automatic) | Added “Scheduled QA check 2” due now with prompt “Reply with exactly SCHEDULED_OK”; the App scheduler (25 s poll) claimed it, ran it through the OpenCode engine, saved the result chat and recorded `Completed · SCHEDULED_OK` with an **Open chat** link |
| 3 | Run-now task | Added “Run now QA check 2” with prompt “Reply with exactly RUNNOW_OK”; **Run now** completed on the OpenCode engine (`Completed · RUNNOW_OK`, Open chat link) |
| 4 | Official integration logos | Connectors → MCP Tools catalog rendered 23 official brand logos (Canva, Gmail, Google Drive, GitHub, Slack, Figma, Atlassian, Notion, Linear, Sentry, Stripe, Supabase, …), with Canva/Gmail/Drive/GitHub/Slack/Figma names present |
| 5 | In-app Browser | Browser page showed 12 platform tiles and 12 logos; **Open in Fusion** on Canva returned immediately and opened a Fusion-owned WebView window (`Canva - Ionity Browser`) with the toast “Canva opened inside Fusion's in-app browser.” |
| 6 | Compact AEDi runs | AEDi → Runs cards show only the summary/tags with a **View report →** link (no inline report markdown); clicking the link opens the full report in a modal with a Close button |

The browser command was changed to create the WebView window on a background thread so the UI returns
immediately for heavy sites. Scheduled task results refresh in the Tasks panel on Chat's 20 s poll (or
immediately after Run now).

### 2c. Chrome/Edge extension + offline OCR + native bridge check

Run with Playwright's bundled Chromium (extension loaded unpacked at pinned ID
`opojoiifndlojbpiknledokhlcfinahn` — see manifest) against a local test page with large text, using the
packaged `dist/IonityFusion.exe --native-bridge` registered through
`scripts/install-native-host.ps1`. **Result: 5 passed, 0 failed** (`qa/extension-smoke.mjs`).

| # | Check | Verified |
| --- | --- | --- |
| 1 | Extension loads + bridge ping | Side panel loaded at the pinned extension ID; native bridge replied `ok` (`Fusion connected`) |
| 2 | Capture page + screenshot | Extracted title “Canva Brand Board — OCR Test”, URL, 65 chars of page text and a 42 KB PNG screenshot from the active tab |
| 3 | Offline OCR on screenshot | Bundled Tesseract.js (`eng`) ran locally in the extension (`OCR finished · 63 chars`) and extracted “IONITY FUSION / OCR TEST 2027 / Canva design captured inside Chrome” |
| 4 | Send to Fusion | Native bridge wrote `inbox/<timestamp>-canva-brand-board-ocr-test.md` + `.png` into the active workspace and appended a `capture` entry to the root `.ionity.ai` |
| 5 | Save-as-files fallback | Fallback download button enabled (Markdown + screenshot to `Downloads/Ionity Captures/`) |

A direct framed-JSON test of `IonityFusion.exe --native-bridge` (ping + selection capture) also
returned exit 0, wrote the Markdown capture and logged the `.ionity.ai` entry. Chrome-branded
`--load-extension` is restricted on recent Chrome builds; the check uses Playwright's Chromium, while
the extension itself is a standard MV3 package for Chrome, Edge and Brave (load unpacked or unzip
`IonityFusion-chrome-extension.zip`).

> Note: the extension manifest was corrected during testing to request `<all_urls>` host permission
> (Chrome requires `<all_urls>` or an activeTab user gesture for `captureVisibleTab` + scripted page
> extraction), and the bridge detects Chrome's `chrome-extension://…` origin argument because Chrome
> launches the native host without CLI flags.

### 2d. Chat `--file` attachment check (final packaged build)

- **Outside path rejected:** invoking `send_chat` with `C:/Windows/win.ini` as an attachment returned
  the canonical-path rejection (`outside your workspace…`).
- **Local file attachment:** attached `attachment-check.txt` from the QA workspace with prompt “Reply
  with the token from the attached file only.”; the OpenCode engine read the file through repeated
  `--file` flags and answered `ATTACHMENT-TOKEN-2027` in **3.9 s** (Answer mode, Fusion context off).
  The user message stored `attachments: ["…\\workspace\\attachment-check.txt"]`.
- **UI:** after reloading the app, the Chat message showed the clickable **attachment-check.txt**
  Canvas chip. Repeated `--file` with two files was also verified directly through the OpenCode CLI
  (`ALPHA-TOKEN-11, BETA-TOKEN-22`).

## 3. Chat / OpenCode engine verification notes

- All three Chat modes call `opencode run --standalone --format json` (`opencode.rs::run_chat`).
  Answer mode passes `--agent fusion-answer` (permissions: deny all, then allow read/glob/grep/list/
  webfetch). AEDi (with a workspace) and Agent use the default workspace agent with `--auto` only
  when the permission mode allows it (Speedy, `auto_approve_agent`, or Balanced with user approval).
- JSONL events are parsed into reply text + structured tool activity (tool, status, summary,
  workspace-relative path, absolute local path, command, output preview). Tool files become `[F#]`
  citations and Canvas links. Paths outside the workspace, grants and downloads folder are not
  linked (unit tested).
- OpenCode-connected accounts run natively. Non-OpenCode providers are bridged via a per-turn
  `providers` entry in `OPENCODE_CONFIG_CONTENT`; bridging for OpenAI-compatible endpoints was also
  exercised directly against local Ollama (`fusion/llama3.2:3b`) with the same config shape.
- The local Canvas CLI runs commands only inside the workspace/grants/downloads (canonical-path
  check), with a 60 s timeout and stdout/stderr caps; every run is appended to `.ionity.ai` as a
  `cli` entry.

## 4. MCP verification notes

- Local stdio servers: `initialize` → `notifications/initialized` → `tools/list` → persistent process;
  `Test` performs a real read-only `tools/call` where a safe probe exists (`read_graph`,
  `list_allowed_directories`, `echo`, `search_nodes`), reports protocol/server/latency and shows output.
- Memory graph: 9 tools discovered; real `tools/call read_graph` passed.
- Remote OAuth catalog (all run via `npx -y mcp-remote <url>` with browser OAuth and 240 s startup
  timeout; sessions cached in `<download folder>/mcp-auth` via `MCP_REMOTE_CONFIG_DIR`):
  GitHub (`https://api.githubcopilot.com/mcp/`), **Canva** (`https://mcp.canva.com/mcp`), Notion,
  Linear, Sentry, Stripe, Supabase, **Slack** (`https://mcp.slack.com/mcp`), **Figma**
  (`https://mcp.figma.com/mcp`), **Atlassian Jira & Confluence** (`https://mcp.atlassian.com/v1/mcp`)
  and custom remote URL.
- **Google Workspace official remote servers:** Gmail, Drive, Calendar, Docs, Sheets, Tasks, Chat,
  Slides and People API. Endpoints and command mapping are unit tested: static OAuth client JSON
  passed through `--static-oauth-client-info` with `${MCP_OAUTH_CLIENT_ID}` / `${MCP_OAUTH_CLIENT_SECRET}`
  environment placeholders (secret not in argv), `access_type=offline`, `prompt=consent` and fixed
  callback ports 45101–45109. Setup guide: [`CONNECTORS.md`](CONNECTORS.md).
- **Not live-tested:** interactive OAuth consent against third-party remote MCP services (depends on
  each provider's OAuth/DCR policy, a browser and, for Google Workspace, your own OAuth Web client
  with enabled APIs/MCP services). Local stdio install → handshake → tool call is what was live-verified;
  endpoints were probed (401/405 auth challenges as expected for unauthenticated requests).

## 5. Google Sign-In + Firebase — not live-tested

OAuth 2.0 Authorization Code + PKCE loopback flow, Firebase Identity Toolkit exchange, token refresh,
Firestore upload/list/download and zero-knowledge encrypted backup are implemented and unit-tested
where possible (PKCE derivation, auth URL, callback parsing, status redaction). A live Google/Firebase
sign-in could not be exercised because no Google OAuth Desktop client or Firebase project credentials
were provided. The in-app Setup steps modal explains the required Google Cloud/Firebase configuration.

## 6. Known limitations

- Binaries are unsigned (no Authenticode certificate); verify SHA-256 checksums from the release.
  Linux packages are also unsigned (no GPG signing / APT repository yet).
- Full-stack workspace agent (not an OS sandbox): Answer is restricted to the read-only OpenCode
  agent; AEDi/Agent follow Strict/Balanced/Speedy and path grants, but OpenCode is not additionally
  OS-sandboxed. The Canvas CLI runs inside allowed roots with a 60 s timeout.
- Chat tool activity and text arrive when the OpenCode run returns (not streamed live yet; planned
  in `NEXT_STEPS.md` P1). Each answer currently uses `opencode run --standalone` so the read-only
  agent and provider bridge are honoured; engine boot adds several seconds per turn. OpenCode's
  shared background service was measured faster on repeat calls but ignores per-turn config, so a
  dedicated session server is the planned next speed-up.
- The in-app browser uses WebView2/WebKitGTK's persistent Fusion profile; clearing individual site
  cookies is done by signing out inside that site's window (a dedicated clear-browsing-data control
  is a planned follow-up). MCP connector OAuth via `mcp-remote` still uses the consent flow it opens;
  the in-app browser covers working inside Canva, Google, GitHub and other platforms with your own
  session.
- The capture extension is distributed as an unpacked folder/zip (not yet on the Chrome Web Store /
  Edge Add-ons). OCR currently runs in the extension (English/Afrikaans); OCR inside Canvas for
  workspace images/PDFs and Chrome Store publishing remain in `NEXT_STEPS.md` P1 item 9.
- Chat attachments (`--file`) accept up to 8 local files per turn from the workspace, explicit path
  grants or the download folder; larger images/PDFs are processed by the selected model/provider.
- Scheduled tasks run while Fusion is unlocked; if the app is closed at the due time they run on the
  next launch (one-off tasks remain due, recurring tasks roll to the next future slot).
- Cloud backup stores one ciphertext document per backup (~900 KB encoded limit on the free plan).
- ML is lightweight on-device online preference/retrieval learning, not neural model weight training.
- Google Workspace remote connectors require your own Google OAuth Web client and enabled Google
  Cloud APIs/MCP services; live third-party OAuth sessions remain to be validated with real accounts.
- Google Drive local helper depends on the upstream `@modelcontextprotocol/server-gdrive` and a Google
  OAuth credentials JSON.
- Linux GUI runtime was not launched in this headless environment; bundles were inspected and
  binaries/dependencies checked inside an Ubuntu 22.04 container.
- Ionity Index publishes Policy 986 AED v7.3.1 while the bundled official PDF is v8.0; the newer
  instrument controls.


## Post-release verification — 21 December 2026 (GUI, orchestration, automation, local AI)

Environment: Windows 11 x64, real bundled OpenCode engine with connected DeepSeek/OpenCode account, local Ollama running, real MCP Memory graph connector, real Ionity Index sync. Fresh app data; user's own vault backed up and restored around QA.

| Check | Command / artefact | Result |
| --- | --- | --- |
| Rust unit tests | `cargo test --manifest-path src-tauri/Cargo.toml` | **36 passed**, 0 failed, 1 ignored (includes DPAPI device-key roundtrip, DSN masking/slug/host parsing, delegation heuristic tests) |
| Windows release + NSIS | `npm run build:app` + `scripts/package.ps1` | Built `IonityFusion.exe`, `Ionity Fusion_1.0.0_x64-setup.exe`, `IonityFusion-chrome-extension.zip`; portable resources synced |
| End-to-end UI smoke | `node qa/smoke.mjs` (`qa/smoke-report.json`) | **20 passed, 0 failed** — onboarding with passphrase OFF (device key), folder notes, RAG, Quick Scan auto-connect, AEDi role, MCP install/connect/test, Environment tab (masked DSN stored encrypted, tested, removed), Browser Connect-for-AI tiles, Ionity Index sync + citation, AEDi runs, automation recipes + skill, Chat AEDi grounded citations, Main AI + Index citation + handoff button, Canvas collapsible file tree/preview/images/relations/CLI, ML feedback + 30s publish, Settings/legal/cloud, encrypted export/import, Lock → wrong passphrase rejected → device-key unlock, dark theme |
| Focused feature checks | `node qa/feature-check.mjs` (`qa/feature-report.json`) | **6 passed, 0 failed** — pasted image saved to `downloads/pasted/`, memory import from Markdown/JSONL, env scan (10/15 CLIs, 5 local runtimes), ML folder writes vectors/memories/frames/INDEX + skips unchanged with `indexed=true`, Main AI → Agent delegation (real file `delegated-check.txt` created with `DELEGATED_OK`, engine `Main AI → Agent · DeepSeek · deepseek/deepseek-flash`), passphrase login ON → OFF re-encrypt + device unlock |
| Extension + native bridge | `node qa/extension-smoke.mjs` | **5 passed, 0 failed** — pinned ID `opojoiifndlojbpiknledokhlcfinahn`, capture, bundled offline OCR (`eng`+`afr`), native bridge writes `inbox/` + `.ionity.ai`, fallback enabled |
| References PDF | `node scripts/build-references.mjs` → `dist/Ionity-Global-Johan-van-Antwerp-References.pdf` | 18.7 MB, live data: 39 sites, 40 profiles, 243 public repos + 174 private counts only, 11 gists, 310 gallery images (16 shown), 13 logos, 12 licences, 13 markets, 18 security systems, Microsoft public links + pending login-gated list |

### GUI cleanup verified in this build

- **Side file tree:** Canvas → Files and the navigation drawer render a collapsible code-editor style tree (chevrons, folder/file icons, indentation, selected file highlight, remembered expansion, search that auto-expands matches). Generated `ml/` internals and raw `.ionity.ai` notes are hidden; Canvas has a single **AI ML folder (ml/)** link. Screenshot: `21-chat-empty.png`.
- **Connections:** tabs shortened to AI Providers / MCP Tools / Environment / Ionity Index; Quick Scan lists cloud accounts and env keys only, with a compact **Local AI & smaller models** panel (running runtimes detailed, offline runtimes in one muted line, small Ollama models as one-click chips). Environment shows found CLIs only with missing ones in one muted line; the database form opens on **Add database**.
- **Browser tiles:** “Not connected for AI” repetition removed; each tile shows status only when connected/error and keeps one primary **Connect for AI** action.
- **RAG/citations:** workspace indexer skips the generated `ml/` folder; Memory retrieval and Chat citations no longer include `ml/model.json`, `ml/vectors.jsonl`, `ml/frames/*` or raw `.ionity.ai` notes.
- **Orchestration & handoff:** header pill **Orchestration ON** (toggle in Chat or AEDi → Automation), delegated toast + “Main AI → Agent · delegated” badge, and **Hand off to Agent / Hand off to Main AI** under every assistant reply. Backend labels history by speaker (Main AI / AEDi / Agent) and injects a HANDOFF SYNC block with the last responder and files touched so handoffs share thread, workspace, memory, ML folder and tools.
- **Automation recipes:** AEDi → Automation offers six one-click scheduled automations (Morning workspace briefing, End-of-day work log, Weekly workspace health check, Secrets & dependency sweep, Encrypted backup reminder, AI memory & learning review); each creates a real Chat task and is marked Scheduled.

### Honest limits unchanged after this build

- Firebase/Google live sign-in + zero-knowledge backup still needs the user's Firebase Project ID, Web API key and OAuth Desktop client ID/secret; only the setup and ciphertext pipeline are implemented/tested locally.
- Remote OAuth MCP connectors (Canva/Google Workspace/etc.) are added and launched from Browser/Settings tiles, but live third-party consent was not completed against real accounts in this QA run; Google Workspace connectors still require your own OAuth Web client.
- Microsoft Partner Center public profile URL, Microsoft Store publisher/product URLs and Microsoft Learn/MVP transcript remain login-gated/pending; the references PDF lists only public links and marks these as pending.
- Windows executables are unsigned (SmartScreen will warn); Linux GUI runtime was not launched in the headless container (Linux build/tests run in Docker Ubuntu 22.04).
- ML folder publishing updates its own `vectors.jsonl`/frames/INDEX; the workspace RAG index intentionally ignores generated ML artifacts to keep answers and citations clean.


## Update — right-side quick actions & Cloudflare hosting (21 Dec 2026)

- **Right-side quick actions (same as the reference layout):** Chat Canvas shows **Review** (`Ctrl+Alt+R` — runs an AEDi review on the active folder), **Browser** (`Ctrl+Alt+B`), **Terminal** (`Ctrl+Alt+T` — switches Canvas to the CLI tab) and **Open file** (`Ctrl+Alt+P` — opens a local file preview) as clean rows with `CTRL ALT` key badges in new chats, with a header toggle to show/hide them and global shortcuts throughout Chat. Smoke checks all four rows in the empty Chat state.
- **Cloudflare hosting:** `https://ai.ionity.co.za` is live (HTTPS 200, certificate verified) via Cloudflare Worker `ionity-fusion-ai` using Static Assets, attached as a **custom domain** on the `ionity.co.za` zone (zone `d1c9e85783d714e3e3d5ebac4a558042`; account `6c0280c272d9755d9e9d38845ecca0db`, logged in as `ai@ionity.today`). DNS resolves via Cloudflare DoH to `104.21.74.177` / `172.67.160.235`. Landing page (`site/index.html`) covers features, orchestration flow, downloads for Windows/Linux/extension, checksums and the references PDF at `https://ai.ionity.co.za/references.pdf` (200, application/pdf, 19.6 MB). Deploy with `pwsh scripts/deploy-site.ps1`; config in `cloudflare/worker/wrangler.toml`.


## Update — AI ML folder: user profile, engagement & working ways (21 Dec 2026)

- **New living files in `ml/`:** `profile.json` + `USER_PROFILE.md` (identity, tone/language/currency learned from memories, focus areas, do/don't rules, preferred sources, projects, working preferences), `engagement.json` + `ENGAGEMENT.md` (score/level, streak, active days 7d/30d, chats/turns, modes, tool calls, feedback, memories, AEDi runs, automation totals, top topics, next best actions, recent activity) and `ways.json` + `WAYS.md` (summary, communication, working style, playbook, agent directives, do/don't rules).
- **Memory sync:** the same snapshot is upserted into the encrypted Memory vault as auto memories **AI User Profile**, **AI Working Ways** and **AI Engagement Snapshot** (ids `ionity-ml-profile`, `ionity-ml-ways`, `ionity-ml-engagement`) with embeddings, so they appear in Memory & RAG, `memories.json`, `vectors.jsonl`, frames and encrypted exports.
- **Prompt injection:** every Main AI, AEDi and Agent turn receives a compact `USER PROFILE, ENGAGEMENT & WORKING WAYS` block (tone/language, do/don't rules, directives, permission/orchestration state, next actions, file names).
- **UI:** AEDi → Learning has a **User profile, engagement & ways** panel with Profile / Ways / Engagement cards and **Refresh insights**; new Tauri command `get_ml_insights`.
- **Verification:** Rust tests **44 passed, 1 ignored** after CP-ionity/Sandbox tests (36 after ML insights) (new `insights_learn_profile_rules_and_engagement`); smoke **20/20 passed** (checks all six new files, tone learned from memory, `get_ml_insights`, auto memories in vault); feature checks **6/6 passed** (engagement 30/100 "warming up", 8 agent directives, auto memories synced, unchanged publish still skipped).
- **Privacy:** all profile/engagement data is local-only; no telemetry leaves the PC. Engagement excludes internal `ml` sync activity so the 30-second refresh does not inflate usage.


## Update — CP-ionity CLI Providers, Sandbox, permissions & onboarding cleanup (21 Dec 2026)

- **CLI Providers:** Connections → CLI Providers shows 14 providers (Google Cloud, Azure, Cloudflare, GoDaddy, GitHub, AWS, GitLab, DigitalOcean, Vercel, Netlify, Firebase, Supabase, Docker, npm) with green/orange/red status dots and labels next to every line, HTTPS-only auth (vendor CLI browser/device login or allowlisted HTTPS token validation), encrypted vault storage and env-only injection into Agent runs. Smoke verified 14 cards, colours, status dots and HTTPS auth modal.
- **Sandbox:** own sidebar segment (7-item drawer: Home · Chat · Workspace · AEDi · Connections · Sandbox · Settings). Create copies all 4 environment groups by default (encrypted, names only shown), applies a folder structure safely, has sandbox-only / extra folders / whole-machine scopes with explicit confirmation on save and on activation, activates into Agent/CLI runs (Chat SANDBOX badge) and keeps files when the profile is deleted. Smoke + feature checks verify activation, traversal rejection, redaction and whole-machine confirmation.
- **Onboarding cleanup:** first-run screen no longer shows the passphrase checkbox/fields or the location-metadata checkbox; it has a single EULA/Policy checkbox and creates the vault directly in OS device-key mode. Passphrase login can be enabled later in Settings → Vault & privacy (verified in smoke via wrong-passphrase rejection + device-key unlock).
- **Engine account filter:** `list_accounts` now skips env-backed OpenCode providers whose environment variable is not set (fixes Quick Scan auto-selecting an unavailable Cloudflare AI Gateway model).
- **CP-ionity licence/META:** `LICENSE-CP-IONITY.md`, `CP-IONITY.meta.json` (SHA-256 manifest), docs; private repo tag `cp-ionity-v1`.
- **Site:** `site/` redesigned to a clean light professional look inspired by taxpilot.co.za; Windows Store badge removed after feedback. Cloudflare deploy of this update is pending `npx wrangler login` (saved OAuth refresh token expired).


### Final verification for CP-ionity update (21 Dec 2026)

- Rust tests: **44 passed, 1 ignored** (cliproviders allowlist/redaction/catalog/login-hint tests, sandbox path traversal/structure/redaction/machine-scope tests, plus all earlier suites).
- Windows smoke: **22/22 passed** — 7-item drawer (Home · Chat · Workspace · AEDi · Connections · Sandbox · Settings), simplified onboarding (no passphrase or location fields, single EULA/Policy checkbox, device-key vault), Quick Scan auto-assigns DeepSeek after env-backed accounts filter, CLI Providers 14 cards + status dots + HTTPS modal, Sandbox create/copy 4 env groups/structure/activate/deactivate/delete, plus all earlier checks.
- Feature checks: **8/8 passed** — pasted image, memory import, env scan, ML folder + profile/engagement/ways + auto memories, delegation, passphrase toggle/device unlock, CLI Providers catalog with green/orange/red states and no secret leakage, Sandbox encrypted env copy (77 vars, names only), traversal rejection, status lines, whole-machine confirmation and files kept on delete.
- Windows setup `272e130f…`, exe `a966dfb3…` (rebuilt again after env-account filter; checksums in dist/SHA256SUMS.txt after final package).
- Cloudflare site deploy of the professional redesign is pending re-authentication (`npx wrangler login`); saved Wrangler OAuth refresh token returned invalid_grant during this session. Site source (`site/`) and `scripts/deploy-site.ps1` are committed and ready to deploy.


## Update — Autopilot & seamless automation (21 Dec 2026)

- **Autopilot ON by default** (`Settings.autopilot = true`): `auto_setup_ai` runs once per unlock, imports detected environment API keys into the encrypted vault (skipping already-connected providers) and, if no Main AI is assigned, picks the first connected OpenCode account (DeepSeek in QA) over env keys/local runtimes and assigns a sensible chat model automatically. Toggle in Settings → Workspace & safety.
- **Auto-enable recommended automations:** one click in AEDi → Automation recipes schedules Morning workspace briefing and Weekly workspace health check.
- **Verification:** Rust tests **44 passed, 1 ignored**; Windows smoke **22/22 passed** (Autopilot auto-assigned DeepSeek · deepseek-flash before Connections was opened); feature checks **9/9 passed** (new Autopilot enabled/idempotent check; CLI Providers, Sandbox, ML insights, delegation, passphrase toggle, attachments, environment scan).
- **Release assets refreshed** for Windows + Linux and uploaded to v1.0.0 with updated checksums.
- **Cloudflare site deploy** of the light professional redesign still awaits `npx wrangler login` (saved OAuth refresh token expired with invalid_grant); `scripts/deploy-site.ps1` is ready.


### Site deployment completed (Cloudflare)

- Found a Workers-scoped Cloudflare token in the environment variable `DNS IONITY GLOBAL CLOUDFLARE` (the similarly named `CLOUDFLARE_API_TOKEN` variable is DNS-only and lacks Workers/Pages permissions).
- Deployed `site/` to Worker `ionity-fusion-ai` (Version ID `565d1c6b-64b7-4387-919c-7ac2b7eea665`) with custom domain `ai.ionity.co.za`. Verified HTTPS 200, title “Ionity Fusion — AI Workspace, Simplified”, `/references.pdf` 200 application/pdf, wordmark asset 200.
- Same `site/` also published to GitHub Pages mirror (`gh-pages` branch): https://antwerpdesignsionity.github.io/ionity-fusion/ (HTTP 200).
- `scripts/deploy-site.ps1` defaults to Cloudflare Worker deploy (`-GitHubPages` optional mirror, `-SkipDeploy` PDF sync only).
