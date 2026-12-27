#!/usr/bin/env node
// Legacy alias for Ionity-Neuro-Technology INT (formerly Neumathway).
// The canonical worker is tools/neuro-technology-worker.mjs; both names run the same engine.
// Routes kept for compatibility: /api/neumathway/health and /api/neumathway/plan.
import "./neuro-technology-worker.mjs";
export { server, planNeuroSymbolic } from "./neuro-technology-worker.mjs";
