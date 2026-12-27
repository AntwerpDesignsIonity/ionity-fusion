# Ionity versions, domains & changelogs

`versions.json` at the repository root is the single source of truth for Ionity platform and domain versions. It is copied to `site/versions.json`, `site/.well-known/ionity-versions.json`, served live at:

- `https://ai.ionity.co.za/versions.json`
- `https://ai.ionity.co.za/.well-known/ionity-versions.json`
- `https://ai.ionity.co.za/api/versions`

and shown in the footer + changelog table on `https://ai.ionity.co.za/changelog.html`.

## Versioning policy

- **Apps, CLI, SDKs, extensions, Worker, MCP services:** Semantic Versioning (`MAJOR.MINOR.PATCH`). The current Ionity Fusion release is **1.0.0** (build 2026-12-27) with the maintenance stream recorded in [`CHANGELOG.md`](../CHANGELOG.md).
- **Corporate web properties:** calendar versions (`YYYY.MM`), currently **2026.12**.
- **Schemas:** explicit schema ids (`ionity.versions/1`, `ionity.roadmap/1`, `ionity.roadmap.remote/1`, `ionity.ai/1.0`, `ionity-vault/1`).
- Every domain/subdomain has a changelog in [`changelogs/`](../changelogs/) referenced from `versions.json`.
- Run `npm run test:versions` (or `node qa/versions-test.mjs`) after changing a version or domain. `fusion versions` and `fusion changelog` print the registry and changelog from the CLI.

## Domains and subdomains

| Host | Current version | Role | Changelog |
| --- | --- | --- | --- |
| `ionity.co.za` | `2026.12` | Corporate apex domain | [`changelogs/ionity.co.za.md`](../changelogs/ionity.co.za.md) |
| `www.ionity.co.za` | `2026.12` | Corporate website, legal & contact | [`changelogs/www.ionity.co.za.md`](../changelogs/www.ionity.co.za.md) |
| `ai.ionity.co.za` | `1.0.0` (build 2026-12-27) | Ionity Fusion site, INT API, roadmap memory & MCP | [`changelogs/ai.ionity.co.za.md`](../changelogs/ai.ionity.co.za.md) |
| `mcp.ionity.co.za` | `1.0.1` | Ionity MCP Hub (PDFPilot, SEOPilot, Scope, Sky, NFT, TaxPilot, Scraper) | [`changelogs/mcp.ionity.co.za.md`](../changelogs/mcp.ionity.co.za.md) |
| `index.ionity.co.za` | `1.0.0` | Ionity Index corpus, RAG and public knowledge | [`changelogs/index.ionity.co.za.md`](../changelogs/index.ionity.co.za.md) |
| `seo.ionity.co.za` | `1.0.0` | SEOPilot zero-mutation SEO/AEO audits | [`changelogs/seo.ionity.co.za.md`](../changelogs/seo.ionity.co.za.md) |
| `scope.ionity.co.za` | `1.0.0` | Scope forensic software analysis workbench | [`changelogs/scope.ionity.co.za.md`](../changelogs/scope.ionity.co.za.md) |
| `notify.ionity.co.za` | `1.0.0` | Ionity Notify Studio cloud portal | [`changelogs/notify.ionity.co.za.md`](../changelogs/notify.ionity.co.za.md) |
| `sso.ionity.co.za` | `1.0.0` | Ionity SSO portal | [`changelogs/sso.ionity.co.za.md`](../changelogs/sso.ionity.co.za.md) |
| `ionity.today` | `2026.12` | Corporate identity and DPO email domain | [`changelogs/ionity.today.md`](../changelogs/ionity.today.md) |
| `ionity.digital` | `2026.12` | Corporate identity domain | [`changelogs/ionity.digital.md`](../changelogs/ionity.digital.md) |

## Components

| Component | Version |
| --- | --- |
| Desktop app (Cargo / Tauri / root package) | `1.0.0` |
| Ionity AETHER profile avatar generator | `1.0.0` |
| CLI / Python SDK / TypeScript SDK / VS Code extension / Chrome extension | `1.0.0` |
| Cloudflare Worker (`ionity-fusion-ai`) | `1.0.0` |
| Ionity-Neuro-Technology INT engine | `INT/1` |
| ai.ionity roadmap MCP server | `2.0.0` |
| Roadmap schema | `ionity.roadmap/1` |
| ai.ionity folder memory schema | `ionity.ai/1.0` |
| Vault crypto schema | `ionity-vault/1` |
| Legal pack / AI terms | `IF-LEGAL-2026.1` / `IF-AI-TERMS-2026.1` |

Version sources: `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `cli/package.json`, `cli/lib/engine.mjs`, `sdk/python/pyproject.toml`, `sdk/typescript/package.json`, `extensions/vscode/package.json`, `chrome-extension/manifest.json`, `server.json`, `cloudflare/worker/worker.mjs`, `scripts/build_site_pages.py`, and `versions.json`.
