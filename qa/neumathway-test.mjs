// Neumathway smoke test — deterministic neuro-symbolic plan + GAT-lite attention + de-identification.
import assert from "node:assert/strict";
import { planNeuroSymbolic, stripPersonal, tokenize } from "../cloudflare/worker/worker.mjs";

const plan = planNeuroSymbolic({
  query: "Build a RAG search over my folder memory, zip the docs and email johan@example.com key sk-abcdefghijklmnopqrstuvwxyz123456",
  nodes: [
    { id: "n1", label: "RAG folder memory vectors", kind: "concept" },
    { id: "n2", label: "Zip archive download", kind: "task" },
    { id: "n3", label: "Invoice colour palette", kind: "unrelated" },
  ],
  relations: [{ from: "n1", to: "n2", kind: "related" }],
});
assert.equal(plan.engine, "Ionity-Neuro-Technology INT/1");
assert.equal(plan.brand, "Ionity-Neuro-Technology INT");
assert.equal(plan.short_name, "INT");
assert.equal(plan.layer, "AEDi Framework");
assert.equal(plan.legacy_engine, "Neumathway/1");
assert.equal(plan.model_calls, 0);
assert.ok(plan.deterministic);
assert.ok(plan.symbols.some((s) => s.id === "rag_retrieval"));
assert.ok(plan.symbols.some((s) => s.id === "download_archive"));
assert.ok(plan.route.includes("retrieve_vectors") && plan.route.includes("create_archive"));
assert.ok(plan.guardrails.some((g) => g.id === "popia_gdpr"));
assert.ok(plan.graph_attention[0].score >= plan.graph_attention[plan.graph_attention.length - 1].score);
assert.ok(plan.deidentified_preview.includes("[EMAIL_REDACTED]"));
assert.ok(plan.deidentified_preview.includes("[TOKEN_REDACTED]"));
assert.ok(!plan.deidentified_preview.includes("johan@example.com"));
assert.ok(stripPersonal("call +27 82 123 4567").includes("[PHONE_REDACTED]"));
assert.deepEqual(tokenize("the RAG vector"), ["rag", "vector"]);
console.log("IONITY-NEURO-TECHNOLOGY INT SMOKE PASSED", JSON.stringify({ symbols: plan.symbols.map((s) => s.id), route: plan.route, top: plan.graph_attention[0] }));
