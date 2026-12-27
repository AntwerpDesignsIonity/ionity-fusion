# Ionity Fusion CLI

Headless access to the same governed workspace as the Ionity Fusion desktop app: `fusion run`, `fusion --mini`, deterministic Ionity-Neuro-Technology INT plans, a local HTTP + NDJSON + WebSocket API, and a CDP browser-agent verify loop.

```bash
# Install the pinned release tarball (107 KB; exposes the fusion bin)
npm install -g https://github.com/AntwerpDesignsIonity/ionity-fusion/releases/download/v1.0.0/ionity-fusion-1.0.0.tgz
# or run without installing
node cli/bin/fusion.mjs --help
```

## Commands

| Command | What it does |
| --- | --- |
| `fusion run "prompt" --workspace . --json` | Runs the prompt through the local/bundled OpenCode engine; returns answer, tools, engine path, model and timing. Falls back to the deterministic offline workspace analyst when no engine is available (unless `--strict`). |
| `fusion --mini "prompt"` | Compact one-paragraph result for scripts and terminals. With no prompt it opens a small loop. |
| `fusion int "intent" [--remote]` / `fusion plan` | Ionity-Neuro-Technology INT (formerly Neumathway): deterministic symbolic route + GAT-lite graph attention + POPIA de-identification preview. Local by default; `--remote` calls `/api/neuro-technology/plan` on the Cloudflare Worker. |
| `fusion roadmap [--workspace .] [--add "title"] [--push] [--recall]` | Creates/reads the **top-level** `roadmap.ionity` (never nested), adds items, pushes to server-side ai.ionity memory, or recalls/merges from it. `--push`/`--recall` use `https://ai.ionity.co.za` (override with `--api-base` or `IONITY_ROADMAP_API`). |
| `fusion serve --port 8791` | Local API: `GET /health`, `POST /v1/plan` (alias `/v1/int/plan`), `GET /v1/roadmap?workspace=.`, `POST /v1/roadmap/push`, `POST /v1/roadmap/recall`, `POST /v1/run`, `POST /v1/run/stream` (NDJSON), `POST /v1/fim`, `WS /v1/ws`. |
| `fusion verify --url https://ai.ionity.co.za/ --expect "Agentic Coding" --screenshot proof.png --json` | Launches headless Chromium/Edge, drives actions over the Chrome DevTools Protocol (click, fill, press, wait, waitFor, eval, screenshot), collects console/network errors, checks assertions and saves proof. |
| `fusion versions [--json]` | Prints the Ionity platform/domain/subdomain version registry (`versions.json`) with component versions and changelog paths. |
| `fusion changelog [domain]` | Reads the repo changelog: root `CHANGELOG.md`, or a domain's changelog such as `fusion changelog ai.ionity.co.za`. |

## Engine resolution

1. `--engine <path>`
2. `FUSION_OPENCODE`
3. bundled repo engine: `src-tauri/resources/opencode/opencode(.exe)`
4. Ionity Fusion install directory
5. `opencode` on `PATH`

If no engine exists or the engine fails, `run` falls back to the offline workspace analyst and reports `engine_source` / `engine_error` in JSON. Use `--local` to force offline analysis or `--strict` to fail instead of falling back. `--auto` passes `--auto` to the engine; use it only in trusted workspaces.

## Local API

```bash
fusion serve --port 8791
curl http://127.0.0.1:8791/health
curl -X POST http://127.0.0.1:8791/v1/int/plan -H "content-type: application/json" -d '{"query":"zip my docs"}'
curl "http://127.0.0.1:8791/v1/roadmap?workspace=."
curl -X POST http://127.0.0.1:8791/v1/roadmap/push -H "content-type: application/json" -d '{"workspace":"."}'
curl -X POST http://127.0.0.1:8791/v1/run -H "content-type: application/json" -d '{"prompt":"Summarise README","workspace":"."}'
curl -N -X POST http://127.0.0.1:8791/v1/run/stream -H "content-type: application/json" -d '{"prompt":"Summarise README","workspace":"."}'
```

The server binds `127.0.0.1` by default. Set `FUSION_SERVER_TOKEN` (or `--token`) to require `Authorization: Bearer <token>`; all endpoints except `/` and `/health` then require it. Request bodies are capped at 1 MiB; the engine is spawned without a shell on real binaries.

WebSocket clients connect to `ws://127.0.0.1:8791/v1/ws` and send one JSON object per message:

```json
{ "id": "1", "action": "plan", "query": "build RAG over this folder" }
{ "id": "2", "action": "run", "prompt": "Summarise README", "workspace": ".", "mini": true }
```

Responses use the same `id`, a `type` (`result`, `start`, `text`, `tool`, `fallback`, `error`), and the plan/run fields.

## CDP verify actions

`--actions` accepts inline JSON or `@file.json`:

```json
[
  { "kind": "click", "selector": "#getFusionBtn" },
  { "kind": "waitFor", "selector": "#getFusionMenu.open" },
  { "kind": "eval", "value": "document.title" },
  { "kind": "screenshot", "path": "proof-menu.png" }
]
```

Supported kinds: `click`, `fill`, `press` (`Enter`, `Escape`, `Tab`, `ArrowDown`, `ArrowUp`), `wait`, `waitFor`, `eval`, `screenshot`. Final assertions use `--expect`, `--expect-not`, `--expect-selector`; exit code is non-zero when the run fails.

Chrome/Edge is discovered from `CHROME_PATH`, `EDGE_PATH`, common Windows/Linux/macOS install paths. Requires Node 22+ for the built-in WebSocket client.

## SDKs

- Python: [`sdk/python`](../sdk/python) (`FusionClient`)
- TypeScript: [`sdk/typescript`](../sdk/typescript) (`FusionClient`)

## ai.ionity folder system + roadmap.ionity

- `fusion roadmap --workspace .` ensures `<workspace>/roadmap.ionity` exists (schema `ionity.roadmap/1`, brand `ai.ionity`) and prints it. The file stays at the workspace root; it is never placed inside `.Ionity Fusion/AEDi`.
- `--add "Title" --phase now|next|later|done --status planned|in_progress|done|blocked|parked --notes "..."` adds or updates an item (ids are stable hashes of the title).
- `--push` sends roadmap items, folder display name and `workspace_key` to `https://ai.ionity.co.za/api/roadmap/push` (Cloudflare KV). `--recall` fetches/merges `GET /api/roadmap/recall?key=<workspace_key>`.
- Any AI system can use the same memory through MCP at `https://ai.ionity.co.za/api/roadmap/mcp`: tools `roadmap_recall`, `roadmap_push`, `roadmap_append`, `int_plan`, `int_health`. Only roadmap items, the folder name and key are sent - never files, prompts or the full local path.

## Privacy

`run` keeps the OpenCode engine local; whatever model the engine is configured with receives the prompt. `int`/`plan` is deterministic with no model call. `verify` contacts only the URL you pass and a loopback DevTools port. `serve` does not log prompts or answers. `roadmap --push/--recall` contacts `https://ai.ionity.co.za` with roadmap data only. No telemetry is sent to Ionity.

See `docs/IONITY_NEURO_TECHNOLOGY.md` and https://ai.ionity.co.za/neuro-technology for the full explanation of Ionity-Neuro-Technology INT and the ai.ionity folder system.
