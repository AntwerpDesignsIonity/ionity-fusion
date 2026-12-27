# Ionity Fusion — Terraform (Cloudflare free tier)

Production delivery remains `scripts/deploy-site.ps1` + Wrangler (`cloudflare/worker/wrangler.toml`): it uploads the Worker code and static `site/` assets to `ionity-fusion-ai` at `ai.ionity.co.za`. Terraform manages the **supporting Cloudflare resources** and domain wiring so infrastructure is reviewable, repeatable and versioned alongside `versions.json`.

## What these Terraform files manage

- **Adopt** the existing Workers KV namespace `ionity-fusion-roadmap` (`ROADMAP_KV`; `prevent_destroy = true`) using an `import` block — existing roadmap memory is preserved.
- **Workers Custom Domain** `ai.ionity.co.za` → existing Worker `ionity-fusion-ai` (toggle: `manage_worker_custom_domain`).
- **Optional free-tier supporting resources** (`manage_supporting_free_tier = true`): KV `ionity-fusion-cache`, D1 `ionity-fusion-db`, R2 `ionity-fusion-assets` (free allowances apply; confirm current Cloudflare limits before enabling).
- **Opt-in DNS records** for `mcp`, `index`, `seo`, `scope`, `notify`, `sso` through `var.dns_records` (empty by default; confirm target origins first). Never add `ai` while the Workers Custom Domain is enabled.
- **Outputs**: Worker name, custom domain, roadmap KV id, optional cache KV/D1/R2, and the live versions endpoint `https://ai.ionity.co.za/api/versions`.

It does **not** upload Worker code or static assets (Wrangler owns those) and declares **no paid resources**.

## Files

| File | Purpose |
| --- | --- |
| `versions.tf` | Terraform `>= 1.6`, Cloudflare provider `~> 4.40`, provider token input |
| `variables.tf` | Account/zone/worker ids, KV/R2 settings, opt-in DNS records and tags |
| `main.tf` | KV (with import), D1, R2, Workers Custom Domain and DNS records |
| `outputs.tf` | Ids, domain and versions endpoint |
| `terraform.tfvars.example` | Copy to `terraform.tfvars`; never commit secrets or state |
| `.github/workflows/terraform.yml` | CI `terraform fmt -check` + `validate` (plan is manual) |

## Plan first (never apply blindly)

```powershell
# Reuse the Workers-capable token from the environment (or set TF_VAR_cloudflare_api_token)
$env:TF_VAR_cloudflare_api_token = [Environment]::GetEnvironmentVariable('DNS IONITY GLOBAL CLOUDFLARE')
cd infra\terraform
Copy-Item terraform.tfvars.example terraform.tfvars   # fill in cloudflare_zone_id
terraform init
terraform fmt -recursive
terraform validate
terraform plan -out ionity.tfplan
# terraform apply ionity.tfplan   # only after reviewing the plan and free-tier resources
```

- **State:** local `terraform.tfstate` is git-ignored. Use an encrypted remote backend for shared/team runs; never commit state, plans or tokens.
- **Token scopes:** Workers Scripts:Edit, Workers Routes:Edit, Workers KV Storage:Edit, D1:Edit, R2:Edit, DNS:Edit for `ionity.co.za`.
- **Importing roadmap KV:** the `import` block in `main.tf` targets `c0bdf5cd467943068f378a289892574e`. If Cloudflare reports the namespace is already imported or the id changed, update `roadmap_kv_existing_id` or remove the block and import manually with `terraform import 'cloudflare_workers_kv_namespace.roadmap[0]' 6c0280c272d9755d9e9d38845ecca0db/c0bdf5cd467943068f378a289892574e`.
- **Versions:** every domain/subdomain version is listed in `versions.json`; Terraform outputs `versions_endpoint` for verification.
- **Free-tier docs:** Firebase, Auth0, Google Cloud (Cloud Run, BigQuery, Cloud Storage, FCM, Crashlytics, Observability) require the owner's provider accounts and credentials and are documented in `docs/CLOUD_FREE_STACK.md`.
