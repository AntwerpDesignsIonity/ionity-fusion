# Ionity Fusion for VS Code

The first IDE client for Ionity Fusion. It reuses the local `fusion` CLI (or a running `fusion serve` endpoint) so the agent runs under the same governed engine, workspace and POPIA/GDPR guardrails as the desktop app.

## Features

- **Ionity Fusion: Open Agent Panel** — side-panel chat with an **Agent (edit + verify)** switch and optional model override. Shows engine, tools and timing.
- **Ionity Fusion: Run Prompt (Headless)** — quick one-shot prompt from the Command Palette.
- **Ionity Fusion: Explain Selection** — explains selected code in a read-only Markdown preview (never changes files).
- **Ionity Fusion: Propose Patch for Selection (Diff Review)** — asks for an instruction, drafts the replacement, opens VS Code's native diff (`original` vs `proposed`), then shows an explicit **Apply / Reject** approval gate. Nothing is written until you choose Apply, and stale selections trigger a second confirmation.
- **Ionity Fusion: Verify Page (CDP Browser Loop)** — runs headless Edge/Chrome over the DevTools Protocol against a URL, checks page text, collects console/network errors and opens the proof screenshot.
- **Tab autocomplete (FIM)** — registers a VS Code inline completion provider (ghost text accepted with **Tab**) backed by a **local** code model: Ollama `/api/generate` with `suffix` or an OpenAI-compatible local `/v1/completions` endpoint (LM Studio, llama.cpp, vLLM, Jan). Non-local hosts are refused. Set `ionityFusion.fimModel` (for example `qwen2.5-coder:1.5b`) to enable it; leave empty to disable.
- **LSP diagnostics** — VS Code's language extensions provide LSP (TypeScript, Pylance, rust-analyzer, …). The extension adds a **Fusion LSP** status-bar counter (`3E 1W`) and **Show Language Diagnostics (LSP)** to print errors/warnings with file/line/source to the Output panel.
- **Ionity Fusion: Check Local Server Health** — pings a local `fusion serve` instance.

## Configuration

| Setting | Default | Purpose |
| --- | --- | --- |
| `ionityFusion.cliEntry` | auto | Path to `cli/bin/fusion.mjs`. Auto-detected from the workspace folder (`<workspace>/cli/bin/fusion.mjs`). |
| `ionityFusion.endpoint` | `http://127.0.0.1:8791` | Local `fusion serve` URL for fallback and health checks. |
| `ionityFusion.model` | empty | Optional OpenCode model override. |
| `ionityFusion.autoApprove` | `false` | Pass `--auto` to the engine (Agent can edit/run tools). The Propose Patch command never auto-applies. |
| `ionityFusion.fimEnabled` | `true` | Offer local FIM ghost-text completions when a model is configured. |
| `ionityFusion.fimModel` | empty | Local FIM model tag, e.g. `qwen2.5-coder:1.5b`. Empty disables FIM requests. |
| `ionityFusion.fimEndpoint` | `http://127.0.0.1:11434` | Local-only FIM runtime (Ollama, or LM Studio `http://127.0.0.1:1234/v1`, llama.cpp `http://127.0.0.1:8080/v1`). |
| `ionityFusion.fimStyle` | `ollama` | `ollama` (`/api/generate`) or `openai` (`/v1/completions`). |

Environment variables `FUSION_CLI_ENTRY`, `FUSION_ENDPOINT` and `FUSION_SERVER_TOKEN` are also read.

## Run from source

1. Install dependencies: `npm install` in the repository root.
2. Open this repository in VS Code.
3. Press **F5** (or run the "Run Extension" launch config) — a development host opens with the extension loaded. Ensure the workspace contains `cli/bin/fusion.mjs` or set `ionityFusion.cliEntry`.
4. Or package a VSIX: `node scripts/build-vscode-extension.mjs` → `dist/ionity-fusion-1.0.0.vsix`, then **Extensions → … → Install from VSIX**.

## Requirements

- Node 22+ on `PATH` (the extension invokes `cli/bin/fusion.mjs` through Node).
- The bundled OpenCode engine (or `opencode` on `PATH`) for model answers; without an engine, runs fall back to the deterministic offline workspace analyst.
- A Chromium browser (Edge/Chrome/Chromium) for the CDP Verify command.

## Privacy

The extension sends prompts only to your local Fusion CLI / `fusion serve` instance. It has no telemetry and makes no network calls of its own. Cloud models are contacted only by the OpenCode engine when configured by you.

JetBrains plugin: planned next, reusing the same `fusion serve` API and diff-approval flow.
