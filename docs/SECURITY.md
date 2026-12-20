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
- The chat model key is passed only to the configured provider endpoint as an `Authorization`
  header, and to the OpenCode agent process as `OPENAI_API_KEY` when using an OpenAI-style provider.
- Chat system prompts explicitly instruct the model not to print secrets; this is defence in depth,
  not a guarantee — do not put secrets in prompts or `.ionity.ai` notes.

## Network egress

| Destination | When | Data sent |
| --- | --- | --- |
| Configured chat provider (`/chat/completions` or Ollama `/api/chat`) | User sends a chat message in Answer mode or tests the connection | System prompt, retrieved context, recent chat history, user message, model name, API key header |
| Configured Ollama embeddings (`/api/embeddings`) | Indexing/search when embedding engine is `ollama` | Model name and chunk/query text |
| `https://ipwho.is/` | Only after explicit consent, on onboarding (if opted in) or Refresh location | Standard HTTPS request (public IP visible to the service); no app identifiers beyond the User-Agent `IonityFusion/1.0` |
| npm registry (via `npx -y`) | First connect of an MCP connector | Package name and normal npm client metadata |
| Streamed HTTP from the configured provider inside OpenCode agent runs | Agent mode | Workspace context, prompt and tool results per OpenCode/provider behaviour |

There is **no Ionity telemetry endpoint** and no analytics SDK in the app.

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
- **File access:** file preview is limited to the active workspace after canonicalization; traversal
  (`..`, absolute/prefix paths) is rejected; previews are capped (2 MB read / ~400 KB shown) and
  binary files are refused.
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
