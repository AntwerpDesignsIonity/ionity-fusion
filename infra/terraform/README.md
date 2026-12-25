# Ionity Fusion — Terraform (Cloudflare free tier)

The production site and Neumathway API are already deployed as a Cloudflare Worker with Static Assets by `scripts/deploy-site.ps1` using `cloudflare/worker/wrangler.toml`.

This Terraform root provisions **free-tier supporting resources only** for the Cloudflare account:

- Workers KV namespace `ionity-fusion-cache` (free: 100k reads/day, 1k writes/day, 1 GB)
- D1 database `ionity-fusion-db` (free: 5M rows read/day, 100k rows written/day, 5 GB)
- R2 bucket `ionity-fusion-assets` (free: 10 GB-month, zero egress; check current terms)
- Custom domain route `ai.ionity.co.za` → existing Worker `ionity-fusion-ai`

## Plan first (never apply blindly)

```powershell
$env:CLOUDFLARE_API_TOKEN = [Environment]::GetEnvironmentVariable('DNS IONITY GLOBAL CLOUDFLARE')
cd infra\terraform
terraform init
terraform plan
# terraform apply   # only after the plan is reviewed and free-tier resources are confirmed
```

Requires Terraform >= 1.6 and the Cloudflare provider `~> 4.40`. No paid resources are declared here.
Firebase, Auth0, Google Cloud (Cloud Run, BigQuery, Cloud Storage, FCM, Crashlytics, Observability) require the owner's provider accounts and credentials and are documented (with free-tier quotes and a POPIA/DPO checklist) in `docs/CLOUD_FREE_STACK.md`.
