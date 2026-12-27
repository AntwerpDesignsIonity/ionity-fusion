# Ionity Fusion — Free Cloud Stack, Security & POPIA/DPO Notes

> Scope: production site `https://ai.ionity.co.za` (Cloudflare Worker `ionity-fusion-ai` + Static Assets) and the deterministic Ionity-Neuro-Technology INT API on the same Worker.
> **Status honesty:** Cloudflare is connected and deployed (Worker + custom domain + `/api/neuro-technology/*` + `/api/roadmap/*` MCP, KV namespace `ionity-fusion-roadmap` binding `ROADMAP_KV`). Firebase, Auth0, Google Cloud (Cloud Run, BigQuery, Cloud Storage, FCM, Crashlytics, Observability) and VM hosting are **not provisioned by this repo** because they require the owner's account credentials, project IDs and provider terms acceptance. This document quotes only free tiers and gives the apply path; nothing here enables a paid resource.
> Verify all pricing/free-tier limits against each provider's current terms before enabling anything.

## 1. Connected now (free)

| Service | Status | Free-tier basis (verify current terms) |
| --- | --- | --- |
| Cloudflare Workers + Static Assets (`ionity-fusion-ai`) | **Live** — `ai.ionity.co.za`, version deployed via `scripts/deploy-site.ps1` | Workers Free: 100,000 requests/day, 10 ms CPU time per invocation; Static Assets requests/bandwidth free |
| Ionity-Neuro-Technology INT API (`/api/neuro-technology/health`, `/api/neuro-technology/plan`) | **Live** on Cloudflare Worker | Runs inside the same free Worker request budget; no storage, no external calls, deterministic |
| Cloudflare KV (`ionity-fusion-roadmap`, id `c0bdf5cd467943068f378a289892574e`) | **Live** - binding `ROADMAP_KV` stores server-side ai.ionity roadmap memory pushed from `roadmap.ionity` files (HTTP/MCP). Free tier: 100k reads/day, 1k writes/day, 1 GB storage (verify current terms). |
| Cloudflare Web Analytics (edge-injected beacon) | Allowed in CSP; enable/confirm in Cloudflare dashboard | Free, privacy-first aggregate analytics |
| MCP Hub (`mcp.ionity.co.za`) | **Verified reachable** (PDFPilot + federated SEO/Scope MCP) | Existing external service; update from its own source repo — no source in this repo |
| Terraform free-tier resources (KV, D1, R2, custom domain) | Declared in `infra/terraform/` — **plan only, not applied** | KV 100k reads/day · 1 GB; D1 5M rows read/day · 100k writes/day · 5 GB; R2 10 GB-month + zero egress (check current terms) |

## 2. Quote-only free tiers (owner action required)

| Capability | Free tier to use (verify current pricing/limits) | Needed to enable |
| --- | --- | --- |
| Firebase Spark (Auth, Firestore, Hosting) | Auth (email/Google) free; Firestore 1 GiB storage + daily read/write quotas; Hosting 10 GB storage / 360 MB/day transfer | Firebase project, `google-services.json` / web config, security rules (`docs/FIREBASE_RULES.txt`) |
| Firebase Cloud Messaging (FCM) | Push notifications free | Firebase project + APNs key (iOS) / FCM service account |
| Firebase Crashlytics | Crash reporting free | Firebase app + dSYM/ProGuard upload |
| Firebase Cloud Storage | ~5 GB-month free (Spark limits changed over time — verify) | Firebase project + rules |
| Auth0 (optional) | Free plan: ~25k MAU with social login; or keep Firebase Auth / local profiles | Tenant + allowed domains (default access: `@ionity.digital`, `@ionity.today`, `@ionity.co.za` — do not show these lists in UI) |
| Google Cloud Run | Monthly free allowance: ~2M requests, 360k GB-s, 180k vCPU-s (verify region) | GCP billing account with free-tier guardrails; container image |
| Google BigQuery | 1 TB queries/month + 10 GB storage free | GCP project + dataset (analytics/training metadata only, de-identified) |
| Google Cloud Storage | 5 GB-month Always Free in eligible regions (verify) | GCP project + bucket |
| Google Cloud Observability | Logging/metrics free allotments (e.g. ~50 GiB logs/month) | GCP project |
| Cloudflare Tunnel (Zero Trust) | Free tier: up to 50 users, no open inbound ports | `cloudflared` token/connector on the VM |
| Cloudflare D1 / KV / R2 / Analytics / Turnstile | Free as above | `infra/terraform` plan + apply |
| VM perma agent worker | Owner VM (not a cloud free tier) running `node tools/neuro-technology-worker.mjs` behind Cloudflare Tunnel | VM + systemd/pm2 service + tunnel token |

## 3. ML architecture (offline, opt-in, no slowdown)

- **No training in the request path.** Chat latency is untouched; Ionity-Neuro-Technology INT `/plan` is deterministic in-memory (< 1 ms budget, no network/db).
- **Raw AI logs stay separate.** Keep provider/agent raw transcripts in their own restricted store (never mixed into datasets, never in the repo). Access limited to DPO/owner.
- **De-identification before storage.** Emails, API tokens/keys and phone numbers are redacted by `strip_for_telemetry` (Rust) and `stripPersonal` (Ionity-Neuro-Technology INT) before anything is written.
- **AI Nest training flow** (existing app): opt-in "Allow sharing de-identified ML telemetry" writes stripped examples to `AEDi/<device>/<workspace>/telemetry/deidentified.jsonl` and deep-sharded `telemetry/firebase/deep/<aa>/<bb>/<id>.json` plus app-data `firebase_ml/deep/...` outbox with relation edges.
- **Knowledge Distillation — SFT with LoRA/QLoRA** (offline job, open-weight student models):
  1. Export only opted-in, stripped examples from the AI Nest dataset; keep a hash manifest and provenance.
  2. Format into instruction/response pairs; split train/validation; remove duplicates and near-duplicates.
  3. SFT with LoRA/QLoRA using open tooling (e.g. Hugging Face PEFT + TRL `SFTTrainer`, or Unsloth for low-VRAM GPUs); 4-bit QLoRA bases where hardware is constrained.
  4. Evaluate on held-out tasks (tool routing, RAG citation accuracy, policy refusal); publish metrics internally.
  5. Distill into the Ionity-Neuro-Technology INT symbolic rule tables + retrieval/GAT weights only after approval; version every artifact.
- **RAAW AI raw logs** are kept in a separate restricted namespace (owner/DPO only) and are never written into the AI Nest dataset or the public repo.
- **Cookie data** is never used by the static site; any future product use requires explicit consent, a cookie notice and POPIA lawful-basis review.

## 4. POPIA / GDPR / DPO checklist

- Lawful basis, purpose limitation, minimisation and retention limits documented per dataset.
- Data-subject rights (access, correction, deletion, objection) via DPO: `ai@ionity.today`.
- De-identification before ML use; opt-in only; no special personal information; cross-border transfer review for any cloud processor.
- Processor agreements and provider terms checked before enabling Firebase/Auth0/GCP/Cloudflare paid or locked features.
- Security baseline: HTTPS/HSTS, strict CSP, dependency scans, minimal secrets (owner env/vault only), branch protection, signed Windows binaries on roadmap.

## 5. Brand, licensing & contact

- **Brand:** Ionity Global (Pty) Ltd · `www.ionity.co.za` · `ai@ionity.today` · +27 646 999 877 · Centurion, Gauteng, South Africa.
- **Licences:** MIT core (OpenCode and open-source dependencies retain their notices) · expanded Ionity connector layer under **License AED 900** and **Policy 986 AED** · All Rights Reserved · Proudly South African.
- **Public contact / links:** only `www.ionity.co.za` (plus `index.ionity.co.za` / `seo.ionity.co.za` reference and the direct release asset downloads). Replace other development links with `https://www.ionity.co.za`.
