# Ionity Fusion 1.0.0 — Agentic release

**Windows x64 · 20 December 2026 · Legal pack IF-LEGAL-2026.1 · Policy 986 AED · Licence AED 900**

The software of 2027: a native-AI desktop workspace for Windows and Linux where every folder carries
an append-only `.ionity.ai` memory, AEDi acts as the agentic runtime, and Main AI orchestrates.

## Capture extension, offline OCR, native bridge & OpenCode attachments (revision 4, 20 December 2026)

- **Chrome / Edge Capture extension (`IonityFusion-chrome-extension.zip`):** Manifest V3 side panel
  with page/selection/visible-tab capture, on-demand offline Tesseract.js OCR (`eng` + `afr` bundled,
  no remote code) and a right-click "Send selection to Ionity Fusion" action. Pinned extension ID;
  load unpacked on Chrome, Edge or Brave.
- **Native messaging bridge (`IonityFusion.exe --native-bridge`):** framed JSON on stdin/stdout, no
  open port. Captures are written to `<active workspace>/inbox/` as Markdown + screenshot and logged
  as a `capture` entry in the root `.ionity.ai`. The Windows installer registers the host for
  Chrome/Edge/Chromium/Brave; `scripts/install-native-host.ps1` / `.sh` cover portable/Linux setups.
- **Chat attachments:** attach up to 8 local files per turn; paths are validated against the
  workspace, grants and downloads, passed to the OpenCode engine with its native `--file` flag, and
  shown as clickable Canvas chips on the message.
- **OpenCode coverage documented:** README now lists which OpenCode engine functions Fusion exposes
  and which upstream CLI surfaces (TUI/ACP/machine/pair/share/plugin manager) are intentionally not
  copied into the branded UI — the full engine binary remains in `resources/opencode/`.
- **Fixes from live testing:** bridge detects Chrome's extension-origin argument; extension requests
  `<all_urls>` host access for `captureVisibleTab` + scripting; in-app browser opens on a background
  thread so the UI returns immediately.

## Chat, projects, scheduler, browser & logos update (revision 3, 20 December 2026)

- **Chat Projects:** create projects with a name, description and custom instructions; filter chats
  by project, move conversations between projects, and prepend project instructions to every reply
  and scheduled task in that project.
- **Tasks, reminders & scheduling:** a Tasks panel adds reminders and scheduled AEDi prompts
  (once / daily / weekly) with project assignment and Run now. While Fusion is unlocked, the app
  scheduler claims due tasks atomically, runs prompts on the OpenCode engine (read-only Answer agent),
  saves the result as a new chat in the task's project and logs it to `.ionity.ai`.
- **In-app Browser:** Tauri WebView windows with Fusion's persistent cookie/session profile, launched
  from the title bar, Chat header or navigation drawer. Quick-launch tiles for Canva, Figma, Gmail,
  Google Drive, Google Calendar, Google Docs, GitHub, Slack, Notion, Linear, Stripe and Supabase plus
  any URL.
- **Official integration logos:** bundled brand marks on the connector catalog, installed connector
  cards and In-app Browser tiles (`docs/INTEGRATION_LOGOS.md`).
- **Compact AEDi runs:** run cards stay collapsed with a short summary and a **View report** link
  that opens the full report in a modal.
- **Speed:** Answer turns no longer start MCP connectors; AEDi/Agent attach only enabled connectors
  that are online. The composer shows elapsed time while a turn runs.

## UX & engine update (revision 2, 20 December 2026)

- **Full-bleed Chat:** navigation is now an edge-sliding drawer (a slim left-edge MENU tab takes no
  layout width), conversations moved into a small popover, and non-essential header badges/logos
  were removed so Chat fills the window.
- **Whole Chat on the OpenCode engine:** Answer, AEDi and Agent modes all run through the bundled
  OpenCode engine and emit structured tool activity. Answer uses a read-only agent (read/glob/grep/
  list/webfetch); AEDi and Agent use the full workspace agent with MCP connectors, local CLI and the
  Strict/Balanced/Speedy permission modes. Other provider connections are bridged into the engine.
- **Chat Canvas:** docked Files, Images, Relations and CLI tabs. Tool chips and local citations open
  previews (text, code, Markdown, HTML `.ionity.ai`, images, PDF/binary hand-off) with the absolute
  local path, copy, reveal and open actions. The Relations graph connects workspace, folders, folder
  notes, files, memories and chat-used files. The CLI tab runs local commands (60 s timeout, logged
  to `.ionity.ai`) and can open a system terminal.
- **Expanded connectors:** Canva, Slack, Figma and Atlassian official remote MCP servers, plus nine
  official Google Workspace remote servers — Gmail, Drive, Calendar, Docs, Sheets, Tasks, Chat,
  Slides and Contacts (People API) — with static Google OAuth Web client setup (fixed callback
  ports 45101–45109). See `docs/CONNECTORS.md`.
- **Linux build:** `scripts/build-opencode.sh`, `scripts/bootstrap.sh` and
  `.github/workflows/release-linux.yml` build `IonityFusion-linux-x64`, `.deb` and `.AppImage` from
  the same source.

## Highlights

- **AEDi agent layer** — separate AEDi model (or inherit Main AI), built-in sub-agents (Code Reviewer,
  Debugger, QA Tester, Security Reviewer, Librarian), structured runs (`Run review`, `Debug pass`,
  `Enrich folder`), run history, opt-in post-index automation with an hourly budget, and Chat modes
  **Answer / AEDi / Agent**.
- **Connections hub** — spring-loaded Quick Scan of this PC: OpenCode connected accounts (DeepSeek,
  GitHub Copilot, Google AI Ultra plan, OpenCode, Claude…), environment keys, Ollama and LM Studio;
  automatic first connection as Main AI; native **Anthropic Claude**, **Google Gemini**,
  OpenAI-compatible, Ollama and OpenCode-account gateway adapters; multiple keys per provider;
  role assignment, model refresh and Test buttons.
- **MCP Tools** — official remote connectors with browser OAuth via `mcp-remote` (GitHub official
  remote, Notion, Linear, Sentry, Stripe, Supabase, custom remote URL), Local folder/Drive full
  permission, Google Drive helper, plus the original catalog (Filesystem, Memory graph, Sequential
  thinking, GitHub PAT, Brave Search, Slack, Everything, custom). **Test** performs a real
  `initialize` → `tools/list` → read-only `tools/call` check. Connector caches and OAuth sessions
  live in the configurable download folder.
- **Ionity Index built in** — snapshot sync from `index.ionity.co.za` into the encrypted vault,
  automatic `[I]` citations with required Policy 986 AED attribution, live `/api/rag` search, and
  legal snapshot `IONITY-INDEX-SOURCES.md`.
- **2027-ready integrity** — SHA-256 manifests for the vault, vector index, Ionity Index snapshot and
  every `.ionity.ai` hash chain in the active workspace (Vault & privacy).
- **Online ML pipeline** — Helpful / Not helpful feedback tunes RAG weights and boosts in real time,
  writes stripped secret-free examples to `<app data>/ml/{dataset.jsonl,model.json,preferences.json}`,
  and maintains a separate “AEDi learning profile” memory. AEDi → Learning shows all artifacts.
- **Agent access & permissions** — Strict / Balanced (default, asks before critical tool-using runs) /
  Speedy modes; grant any drive or folder Read or Read+write; optional logged read-only access to
  downloads/cache for agent runs.
- **Google Sign-In + Firebase free-tier cloud backup** — OAuth 2.0 Authorization Code + PKCE in the
  system browser, Firebase Identity Toolkit sign-in (Spark plan, no VM), Firestore storage of locally
  encrypted `.ionityvault` bundles only (zero-knowledge ciphertext), download for restore.
- **Calmer UI** — 6-item sidebar (Home, Chat, Workspace, AEDi, Connections, Settings), gear shortcut
  in the title bar, tabbed hubs, setup-guide popups, compact spacing, branded opening page with
  official Ionity wordmark and official ecosystem links.

## Fixes & polish

- Workspace preview no longer blanks when opening `.ionity.ai` in the note viewer.
- Note viewer duplicate close button removed.
- Built-in skills show friendly titles; connector cards show friendly names while config keys stay slugs.
- Settings and navigation reorganised to remove clutter; legacy Settings page removed.
- Ionity Index context is only injected for relevant Ionity questions (no pollution of code Q&A).

## Install

1. Run `Ionity Fusion_1.0.0_x64-setup.exe` (per-user, no admin prompt). Accept the EULA + Policy 986 AED
   + Licence AED 900 legal pack.
2. Create your vault passphrase.
3. Open **Connections** — Quick Scan connects the best account on this PC as Main AI automatically;
   adjust AEDi's model or add API keys/providers as needed.
4. Open a folder and start chatting or run AEDi.

## Notes

- Binaries are not code-signed in this release. Verify `SHA256SUMS.txt` from the release assets.
- Google Sign-In requires your own Google OAuth Desktop client + Firebase project configuration (the
  in-app Setup steps walk through it); it is optional.
- MCP remote OAuth connectors depend on their upstream services and the `mcp-remote` package; leave the
  header blank for browser OAuth or provide a token header where supported.
- Local concept-hash vectors work offline everywhere; choose Ollama embeddings in Connections for
  neural embeddings.
- Agent pipeline runs are advisory; only Chat → Agent executes edits, under the permission mode.

**Source:** https://github.com/AntwerpDesignsIonity/ionity-fusion (MIT for original code; Ionity marks
and materials Policy 986 AED / Licence AED 900). Engine fork: https://github.com/AntwerpDesignsIonity/opencode.
Brand/legal reference: https://index.ionity.co.za.


---

## Post-release update — delegation, local/small AI, optional login, environment & references

This build extends the v1.0.0 assets on the same tag. Highlights:

- **Main AI delegates workloads to the Agent (secondary AI).** Answer-mode requests containing hands-on work verbs (`create`, `build`, `fix`, `edit`, `run`, `test`, `connect`, `index`…) are routed by the backend to the Agent using the AEDi/secondary role model (falls back to Main AI). The reply carries a “Main AI → Agent · delegated” badge. Controlled by `Settings.auto_delegate` (default ON) in Settings → Agent.
- **Local AI & smaller models.** Connections → AI Providers includes a Local AI panel scanning Ollama, LM Studio, llama.cpp (`llama-server`), vLLM and Jan; one-click assign to Main AI/AEDi/Agent. Ollama small-model pull (`llama3.2:1b`, `qwen2.5:1.5b`, `gemma3:1b`, `phi4-mini`, `smollm2:360m` + any tag) runs locally via the Ollama CLI. New presets: llama.cpp, vLLM, Jan, Local OpenAI-compatible.
- **Passphrase login OFF by default.** New vaults use a random 256-bit key wrapped by Windows DPAPI (0600 key file fallback on Linux). Optional passphrase can be enabled/disabled in Settings → Vault & privacy. Manual Lock screen offers “Unlock with this PC’s device key” and a passphrase fallback. Vault encryption stays AES-256-GCM.
- **Folders optional.** Agent/AEDi run in Fusion’s download/chat folder when no workspace is open; Canvas works from downloads, pasted images, captures and chat artifacts; the sidebar workspace card is compact and optional with a searchable folder tree.
- **Chat paste + permission prompt.** Text paste inserts at the cursor; clipboard images are saved to `<download>/pasted/` and attached via `--file`. External-directory denials surface a Chat prompt to grant read access and retry.
- **Environment tab.** CLIs on PATH, masked env API keys (import to vault), local AI runtimes, env files, and encrypted DB profiles (PostgreSQL, MySQL, MSSQL, MongoDB, Redis, SQLite) with Test/Toggle/Edit/Delete. DSNs are never displayed raw or logged and are injected into Agent runs only as env vars.
- **AI-owned ML folder every 30s.** `<workspace>/ml/` (or app-data `ml/`) publishes and indexes `vectors.jsonl`, `vectors.json`, `memories.json`, `frames/*.json+.md`, `dataset.jsonl`, `model.json`, `preferences.json`, `README.md`, `INDEX.json`; prompts remind the AI it may use the folder. AEDi → Learning has a manual publish button and status.
- **Memory → Import files** for Markdown/text/JSON/JSONL/CSV.
- **In-app Browser → Connect for AI** on every platform tile: adds + starts the platform’s MCP connector (OAuth opens automatically), prompts for Google Workspace OAuth client ID/secret when required, and opens the platform to sign in.
- **Custom Ionity icons** in the primary shell and **edge MENU tab glare** (animated gradient, glow and sweep).
- **SOLID UNSEEN references PDF:** `dist/Ionity-Global-Johan-van-Antwerp-References.pdf`, built live from the Ionity Index API by `scripts/build-references.mjs` (39 sites, 40 profiles, 243 public repos + 174 private counts only, 11 gists, 310 gallery images, 13 logos, 12 licences, 13 markets, 18 security systems, Microsoft section with public links and login-gated pending items).


### GUI & orchestration update

- **Collapsible file tree** in Canvas → Files and the navigation drawer: folder chevrons, icons, indentation, selected highlight, remembered expansion, search auto-expand; clean project-only view (no raw `.ionity.ai` notes or generated `ml/` internals; single “AI ML folder (ml/)” link).
- **Main AI ↔ Agent handoff sync**: shared thread/workspace/memory/ML context, mode-labelled history and HANDOFF SYNC prompt block, delegated toast + badge, per-reply **Hand off to Agent / Hand off to Main AI** action, and an **Orchestration ON/OFF** pill in Chat; orchestration is ON by default.
- **Automation recipes**: six one-click scheduled automations in AEDi → Automation (daily briefing, end-of-day work log, weekly health check, secrets/dependency sweep, encrypted backup reminder, AI memory review) stored as Chat tasks with schedule status.
- RAG index skips the generated `ml/` folder so learned weights/JSONL dumps never pollute citations; skipped ML publishes report `indexed=true`.


### Right-side quick actions + Cloudflare hosting

- **Right-side quick actions** in Chat Canvas (same layout as the desktop reference): Review (`Ctrl+Alt+R`, runs an AEDi review), Browser (`Ctrl+Alt+B`), Terminal (`Ctrl+Alt+T`, opens the Canvas CLI tab) and Open file (`Ctrl+Alt+P`, previews a file). Shown in new chats and via the quick-actions toggle in the Canvas header; shortcuts work throughout Chat.
- **Hosted at `https://ai.ionity.co.za`:** static landing/download/references portal (`site/`) deployed to Cloudflare Worker Static Assets with custom domain on `ionity.co.za`; deploy with `pwsh scripts/deploy-site.ps1`.


### AI ML folder — user profile, engagement & working ways

- New living files in `ml/`: `profile.json` + `USER_PROFILE.md`, `engagement.json` + `ENGAGEMENT.md`, `ways.json` + `WAYS.md` (auto-refreshed with the ML folder).
- Auto-synced memories in the encrypted vault: **AI User Profile**, **AI Working Ways**, **AI Engagement Snapshot** (embedded, searchable in Memory & RAG, exported with the vault).
- Every Main AI / AEDi / Agent prompt now receives a compact profile + ways + engagement block, so tone, language, currency, do/don't rules, permission mode, orchestration and automation state stay in sync.
- AEDi → Learning shows the new **User profile, engagement & ways** panel; `get_ml_insights` command added.
- Rust tests: 36 passed, 1 ignored (new insights test); smoke 20/20, feature checks 6/6.


### CP-ionity — CLI Providers, Sandbox & permissions

- **Connections → CLI Providers:** 14 providers (Google Cloud, Azure, Cloudflare, GoDaddy, GitHub, AWS, GitLab, DigitalOcean, Vercel, Netlify, Firebase, Supabase, Docker, npm) with HTTPS-only auth, vendor CLI browser/device login where available, allowlisted HTTPS token validation if not, encrypted vault storage, env-only injection into Agent runs and green/orange/red status dots next to every line.
- **Sandbox sidebar item:** Copy all environments (default ON, per-group optional), folder-structure builder (presets + path editor + preview), scope selector (Sandbox only / extra folders / whole machine with explicit red confirmations), activation with Chat SANDBOX badge, encrypted snapshot stored in the vault, values never shown raw.
- **CP-ionity licence & META stamp:** `LICENSE-CP-IONITY.md`, `CP-IONITY.meta.json`, `scripts/cp-ionity-stamp.mjs`, `docs/CLI_PROVIDERS.md`, `docs/SANDBOX.md`; private repo tag `cp-ionity-v1`.
- **Professional site redesign at ai.ionity.co.za** in the clean light style of taxpilot.co.za.

- Final QA for this update: **44 Rust tests passed (1 ignored), Windows smoke 22/22, feature checks 8/8**. Cloudflare deploy of the redesigned site awaits `npx wrangler login`.


### Autopilot & seamless automation

- **Autopilot enabled by default:** `auto_setup_ai` runs once per unlock, imports detected environment API keys into the encrypted vault and auto-assigns Main AI from the best available source (OpenCode account > env key > local runtime) with a sensible chat model. Toggle: Settings → Workspace & safety.
- **Auto-enable recommended automations:** one click schedules Morning workspace briefing and Weekly workspace health check in AEDi → Automation.
- **Simpler onboarding:** removed passphrase/location fields; one EULA/Policy checkbox and a single Create vault button.
- **Full CP-ionity update:** CLI Providers with green/orange/red status lines, Sandbox segment, permissions and CP-ionity licence/META stamp.

- **Final QA (Autopilot build):** 44 Rust tests passed (1 ignored), Windows smoke 22/22, feature checks 9/9; refreshed Windows + Linux assets uploaded to v1.0.0.

- **Site deployment completed:** Cloudflare Worker `ionity-fusion-ai` updated with the TaxPilot-style light site; https://ai.ionity.co.za verified HTTP 200 with `/references.pdf` 200. GitHub Pages mirror also published at https://antwerpdesignsionity.github.io/ionity-fusion/.
