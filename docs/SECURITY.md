# Ionity Fusion — Security & Privacy Notes

This document describes the security controls implemented in Ionity Fusion 1.0.0 and the honest
boundaries of each. It is engineering documentation, not a certification or legal advice.

## Data at rest

| Data | Location | Protection |
| --- | --- | --- |
| Memories, chunks/vectors, indexed-file metadata, chats, activity, MCP command/env secrets, LLM API key | `<app data>/fusion.vault` (`%APPDATA%\com.ionity.fusion\`) | AES-256-GCM authenticated encryption; Argon2id-derived 256-bit key (19 MiB, t=2, p=1, 16-byte random salt); fresh 96-bit random nonce per save; AAD `ionity-vault/1`; derived key zeroized on lock/exit |
| Preferences, device/client IDs, recent workspaces, geolocation consent + last coarse location | `<app data>/settings.json` | Plaintext JSON; contains **no** API keys, tokens, memories or chat content |
| `.ionity.ai` folder logs | Workspace folders | Plain HTML by design (user-owned, portable). May contain work summaries and opt-in coarse location metadata — review before sharing a folder |
| Custom skills | `<app data>/skills/<id>/` | Plaintext text files on the local disk (like OpenCode/Claude skills) |
| Encrypted exports | User-chosen `.ionityvault` path | AES-256-GCM with a fresh salt and key derived from the export passphrase (Argon2id) |
| Built-in skills, legal pack, brand art, `opencode.exe` | Install resources | Read-only app resources |

The passphrase is never written to disk, sent to Ionity, or included in logs. There is no recovery
mechanism: losing the passphrase makes the vault unrecoverable.

## Secrets handling

- API keys are entered in Settings, sent over Tauri IPC to the Rust backend, and stored only inside
  the encrypted vault. They are never echoed back to the UI (`has_api_key` boolean only) and never
  written into `.ionity.ai` entries, activity details or exports.
- Connector environment values (e.g. GitHub/Slack tokens) live in the vault; the Connectors UI
  displays only command lines and tool names. Exports drop `mcp_instances` and `secrets`.
- Chat (all modes) executes through the bundled OpenCode engine. OpenCode-connected accounts stay
  native (tokens are never copied). For other provider connections, Fusion injects a per-turn
  provider definition into `OPENCODE_CONFIG_CONTENT` (passed to the child process via environment,
  never written to plaintext settings or `.ionity.ai`); Anthropic/Gemini/OpenAI-compatible keys are
  held only for that process lifetime.
- MCP connector secrets and OAuth sessions: env values are encrypted in the vault; remote OAuth
  tokens remain in the download folder's `mcp-auth/` cache (`MCP_REMOTE_CONFIG_DIR`), which is not
  exported. Google Workspace connectors pass client secrets as environment-variable placeholders
  rather than literal CLI arguments.
- Chat system prompts explicitly instruct the model not to print secrets; this is defence in depth,
  not a guarantee — do not put secrets in prompts or `.ionity.ai` notes.

## Network egress

| Destination | When | Data sent |
| --- | --- | --- |
| Configured chat provider (via the bundled OpenCode engine) | User sends a chat message in any Chat mode (Answer, AEDi, Agent) or tests a role | Prompt with system guidance, retrieved Fusion context, recent chat history, user message, workspace tool results, model name and provider credential per OpenCode/provider behaviour |
| Remote MCP servers (GitHub, Canva, Slack, Figma, Atlassian, Notion, Linear, Sentry, Stripe, Supabase, Google Workspace, custom URL) | User connects a remote connector or the agent calls its tools | OAuth metadata/tokens and MCP tool requests/responses through `mcp-remote`; Google Workspace requests go to Google's official `*mcp.googleapis.com` / `people.googleapis.com` endpoints |
| Configured Ollama embeddings (`/api/embeddings`) | Indexing/search when embedding engine is `ollama` | Model name and chunk/query text |
| `https://ipwho.is/` | Only after explicit consent, on onboarding (if opted in) or Refresh location | Standard HTTPS request (public IP visible to the service); no app identifiers beyond the User-Agent `IonityFusion/1.0` |
| npm registry (via `npx -y`) | First connect of an MCP connector | Package name and normal npm client metadata |
| Streamed HTTP from the configured provider inside OpenCode agent runs | Agent mode | Workspace context, prompt and tool results per OpenCode/provider behaviour |

There is **no Ionity telemetry endpoint** and no analytics SDK in the app.

### No-network mode (opt-in, backend-enforced)

Settings → Vault & privacy → **No-network mode** (default OFF, `settings.no_network_mode`). When ON:

- `send_chat` rejects non-local model routes before persisting the user message; `opencode::run_chat_streaming`, `run_chat`, `run_model_prompt`, `run_agent`, `providers::chat_with_resolved` and `missions::mission_spawn` enforce the same gate. Local routes are Ollama, LM Studio, llama.cpp, vLLM, Jan, `auth_kind = "local"`, or a localhost base URL; OpenCode accounts and cloud API keys are refused.
- `update_preferences` clears and then refuses re-enabling `share_ml_telemetry`, `auto_connect_mcp`, `geo_consent` and `autopilot` while no-network mode is ON.
- Folder memory, local RAG/vectors, vault, AI Nest local writes, editor, terminal, Scope, Dropzone and Ionity-Neuro-Technology INT planning keep working.
- This is an application-level guard, not a firewall. For a hard guarantee block outbound traffic for `ionity-fusion.exe` at the OS firewall and use local model runtimes only; full steps are on `https://ai.ionity.co.za/trust.html`.
- In the CLI, `fusion run --local` uses the deterministic offline workspace analyst, `fusion plan` is local unless `--remote` is passed, and `POST /v1/fim` only accepts local endpoints (non-local hosts return HTTP 400).

### Security contact & PGP

- RFC 9116 metadata: `https://ai.ionity.co.za/.well-known/security.txt` (mirrored at `/security.txt`); detached signature at `/.well-known/security.txt.asc`.
- Contact: `ai@ionity.today`; PGP public key: `https://ai.ionity.co.za/assets/ionity-security-pgp.asc`; fingerprint `71D154DB203EABE715579A2EAE8092DC78326CBA`.
- The private key and passphrase are kept **outside the repository** (in `../.secrets/security-pgp/` on the build workstation). Never commit them; move them to an offline vault/password manager.

## Agentic update (providers, AEDi, Ionity Index)

- **Provider credentials** (Anthropic, Google Gemini, OpenAI-compatible, etc.) live only in the encrypted vault.
  Quick Scan reads environment variables in the Rust backend and returns masked hints to the UI; raw values are
  never sent to the frontend. OpenCode connected-account OAuth tokens remain in OpenCode's own store and are never
  copied into Fusion; those models are called through the bundled OpenCode engine in an empty sandbox folder with a
  skills-only config.
- **CLI session files** (Claude Code, Codex, Gemini CLI, gcloud ADC) are only detected for informational notes;
  browser credential stores are never read.
- **AEDi runs** are advisory: sub-agents receive workspace excerpts, folder note summaries and relevant memories, and
  cannot edit files. Every run is logged to the encrypted run history and the append-only `.ionity.ai` chain. Hourly
  run budgets cap spend. Auto-enrich/auto-review are opt-in.
- **Ionity Index** is read-only public data over HTTPS; Fusion never embeds the Index website or executes its
  scripts, and never sends user memories or keys to Index. The backend fetches public Markdown/JSON feeds into the
  encrypted vault, preserving the required attribution. If Index is unreachable, chat continues without `[I]`
  context.
- **Integrity report** computes SHA-256 manifests locally (vault file, vector index, Ionity Index snapshot, every
  active-workspace `.ionity.ai` chain) and is read-only.
- **Exports** exclude secrets, provider connections, role assignments and connector instances; only memories, indexed
  chunks, chats, activity, custom skills and the Ionity Index snapshot are bundled.

## Application hardening

- **Content Security Policy:** `default-src 'self'`; scripts only from self; connections restricted
  to Tauri IPC plus the local dev server entries; images limited to self/data/blob; frames limited to
  self/data/blob. No remote fonts or CDNs — Inter and JetBrains Mono are bundled.
- **Rendered content:** AI markdown is sanitized with DOMPurify (no scripts, iframes, forms, event
  handlers or inline styles). `.ionity.ai` and HTML `.ai` files render inside
  `<iframe sandbox="">`, which blocks scripts and same-origin access.
- **File access:** workspace previews are limited to the active workspace after canonicalization;
  traversal (`..`, absolute/prefix paths) is rejected; previews are capped (2 MB read / ~400 KB
  shown) and binary files are refused. Canvas previews (`read_local_file`) and local CLI working
  directories (`run_local_cli`, `open_terminal`) are restricted to the active workspace, explicit
  path grants and Fusion's downloads folder after canonicalization. The CLI has a 60 s timeout and
  output cap, and every command/exit code is appended to `.ionity.ai`.
- **Read-only Answer mode:** the OpenCode custom agent `fusion-answer` starts with deny-all
  permissions and allows only `read`, `glob`, `grep`, `list` and `webfetch`. AEDi/Agent tool use is
  governed by Strict / Balanced / Speedy. This is engine-level policy, not an OS sandbox.
- **HTML escaping:** every dynamic value in `.ionity.ai` HTML is escaped; embedded JSON escapes `<`
  to prevent script breakout.
- **Append-only integrity:** SHA-256 chained entries detect manual edits; the backend refuses to
  append to a broken chain. This is tamper-evident, not tamper-proof — anyone with write access can
  delete the whole file; backups in your VCS/backups are still advisable.
- **Atomic writes:** settings, vault and notes are written via temp file + staged replacement, with
  the previous file restored if replacement fails.
- **Agent safety:** OpenCode tool auto-approval (`--auto`) is off by default; enabling it requires an
  explicit Settings toggle and shows a persistent warning.
- **Unlock throttling:** none beyond Argon2id cost (~19 MiB, 2 passes per attempt). Use a strong
  passphrase; the local vault file is not exposed to the network.
- **Installer registry changes:** per-user (HKCU) OpenWith ProgID for `.ai`/`.ionity.ai`, folder
  context-menu verbs, and App Paths. The uninstaller removes them. The default `.ai` handler is not
  hijacked.
- **Uninstall app data:** Tauri's uninstaller offers to delete `%APPDATA%\com.ionity.fusion`
  (vault included) when "Delete app data" is selected. Workspace folders and their `.ionity.ai`
  files are never deleted.

## ai.ionity roadmap.ionity + auto-added Ionity tooling

- **Top-level `roadmap.ionity`:** JSON roadmap at the workspace root (never inside `.Ionity Fusion/AEDi`). It contains phases, status, notes, tags and a random `workspace_key` (`ws_` + 28 hex chars). It does not contain vault secrets.
- **Server push/recall:** `fusion roadmap --push`, the app's `roadmap_push` command or MCP `roadmap_push`/`roadmap_append` send only roadmap items, the folder display name, workspace_key and timestamps to `https://ai.ionity.co.za/api/roadmap/push` (Cloudflare KV binding `ROADMAP_KV`, key prefix `roadmap:v1:`). File contents, prompts, chats and full local paths are never sent. `roadmap_recall` / `GET /api/roadmap/recall?key=...` returns the stored roadmap; the workspace_key is a bearer-like capability for that roadmap (do not publish it if the roadmap is private). Set the Worker secret `ROADMAP_MCP_TOKEN` to require `Authorization: Bearer <token>` on `/api/roadmap/mcp` if you need an extra gate.
- **Auto-added Ionity connectors:** on first unlock (`ionity_tooling_seeded` one-time flag) Fusion installs Ionity Index, SEOPilot, PDFPilot, Scraper, Sky AIOS, IONITY NFT, Scope, TaxPilot and ai.ionity Roadmap + INT. Ionity Index, Roadmap/INT and the hub endpoints that accept anonymous initialization auto-connect. Scope (`https://scope.ionity.co.za/mcp`) and TaxPilot (`https://mcp.ionity.co.za/taxpilot/mcp`) return `401` to anonymous clients and require a signed-in Google/Firebase ID token or Ionity `mpk_` API key supplied as an Authorization header; those two stay installed and enabled but are not auto-connected. Tokens pasted into the header field are stored encrypted in the vault and passed to the local `mcp-remote` child process only.
- **No-network mode:** MCP auto-connect is disabled when no-network mode is ON, so seeded remote connectors are not started. Local stdio connectors and local INT planning (`fusion plan`/`fusion int` default, local `fusion serve`) keep working.

## First-login Terms & AI/privacy acceptance

- Every local profile (name entry or Google sign-in) must accept the Terms & Conditions once per profile before entering Fusion (`fusion.terms.<profile>` in local storage stores `{version, acceptedAt}`; `IF-AI-TERMS-2026.1`). A new version prompts again. Full text: `src-tauri/resources/legal/AI-AND-PRIVACY-TERMS.md`, also listed in the in-app legal pack as `ai-terms`.
- The accepted terms cover AI accuracy limits (outputs can be wrong, not professional advice), user responsibility and indemnity, limitation of liability, local/shared data, Fusion caches, relation graphs and browser cookies/session data; POPIA and GDPR/PDPR rights and the DPO contact `ai@ionity.today`. Third-party AI providers, MCP servers and websites remain governed by their own terms.
- The personalised "Ask AEDi about Ionity Fusion" suggestion sends only local setup facts the app already holds and the user has consented to use (profile name, hostname/OS/locale/timezone, workspace counts, memory/chunk/chat counts, connector counts, provider route, no-network and location-consent flags, cookie-enabled boolean). Users can inspect and erase memories/data in Workspace → Memory & RAG and Vault & privacy.

## Notifications, AI status and self-update

- **Top-right status bell:** blue = idle, green = working, orange = waiting for the AI response, red = needs attention (error or external-folder permission needed). The panel keeps recent AI notices and system/update messages. Chat publishes state to the bell via the local `fusion:ai-status` window event; nothing is sent to Ionity.
- **Windows toasts:** `notify_desktop` shows a native Windows toast (best-effort, via PowerShell WinRT); Chat toasts when a request is still waiting after ~3.5s while Fusion is in the background and when a reply/error arrives while the window is unfocused.
- **Auto-update:** `check_for_updates` runs on unlock and every 6 hours. It checks the private repo first (`IONITY_UPDATE_REPO`, default `AntwerpDesignsIonity/ionity-fusion-private`) with a GitHub read token from `IONITY_UPDATE_TOKEN`, `GITHUB_TOKEN`, `GH_TOKEN` or `<app-data>/update-token.txt` (the bell panel can save this token locally), then falls back to the public mirror `AntwerpDesignsIonity/ionity-fusion`. `download_update` accepts only GitHub release URLs and saves into `<app-data>/updates/`; `install_update` only launches an `.exe` from that folder. No token is logged or sent anywhere except GitHub. Release binaries remain unsigned; verify SHA-256 checksums.
- **Sources & context:** assistant replies now include a source block below the answer (local files open in Canvas, online links pre-fill the in-chat browser); web tools used in a turn are added as `[Wn]` online citations. GFM tables are wrapped as scrollable sheets inside the chat bubble. Chat guidance requires a References section and forbids inventing URLs, titles or paths.

## Threat model notes / residual risks

- A malicious local process or user with your Windows account can read the decrypted vault while it
  is unlocked, attach to the WebView2 debug surface if enabled, or intercept the OpenCode subprocess.
  Full-disk encryption, OS account hygiene and locking the vault when away are your controls.
- `.ionity.ai` notes are plaintext by design and live in your folders. They carry work summaries and
  device/client metadata. Treat folders like any other sensitive project material.
- MCP servers and skills are third-party executable content. Fusion shows command lines and tool
  lists and keeps auto-connect opt-out, but cannot sandbox a server that runs with your user rights.
- The installer and binaries are unsigned in this starter release; verify SHA-256 checksums in
  `dist/SHA256SUMS.txt` and sign for production.
- Model providers receive prompts and retrieved context. Choose providers and settings appropriate
  to the sensitivity of your data; use local Ollama for fully offline work.
- The default local embedding engine is not a neural model and has no confidentiality risk beyond the
  workspace note content itself; embeddings are stored only in the encrypted vault.

## Reporting

Security concerns: **ai@ionity.today** · +27 646 999 877 · Ionity Global (Pty) Ltd, Centurion,
South Africa. Policy 986 AED governs Protected Material; see the in-app legal pack.
