# Neumathway — Static Neuro-Symbolic Agent Layer

Neumathway is a deterministic, static neuro-symbolic layer for Ionity Fusion and the ai.ionity.co.za Worker. It is **not** a second LLM and adds no latency to AI chat turns.

## What it does

1. **Symbolic intent routing** — rule table maps requests to tags and tool routes:
   - download/archive → `resolve_target → fetch_assets → verify_integrity → create_archive → verify_on_disk`
   - forensics/malware → `dropzone_inspect → scope_analyze → classify_findings → quarantine_deep`
   - RAG/memory → `retrieve_vectors → rank_hybrid → attach_citations → update_memory`
   - code/engineering → `inspect_workspace → plan_change → apply_edit → run_tests → summarize_diff`
   - cloud/infra, product design, tasks/notify, MCP tools
2. **GAT-lite graph attention** — over the supplied knowledge graph (`nodes`, `relations`), scores nodes by symbolic token overlap plus 1-hop neighbour attention (`0.78 · own + 0.22 · neighbour_avg`) and returns ranked focus nodes + relations; connects folder memory, RAG chunks and tool/capability relations.
3. **Policy guardrails** — deterministic POPIA/GDPR/WIPO rules, identity lock (AEDi cannot be renamed/restructured), opt-in consent only.
4. **De-identification preview** — strips emails, API tokens and phone numbers before returning any preview or writing datasets.

## Endpoints (live)

- `GET https://ai.ionity.co.za/api/neumathway/health`
- `POST https://ai.ionity.co.za/api/neumathway/plan`
  ```json
  {
    "query": "build a RAG search over my folder and zip the docs",
    "nodes": [{ "id": "n1", "label": "RAG folder memory", "kind": "concept" }],
    "relations": [{ "from": "n1", "to": "n2", "kind": "related" }]
  }
  ```
  Response: `{ ok, engine: "Neumathway/1", deterministic: true, deidentified_preview, symbols, route, guardrails, graph_attention, relations, hints, latency_budget_ms: 1 }`

## Hosting

- **Cloudflare Worker (free):** handled by `cloudflare/worker/worker.mjs` in front of static assets; deployed by `scripts/deploy-site.ps1`.
- **VM perma agent worker:** `node tools/neumathway-worker.mjs --port 8790` exposes `/health` and `POST /plan` (no external dependencies; bind to `127.0.0.1` and put behind Cloudflare Tunnel). Use systemd/pm2 for restart; never expose the port directly.
- **CLI one-shot:** `node tools/neumathway-worker.mjs --once '{"query":"zip my docs"}'`

## Verification

`node qa/neumathway-test.mjs` asserts routing, graph attention ordering, redaction and guardrails.
