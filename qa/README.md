# Ionity Fusion QA smoke test

`smoke.mjs` drives the real Windows app over WebView2 CDP (Playwright-core) and creates its own
throwaway workspace inside the OS temp folder — **no demo or dummy data is stored in this
repository**.

What it covers:

- first-run onboarding, vault creation and 6-item edge-sliding navigation drawer
- workspace opening, indexing, per-folder `.ionity.ai` notes, note viewer + append
- Memory & RAG tab (memories, links, retrieval)
- Connections → spring-loaded Quick Scan, auto-connect of an OpenCode connected account as Main AI,
  assigning AEDi, and a real role `Test` call
- MCP Tools → install + connect Memory graph, then deep **Test** (`initialize` + `tools/list` +
  read-only `tools/call read_graph`); catalog includes Canva, Slack, Figma, Atlassian and the nine
  Google Workspace remote servers
- Ionity Index sync + live `/api/rag` query
- AEDi Agents, real `Run review` (Code Reviewer + Security Reviewer) and `Enrich folder`, Runs tab,
  Automation settings (permission mode, budgets, path grants), Skills tab and custom skill creation
- Chat in AEDi mode with citations (running on the bundled OpenCode engine), Main AI using Ionity
  Index `[I]` context, Chat Canvas (files, images, relations graph, local file preview with exact
  local path, local CLI command execution with output), and Helpful feedback feeding the online ML
  pipeline (`ml/` artifacts + learning-profile memory)
- Settings: custom download folder, Vault & privacy SHA-256 integrity report, Google/Firebase cloud
  tab, legal pack + Ionity Index legal document
- encrypted export/import and wrong-passphrase rejection
- lock, wrong passphrase, unlock, dark theme

## Running it

```powershell
# 1. Build or install the app, then launch it with WebView2 remote debugging enabled:
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9222'
Start-Process 'dist\IonityFusion.exe'

# 2. From ionity-fusion/, on a clean app-data folder:
node qa/smoke.mjs
```

Requirements: Node 24, Playwright-core (`npm install`), an OpenCode engine with at least one
connected account (the test auto-connects the best OpenCode account it finds), internet access for
MCP package download and Ionity Index sync. The test never stores API keys in the repository.

## Extension smoke test (`extension-smoke.mjs`)

Drives the real Chrome/Chromium extension against a local test page and the packaged native bridge:

1. `pwsh scripts\install-native-host.ps1 -ExePath ..\dist\IonityFusion.exe`
2. Create a throwaway workspace folder and point
   `%APPDATA%\com.ionity.fusion\settings.json` at it: `{"active_workspace":"<path>"}` (no vault unlock
   needed for the bridge).
3. `$env:IONITY_EXT_WORKSPACE = "<path>"; node qa\extension-smoke.mjs`

Optional: set `IONITY_CHROMIUM` to a Chromium/Chrome executable that accepts `--load-extension`
(Playwright's bundled Chromium via `npx playwright install chromium` works; recent branded Chrome
builds restrict `--load-extension`). The test checks bridge ping, page + screenshot capture, offline
Tesseract OCR, Send to Fusion (`inbox/` + `.ionity.ai`) and the save-as-files fallback. It writes
only to the OS temp folder and the throwaway workspace.
