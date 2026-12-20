# Ionity Fusion — Architecture

## 1. Big picture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  Ionity Fusion (Tauri 2, Windows x64, WebView2)                              │
│                                                                              │
│  React 19 + Vite UI (src/)                                                   │
│    TitleBar · Sidebar · Home · Workspace · Chat · Memory · Connectors ·      │
│    Skills · Vault & privacy · Settings · Legal reader · .ionity.ai viewer    │
│                          │  Tauri IPC (invoke)                              │
│                          ▼                                                   │
│  Rust backend (src-tauri/src/)                                               │
│    lib.rs      commands + orchestration + chat pipeline                      │
│    state.rs    AppState, settings.json, session, device metadata, geo        │
│    crypto.rs   Argon2id + AES-256-GCM vault envelope                         │
│    notes.rs    .ionity.ai state machine, hash chain, HTML renderer           │
│    rag.rs      local/Ollama embeddings, chunking, hybrid retrieval           │
│    indexer.rs  incremental workspace scan, per-folder notes                  │
│    ai.rs       OpenAI-compatible / Ollama chat completions, prompts          │
│    opencode.rs engine discovery, config generation, `opencode run` bridge    │
│    mcp.rs      catalog, JSON-RPC stdio client, connector commands            │
│    skills.rs   SKILL.md import/create/toggle/export/import                   │
│    util.rs     atomic writes, hashing, path/text helpers                     │
│                                                                              │
│  Resources:  legal/ · skills/ (5 built-ins) · brand/ · opencode/opencode.exe │
└──────────────────────────────────────────────────────────────────────────────┘
        │                         │                          │
        ▼                         ▼                          ▼
  %APPDATA%\com.ionity.fusion   Workspace folders       Configured endpoints
   settings.json (no secrets)    .ionity.ai notes       LLM / Ollama
   fusion.vault (encrypted)      (plain HTML)           ipwho.is (opt-in geo)
   skills/<id>/SKILL.md                                 npx MCP packages
   opencode/fusion-config.json
```

The OpenCode source tree (`opencode/`) is upstream 2.6.6 (fork `AntwerpDesignsIonity/opencode`).
Its CLI was compiled to `opencode.exe` with Bun 1.4.4 (`--single --skip-web-ui`) and is bundled as a
resource. Fusion drives it as a subprocess for Agent mode; it does not embed the OpenCode TUI or
Rune desktop.

## 2. Startup and unlock

1. Tauri `setup` resolves `app_data_dir()` and `resource_dir()`, then constructs `AppState::new`:
   creates the data folder, loads/creates `settings.json`, fills device/client metadata, seeds the
   built-in skill files from resources and saves settings.
2. Frontend calls `get_bootstrap` → `{ first_run, locked, settings, counts, legal_version, … }`.
3. **First run:** `initialize_vault(password, accept_legal, geo_consent)` validates acceptance and
   passphrase length, optionally performs the consented geolocation lookup, seeds built-in skill
   records, writes the legacy-free encrypted vault, and installs the session cipher + vault in
   memory.
4. **Later runs:** `unlock_vault(password)` derives the key, decrypts, syncs built-in skill records,
   logs an unlock activity and installs the session. Wrong passphrases return a single generic error
   from AES-GCM authentication.
5. `lock_vault` drops the cipher (zeroized key) and vault data and kills connector processes.

## 3. Vault format (`crypto.rs`)

- On disk: JSON envelope `{format:"ionity-vault/1", kdf:"argon2id", kdf_params, salt, nonce,
  ciphertext}` with base64 fields.
- Key: Argon2id (v0x13), 19 MiB memory, 2 iterations, 1 lane, 32-byte output, 16-byte random salt.
- Cipher: AES-256-GCM with additional authenticated data `ionity-vault/1` and a fresh random 96-bit
  nonce on every seal. Ciphertext includes the 16-byte tag.
- `VaultCipher` keeps the derived key in `Zeroizing<[u8; 32]>`; `seal` serializes and encrypts the
  full `VaultData`; `open` authenticates and deserializes.
- Exports use `seal_portable`/`open_portable`: the same envelope with a fresh salt derived from the
  export passphrase, so exports are independent of the local vault key.
- `AppState::vault_write` mutates and re-seals atomically through `write_atomic` (temp file + staged
  replacement) on every successful command.

## 4. `.ionity.ai` notes (`notes.rs`)

- `NoteState { schema:"ionity.ai/1.0", workspace, folder, created_at, updated_at, entries[] }`.
- `NoteEntry { seq, timestamp, kind, title, summary, details, files, tags, actor, workspace, folder,
  prev_hash, hash }`.
- `hash = SHA-256(prev_hash + "\n" + canonical_json(core fields))`; first `prev_hash` is `GENESIS`.
  `verify_chain` checks sequence numbers, previous-hash links and every hash.
- Loading: missing → create with genesis entry; native → verify chain (broken chain = refuse to
  append); foreign → back up to `.ionity.ai.bak-<UTC stamp>` and create an `adopted` entry with an
  escaped excerpt.
- Rendering rebuilds a complete HTML5 document from the full state every append: hero, alive
  overview, newest-first log, embedded JSON (`<` escaped as `\u003c`). Entries are never dropped.
- Views return the latest 250 entries for UI performance while `total_entries` reports the full log.
- Per-folder notes are created during indexing for up to 350 folders; file add/modify/remove deltas
  are appended to each affected folder's note. The active workspace root note is also updated for
  chat, memory, connector, skill, import/export, geolocation and workspace events.

## 5. Indexing and retrieval (`indexer.rs`, `rag.rs`)

- WalkDir depth-first (sorted), pruned for ignored build/VCS/dependency folders; text files up to
  768 KB, max 6,000 per scan; `.ionity.ai` notes and their backups are not indexed as files.
- SHA-256 of file bytes decides change; unchanged files reuse old chunks, changed files replace
  their chunks, removed files are dropped. Old vault chunks of removed/changed files are filtered
  out and new chunks appended in one vault write.
- Chunker: line-aware, ~1,100 characters per chunk, 2-line overlap.
- Embedding input includes relative path, title and chunk text.
- Local embedding: FNV-1a feature hashing into 384 signed dimensions: token log-TF, token bigrams
  (0.55), character trigrams (0.32 scaled) → L2 normalization.
- Ollama embedding: `POST {url}/api/embeddings {model, prompt}`. For workspace scans Fusion probes
  once; if unreachable it falls back to local for the whole scan and records a warning. At query
  time, remote similarity is used only when the chunk engine and query engine match and dimensions
  agree; otherwise local vectors are used.
- Hybrid score: `0.62 * cosine + 0.38 * lexical_coverage + path/title bonus (+0.06 memories)`.
- Chat context: top 6 docs + top 4 memories (9,000-char budget), ranked together, plus a
  `[N]` block with the latest 5 entries of the active folder note.

## 6. Chat pipeline (`lib.rs::send_chat`, `ai.rs`)

1. Persist the user message immediately and prepare history (excluding pending message), RAG
   context, citations and system prompt inside `vault_write`.
2. Outside the vault lock:
   - **answer** → `ai::chat_completion` (`/chat/completions` for `openai` style or `/api/chat` for
     `ollama`).
   - **agent** → `opencode::run_agent`: writes nothing to disk, builds `OPENCODE_CONFIG_CONTENT`
     (`mcp.servers` + `skills`) and spawns `opencode.exe run --standalone [--auto] [--model X]
     --format default -- <prompt>` in the workspace with a 300 s watchdog, reading stdout/stderr on
     threads and killing the process tree on timeout.
3. Persist the assistant message, citations, activity and append a `chat`/`agent` entry to the
   workspace root `.ionity.ai`. Failures leave the user message in history and surface the provider
   error in the UI.

## 7. MCP connectors (`mcp.rs`)

- Catalog templates define command, required fields (mapped to environment variables) and whether the
  active workspace is required. Instances store name, command, env, enabled, auto_connect, status,
  tools and last error in the vault.
- Spawn uses `npx.cmd` on Windows with `CREATE_NO_WINDOW`; stdout/stderr are drained by reader
  threads; a channel with deadlines implements JSON-RPC request/response matching id 1
  (`initialize`, protocol `2025-06-18`) and id 2 (`tools/list`, 20 s timeout; startup 75 s).
- Dropping a client calls `taskkill /PID <pid> /T /F` so npx/node child trees do not linger.
- `mcp_auto_connect` runs once per unlock from the frontend if auto-connect is enabled.

## 8. OpenCode configuration contract

Generated (`opencode.rs`):

```json
{
  "mcp": {
    "servers": {
      "memory": {
        "type": "local",
        "command": ["npx", "-y", "@modelcontextprotocol/server-memory"],
        "environment": {},
        "disabled": false
      }
    }
  },
  "skills": ["C:/Users/<user>/AppData/Roaming/com.ionity.fusion/skills"]
}
```

Injected through `OPENCODE_CONFIG_CONTENT`; also writable to
`<app data>/opencode/fusion-config.json` for inspection or CLI use. This matches OpenCode v2's
`mcp.servers.<name>` local server schema (`packages/schema/src/mcp.ts`).

## 9. Frontend state

`App.tsx` owns bootstrap, dashboard, active view, workspace opening/indexing, note viewer and legal
modal. Views fetch their own data through `src/lib/api.ts` (typed `invoke` wrappers) and call the
`refreshAll` callback after mutations so sidebar badges, Home and Vault stay consistent. The theme
is applied from `settings.theme` onto `<html data-theme>` (light / dark / follow Windows).

## 10. Resources layout

`tauri.conf.json` maps `resources/` to the resource root. At runtime `find_resources` probes the
resource dir and its `resources`/`_up_/resources` variants and falls back to the source tree for
`tauri dev`. Packaged resources: `legal/` (16 files), `skills/` (5 built-ins), `brand/` (7 files), and
`opencode/opencode.exe`. At startup, a folder or `.ai` file passed via command line (Explorer
"Open in Ionity Fusion" / "Open with") is queued in `AppState::pending_open`; after unlock the
frontend calls `take_pending_open` and opens/indexes the folder or opens the document viewer.
