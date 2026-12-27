# Neumathway is now Ionity-Neuro-Technology INT

This file is kept only for backward compatibility. The engine formerly called **Neumathway** has been rebranded to **Ionity-Neuro-Technology INT** (short name **INT**) and works with the AEDi Framework and any AI system.

- Canonical documentation: [IONITY_NEURO_TECHNOLOGY.md](IONITY_NEURO_TECHNOLOGY.md)
- Live explainer: https://ai.ionity.co.za/neuro-technology
- Canonical endpoints:
  - `GET https://ai.ionity.co.za/api/neuro-technology/health`
  - `POST https://ai.ionity.co.za/api/neuro-technology/plan`
  - MCP: `https://ai.ionity.co.za/api/roadmap/mcp` (alias `/api/neuro-technology/mcp`)
- Legacy aliases still working:
  - `GET https://ai.ionity.co.za/api/neumathway/health`
  - `POST https://ai.ionity.co.za/api/neumathway/plan`
  - VM worker: `tools/neumathway-worker.mjs` (alias of `tools/neuro-technology-worker.mjs`)
- Engine id: `Ionity-Neuro-Technology INT/1`; responses include `legacy_engine: "Neumathway/1"`.
- Tests: `node qa/neumathway-test.mjs` (legacy file name, updated expectations) and `node qa/roadmap-test.mjs` (INT + ai.ionity Roadmap MCP).
