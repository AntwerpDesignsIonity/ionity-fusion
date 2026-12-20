# Ionity Fusion — QA & Verification Record (agentic update)

Run date: **20 December 2026** · Build: **Ionity Fusion 1.0.0** (Windows x64, NSIS) · Legal pack
`IF-LEGAL-2026.1` · QA workspace and screenshots are created in the OS temp folder and are **not**
committed (no dummy data ships with the app).

## 1. Automated checks

| Check | Command | Result |
| --- | --- | --- |
| TypeScript strict typecheck + Vite production build | `npm run build` | Pass |
| Rust unit + integration tests | `cargo test --manifest-path src-tauri/Cargo.toml` | **24 passed, 0 failed, 1 ignored** (ignored = live npx MCP handshake, covered by UI test instead) |

Rust tests cover vault crypto (AES-256-GCM / Argon2id / portable export), `.ionity.ai` append-only
chain + tampering detection + foreign-file adoption, local embeddings + retrieval ranking, incremental
indexer per-folder notes, OpenCode config mapping, provider presets/masking/role resolution & OpenCode
gateway fallback, AEDi sub-agent seeding and run-kind mapping, Ionity Index attribution/trigger and
URL encoding, MCP template/env mapping, cloud PKCE/callback parsing/auth URL/status redaction, ML
sensitive-data stripping, default vs learned weights and learning summary.

## 2. End-to-end UI smoke test (`qa/smoke.mjs`, real final EXE)

Driven through WebView2 CDP with Playwright-core against a throwaway workspace. Uses **real**
OpenCode connected accounts (Quick Scan found 5 sources on this PC), **real** `npx` MCP install and
JSON-RPC handshake/tool call, and the **real** Ionity Index API.

**Result: 17 passed, 0 failed** (see latest `qa/smoke-report.json` from the run).

| # | Step | Verified |
| --- | --- | --- |
| 1 | Onboarding + vault | Split screen with official white wordmark, ecosystem links, legal + optional geolocation consent; 6-item sidebar (Home, Chat, Workspace, AEDi, Connections, Settings) |
| 2 | Workspace + indexer | 6 files, 6 chunks, 3 new subfolder `.ionity.ai` notes; root note created on open |
| 3 | Hero RAG search | `src/auth.ts` ranked top for a JWT question |
| 4 | Workspace + note viewer | File preview, sandboxed HTML `.ionity.ai` viewer, append-only entry appended with toast |
| 5 | Memory & RAG tab | Two memories saved (linked, related files), retrieval returns client-preference memory first |
| 6 | Spring-loaded Connections | Opening Connections auto-scans and auto-connects **OpenCode · DeepSeek** (`deepseek/deepseek-flash`) as Main AI; also detected GitHub Copilot, Google AI Ultra plan, OpenCode account, Ollama (14 local models) |
| 7 | Roles + real role test | DeepSeek assigned to AEDi; `Test` on Main AI returned “Connected to DeepSeek · deepseek/deepseek-flash — reply: OK” |
| 8 | MCP install + deep test | Memory graph online; **Test** = `initialize` + `tools/list` + `tools/call read_graph`, protocol 2025-06-18, ~4 ms, result `{"entities":[],"relations":[]}`; official GitHub remote template present in catalog |
| 9 | Ionity Index | Snapshot synced (docs/chunks in vault); live `/api/rag` query returned 6 hits |
| 10 | AEDi runs | Real review run with Code Reviewer + Security Reviewer completed (structured findings, run card, duration, model) and appended to runs/`.ionity.ai`; `Enrich folder` (Librarian) run completed |
| 11 | AEDi automation + skills | Automation tab includes budget, permission mode (Strict/Balanced/Speedy), download/cache access toggle, drive/folder grants; Skills tab (5 built-ins with titles) + custom “Release captain” created |
| 12 | Chat AEDi mode | Grounded answer with citations (`[1] src/auth.ts`, `[M1]` client preference, `[2] docs/architecture.md`, …) |
| 13 | Chat Main AI + Ionity Index | `[I] Ionity Index` citation present and answer references `index.ionity.co.za` with attribution |
| 14 | ML online learning | Helpful feedback recorded; toast reports updated RAG blend; `ml/dataset.jsonl`, `model.json`, `preferences.json` exist on disk; examples counter increments; learning-profile memory created; AEDi → Learning tab shows weights, preferred paths/tags and stripped examples |
| 15 | Settings hub | Custom download folder set via backend and reflected after reload; Vault & privacy includes **2027-ready vectors & SHA-256 integrity** card (vault hash, vector index manifest hash, Index snapshot hash, `.ionity.ai` chains); Google & cloud backup tab + setup-steps modal render; Legal pack readable including **Ionity Index — sources, attribution & terms** |
| 16 | Encrypted export/import | `.ionityvault` exported, imported, wrong passphrase rejected; export excludes API keys, providers, roles, connectors and cloud session |
| 17 | Lock/unlock + dark theme | Wrong passphrase rejected; correct passphrase restores memories; dark theme applied to Home/Connections and restored |

> After the smoke run a small default-weight fix was applied to the ML pipeline (first feedback now
> starts from 62% vectors / 38% keywords before applying the update, instead of clamping from zero);
> this is covered by the new unit test `initial_weights_default_to_classic_blend` (24 tests total).
> A final release rebuild (97.77 MiB installer) included that fix and the setup-guide CSS fix; the
> cloud setup-steps popup and final launch were re-verified on the packaged `dist/IonityFusion.exe`.
> POC summary: [`../POC.md`](../POC.md) · next steps: [`../NEXT_STEPS.md`](../NEXT_STEPS.md).

## 3. MCP verification notes

- Local stdio servers: `initialize` → `notifications/initialized` → `tools/list` → persistent process;
  `Test` performs a real read-only `tools/call` where a safe probe exists (`read_graph`,
  `list_allowed_directories`, `echo`, `search_nodes`), reports protocol/server/latency and shows output.
- Memory graph: 9 tools discovered; real `tools/call read_graph` passed.
- Everything demo server: previously verified with 16 tools; catalog logic unchanged.
- New catalog templates (backend command mapping unit-tested): GitHub official remote
  (`https://api.githubcopilot.com/mcp/`), Notion, Linear, Sentry, Stripe, Supabase, custom remote URL
  — all run through `npx -y mcp-remote <url>` with optional header; `mcp-remote` opens the browser for
  OAuth and stores sessions under `<download dir>/mcp-auth`; startup timeout 240 s.
- Local folder / Drive (filesystem server with arbitrary path) and Google Drive helper (official
  `@modelcontextprotocol/server-gdrive` with credentials/token paths) added.
- **Not live-tested:** interactive OAuth sign-in against the third-party remote MCP services (depends
  on each provider's OAuth/DCR support and a browser). The local install/handshake/tool-call path is
  proven; remote OAuth sessions were not completed in this QA run.

## 4. Google Sign-In + Firebase — not live-tested

OAuth 2.0 Authorization Code + PKCE loopback flow, Firebase Identity Toolkit exchange, token refresh,
Firestore upload/list/download and zero-knowledge encrypted backup are implemented and unit-tested
where possible (PKCE derivation, auth URL, callback parsing, status redaction). A live Google/Firebase
sign-in could not be exercised because no Google OAuth Desktop client or Firebase project credentials
were provided. The in-app Setup steps modal explains the required Google Cloud/Firebase configuration.

## 5. Known limitations

- Binaries are unsigned (no Authenticode certificate); verify SHA-256 checksums from the release.
- Cloud backup stores one ciphertext document per backup (~900 KB encoded limit on the free plan).
- ML is lightweight on-device online preference/retrieval learning, not neural model weight training.
- Agent path grants and download/cache read access are passed to the agent in prompt/environment and
  logged; OpenCode itself is not OS-sandboxed beyond its permission mode.
- Google Drive MCP depends on the upstream helper and Google OAuth credentials file.
- Ionity Index publishes Policy 986 AED v7.3.1 while the bundled official PDF is v8.0; the newer
  instrument controls.
