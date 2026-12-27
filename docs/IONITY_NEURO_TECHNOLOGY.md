# Ionity-Neuro-Technology INT + ai.ionity Folder System + roadmap.ionity

**Version:** 2.0 · **Date:** 2026-12-27 · **Owner:** Ionity Global (Pty) Ltd · **Former name:** Neumathway (legacy URL alias kept)
**Live docs:** https://ai.ionity.co.za/neuro-technology

This is the canonical plain-language and technical reference for three things we built ourselves:

1. **Ionity-Neuro-Technology INT** — our deterministic neuro-symbolic layer.
2. **ai.ionity** — our folder system (`.ionity.ai` append-only memory + top-level `roadmap.ionity`).
3. **Server-side roadmap memory + MCP** — how any AI system remembers and recalls `roadmap.ionity` through `ai.ionity.co.za`.

---

## 1. What Ionity-Neuro-Technology INT is (explain it like I am new)

Your AI model is a fast worker: good at writing, coding and answering, but it does not automatically know your office (your folders, rules, roadmap or what "zip the docs and inspect this binary" should touch first).

**INT is the office manager.**

1. **Reads the request** with a small deterministic rule table (symbolic intent router) that maps words to tags and routes.
2. **Ranks the right context** with a tiny graph-attention step called **GAT-lite** over the nodes and relations it is given (files, memories, tools, roadmap items).
3. **Applies guardrails** — WIPO attribution, POPIA/GDPR minimisation and consent, AEDi identity lock — and produces a **de-identified preview** (emails, tokens and phone numbers redacted).
4. **Remembers and routes** — returns a structured plan to the AI and exposes `int_plan`, `int_health` and the `roadmap_*` tools over MCP so **the AEDi Framework or any other AI system** can use it.

INT is **not** an LLM: no training, no model call, no API key for INT itself, no hallucination. Same input gives the same output, in roughly 1 ms.

| Property | Value |
| --- | --- |
| Engine id | `Ionity-Neuro-Technology INT/1` |
| Short name | `INT` |
| Layer | `AEDi Framework` (and any AI system over HTTP/MCP) |
| Legacy engine alias | `Neumathway/1` |
| Model calls | `0` |
| Rules | download/archive, forensics, RAG/memory/roadmap, code engineering, cloud/infra, product design, tasks/notify, MCP tools |
| Graph attention | `score = 0.78 × own token overlap + 0.22 × 1-hop neighbour average` |
| Guardrails | POPIA/GDPR redaction, WIPO attribution, AEDi identity lock, opt-in consent |
| Redaction tokens | `[EMAIL_REDACTED]`, `[TOKEN_REDACTED]`, `[PHONE_REDACTED]` |

### 1.1 Example routes

| Intent | Route |
| --- | --- |
| download / archive | `resolve_target → fetch_assets → verify_integrity → create_archive → verify_on_disk` |
| forensics / Scope | `dropzone_inspect → scope_analyze → classify_findings → quarantine_deep` |
| RAG / memory / roadmap | `retrieve_vectors → rank_hybrid → attach_citations → update_memory` |
| code / engineering | `inspect_workspace → plan_change → apply_edit → run_tests → summarize_diff` |
| cloud / infra | `load_infra_context → validate_policy → plan_deploy → verify_endpoint` |
| MCP tools | `discover_tools → check_auth_scope → invoke_tool → record_relation` |

---

## 2. Where INT runs (all systems)

| System | Entry point | Notes |
| --- | --- | --- |
| **Cloudflare Worker** | `GET https://ai.ionity.co.za/api/neuro-technology/health` · `POST https://ai.ionity.co.za/api/neuro-technology/plan` | Canonical INT API. Aliases: `/api/int/health`, `/api/int/plan`, and legacy `/api/neumathway/health`, `/api/neumathway/plan`. CORS enabled for browser AI clients. |
| **MCP server** | `https://ai.ionity.co.za/api/roadmap/mcp` (alias `https://ai.ionity.co.za/api/neuro-technology/mcp`) | Streamable HTTP JSON-RPC. Tools: `int_plan`, `int_health`, `roadmap_recall`, `roadmap_push`, `roadmap_append`. Works in any MCP client (Fusion, Claude, OpenCode, Cursor, VS Code, custom agents). |
| **Fusion desktop (Tauri/Rust)** | `src-tauri/src/roadmap.rs` + `src-tauri/src/mcp.rs` | App seeds Ionity tooling and creates `roadmap.ionity` on first unlock; AI prompts include open roadmap items; commands `roadmap_get`, `roadmap_add_item`, `roadmap_update_item`, `roadmap_push`, `roadmap_pull`. |
| **CLI** | `fusion int "..."`, `fusion plan "..." [--remote]`, `fusion roadmap ...` | `fusion int` is the INT-branded alias of `fusion plan`; `--remote` calls the Cloudflare Worker. |
| **Local `fusion serve` API** | `POST /v1/int/plan`, `GET /v1/roadmap?workspace=...`, `POST /v1/roadmap/push`, `POST /v1/roadmap/recall` | Also keeps `/v1/plan` and WebSocket actions. |
| **VM worker** | `node tools/neuro-technology-worker.mjs --port 8790` | Stateless self-hosted INT HTTP worker (`/health`, `POST /plan`, plus canonical/legacy API aliases). `tools/neumathway-worker.mjs` is a legacy alias. |
| **VS Code extension** | via CLI / `fusion serve` | Uses the same workspace tools; INT/roadmap available through CLI commands and MCP connector. |

### 2.1 HTTP examples

```bash
curl -s https://ai.ionity.co.za/api/neuro-technology/health

curl -s -X POST https://ai.ionity.co.za/api/neuro-technology/plan \
  -H "content-type: application/json" \
  -d '{
    "query": "build a RAG over my folder, zip the docs and inspect this PE file",
    "nodes": [
      {"id": "n1", "label": "RAG folder memory vectors"},
      {"id": "n2", "label": "zip archive report"},
      {"id": "n3", "label": "PE forensic malware analysis"}
    ],
    "relations": [{"from": "n1", "to": "n2", "kind": "related"}]
  }'
```

Response fields: `engine: "Ionity-Neuro-Technology INT/1"`, `brand`, `short_name: "INT"`, `layer: "AEDi Framework"`, `legacy_engine: "Neumathway/1"`, `deterministic`, `model_calls: 0`, `deidentified_preview`, `symbols`, `route`, `guardrails`, `graph_attention`, `relations`, `hints`, `latency_budget_ms: 1`.

### 2.2 MCP tools

| Tool | Arguments | What it does |
| --- | --- | --- |
| `int_plan` | `{ query, nodes?, relations? }` | Runs the full INT plan (same as HTTP `/api/neuro-technology/plan`). |
| `int_health` | `{}` | Returns engine identity, modules, rules, guardrails and endpoints. |
| `roadmap_recall` | `{ key }` | Recalls the server-side roadmap stored under the `workspace_key` from `roadmap.ionity`. |
| `roadmap_push` | `{ key, items[], name?, workspace?, source?, replace? }` | Merges/pushes roadmap items server-side (by stable item id; same title merges). |
| `roadmap_append` | `{ key, title, status?, phase?, notes?, tags? }` | Appends one item server-side and returns the updated roadmap. |

MCP JSON-RPC example (works with `initialize`, `tools/list`, `tools/call`):

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"int_plan","arguments":{"query":"zip my docs"}}}
```

Optional hardening: set a Worker secret `ROADMAP_MCP_TOKEN` to require `Authorization: Bearer <token>` on `/api/roadmap/mcp`. Without it, the MCP endpoint is zero-auth and the unguessable `workspace_key` acts as the capability for a roadmap.

---

## 3. ai.ionity folder system

**Brand:** ai.ionity — built by Ionity Global. Two visible pieces stay with your files:

### 3.1 `.ionity.ai` — append-only folder memory

- One note per folder, local HTML with an embedded JSON event log.
- Entries are append-only and hash-chained: `hash = SHA-256_hex(prev_hash + "\n" + canonical_json)` starting from `prev_hash = "GENESIS"`.
- Records edits, decisions, chats, tool runs, connector events, roadmap changes and index refreshes.
- Secrets are never written into `.ionity.ai`.

### 3.2 `roadmap.ionity` — top-level roadmap (never nested)

- **Location:** `<workspace>/roadmap.ionity` — the workspace root. It is never hidden inside `.Ionity Fusion/AEDi/<device>/<workspace>/` (that nested tree remains the AI Nest for RAG vectors, ML state, relations, presets, documents and snapshots).
- **Created automatically:** `AppState::bootstrap()` calls `roadmap::ensure_active()` once the vault is unlocked, and `fusion roadmap` creates it on demand. Existing files are never overwritten; invalid JSON is reported, not replaced.
- **Schema:** `ionity.roadmap/1`

```json
{
  "schema": "ionity.roadmap/1",
  "brand": "ai.ionity",
  "workspace_key": "ws_<random capability key>",
  "workspace": "Folder display name only",
  "name": "Folder - ai.ionity Roadmap",
  "updated_at": "2026-12-27T00:00:00Z",
  "server_synced_at": null,
  "items": [
    {
      "id": "rm-1a2b3c4d",
      "title": "Ship top-level roadmap memory",
      "status": "in_progress",
      "phase": "now",
      "notes": "Pushed with fusion roadmap --push or MCP roadmap_push",
      "tags": ["ai.ionity", "mcp"],
      "source": "manual",
      "created_at": "2026-12-27T00:00:00Z",
      "updated_at": "2026-12-27T00:00:00Z"
    }
  ]
}
```

- `status`: `planned | in_progress | done | blocked | parked`
- `phase`: `now | next | later | done`
- `id`: stable hash of the lowercase title (`rm-xxxxxxxx`), so adding the same title updates it instead of duplicating it.
- `workspace_key`: random `ws_` + 28 hex chars generated once per roadmap file. It is a capability key for server recall/push - treat it like a private link, not a password.
- **AI context:** Main AI, AEDi and Agent prompts include the open roadmap items (top 12 non-done/non-parked) plus the `workspace_key` and the MCP recall endpoint; the `.ionity.ai` note logs roadmap changes.
- **CLI:** `fusion roadmap --workspace .` prints the roadmap and creates it if missing. `--add "<title>" [--phase now] [--status planned] [--notes "..."]` adds/updates an item. `--push` pushes to the server. `--recall` merges the server copy back locally.

### 3.3 Server-side ai.ionity roadmap memory

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/api/roadmap/push` | POST | Body `{ key, name?, workspace?, source?, updated_at?, replace?, items[] }`. Merges by item id (or replaces when `replace: true`), stores in Cloudflare KV binding `ROADMAP_KV` (`roadmap:v1:<key>`), returns `{ ok, roadmap, item_count, recall_url, mcp_url }`. |
| `/api/roadmap/recall?key=<workspace_key>` | GET | Returns the stored roadmap for any AI system or CLI (`--recall`). 404 if never pushed. |
| `/api/roadmap/append` | POST | Appends/updates one item server-side (`{ key, title, status?, phase?, notes?, tags? }`). |
| `/api/roadmap/mcp` | POST/GET | MCP streamable-HTTP server (tools above); GET returns the server card. |
| `/api/roadmap/health` | GET | Storage status and endpoints. |

**Privacy:** push payloads contain only roadmap items, the folder display name, the workspace key and timestamps. File contents, prompts, chats and the full local path are never sent.

**Limits:** 500 items per roadmap, 300 chars per title, 2000 chars per note, 256 KiB request body, item tags max 10.

---

## 4. Ionity subdomain tooling auto-added to the app

On first unlock (`mcp::ensure_ionity_tooling`, guarded by the one-time `ionity_tooling_seeded` setting) Fusion installs and enables these connectors:

| Connector template | Endpoint | Auto-connect | Auth |
| --- | --- | --- | --- |
| `ionity-index` Ionity Index | `https://index.ionity.co.za/mcp` | Yes | Zero-auth, read-only |
| `ionity-seo` SEOPilot | `https://mcp.ionity.co.za/seo/mcp` | Yes | Anonymous initialize/tools list works; Bearer token unlocks user-specific tools |
| `ionity-pdfpilot` PDFPilot | `https://mcp.ionity.co.za/pdfpilot/mcp` | Yes | Info/audit zero-auth; Bearer for more |
| `ionity-scraper` Scraper | `https://mcp.ionity.co.za/scraper/mcp` | Yes | Zero-auth |
| `ionity-sky` Sky AIOS | `https://mcp.ionity.co.za/sky/mcp` | Yes | Connects when origin is reachable; optional header |
| `ionity-nft` IONITY NFT | `https://mcp.ionity.co.za/nft/mcp` | Yes | Connects when origin is reachable; optional header |
| `scope-remote` Scope | `https://scope.ionity.co.za/mcp` | No (stays enabled/paused) | **Requires** `Authorization: Bearer <Firebase ID token from Scope Google sign-in or Ionity mpk_ API key>`; anonymous calls return 401 |
| `ionity-taxpilot` TaxPilot | `https://mcp.ionity.co.za/taxpilot/mcp` | No (stays enabled/paused) | **Requires** Bearer token / `mpk_` key |
| `ionity-roadmap` ai.ionity Roadmap + INT | `https://ai.ionity.co.za/api/roadmap/mcp` | Yes | Zero-auth; `workspace_key` capability for roadmap memory |

- Remove a connector you do not want; seeding is one-time and will not re-add it.
- Scope and TaxPilot are installed and enabled automatically. To connect, open Connections → MCP Tools → Scope/TaxPilot → paste the Bearer token in the **Authorization header** field (encrypted in the vault) → Connect.
- Why not auto-connect Scope? Its endpoint at `scope.ionity.co.za/mcp` returns `401 UNAUTHENTICATED` and requires a signed-in Firebase ID token (or `mpk_` key). Auto-connect does not skip that auth flow; it opens the browser only for servers that support anonymous OAuth discovery, which Scope does not.
- The Ionity MCP Hub at `https://mcp.ionity.co.za/` federates PDFPilot, SEOPilot, Scope, Sky AIOS, NFT, TaxPilot and Scraper; the standalone `/api/roadmap/mcp` endpoint is ours and lives on `ai.ionity.co.za`.

---

## 5. Verification

```bash
node qa/neumathway-test.mjs      # INT plan: routes, GAT-lite ordering, redaction, guardrails, engine/brand identity
node qa/roadmap-test.mjs         # INT aliases + roadmap/KV HTTP API + MCP tools + token gate (mock KV)
node qa/cli-test.mjs             # CLI int/roadmap, local server /v1/int/plan + /v1/roadmap, SDKs, CDP
cargo test --manifest-path src-tauri/Cargo.toml   # roadmap module, MCP auto-seed catalog, vault, notes, no-network
```

Legacy compatibility: `/api/neumathway/health`, `/api/neumathway/plan`, `tools/neumathway-worker.mjs`, `qa/neumathway-test.mjs` and the old `Neumathway/1` engine alias remain functional so existing clients do not break.
