# Ionity Fusion CLI

Headless access to the same governed workspace as the Ionity Fusion desktop app: `fusion run`, `fusion --mini`, deterministic Neumathway plans, a local HTTP + NDJSON + WebSocket API, and a CDP browser-agent verify loop.

```bash
# Install the pinned release tarball (97 KB; exposes the fusion bin)
npm install -g https://github.com/AntwerpDesignsIonity/ionity-fusion/releases/download/v1.0.0/ionity-fusion-1.0.0.tgz
# or run without installing
node cli/bin/fusion.mjs --help
```

## Commands

| Command | What it does |
| --- | --- |
| `fusion run "prompt" --workspace . --json` | Runs the prompt through the local/bundled OpenCode engine; returns answer, tools, engine path, model and timing. Falls back to the deterministic offline workspace analyst when no engine is available (unless `--strict`). |
| `fusion --mini "prompt"` | Compact one-paragraph result for scripts and terminals. With no prompt it opens a small loop. |
| `fusion plan "intent" [--remote]` | Deterministic Neumathway symbolic route + GAT-lite graph attention + POPIA de-identification preview. Local by default; `--remote` calls the live Cloudflare Worker. |
| `fusion serve --port 8791` | Local API: `GET /health`, `POST /v1/plan`, `POST /v1/run`, `POST /v1/run/stream` (NDJSON), `WS /v1/ws`. |
| `fusion verify --url https://ai.ionity.co.za/ --expect "Agentic Coding" --screenshot proof.png --json` | Launches headless Chromium/Edge, drives actions over the Chrome DevTools Protocol (click, fill, press, wait, waitFor, eval, screenshot), collects console/network errors, checks assertions and saves proof. |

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
curl -X POST http://127.0.0.1:8791/v1/plan -H "content-type: application/json" -d '{"query":"zip my docs"}'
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

## Privacy

`run` keeps the OpenCode engine local; whatever model the engine is configured with receives the prompt. `plan` is deterministic with no model call. `verify` contacts only the URL you pass and a loopback DevTools port. `serve` does not log prompts or answers. No telemetry is sent to Ionity.
