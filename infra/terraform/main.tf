terraform {
  required_version = ">= 1.6.0"
  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.40"
    }
  }
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}

# NOTE (free plan only):
# The Worker + Static Assets for ai.ionity.co.za are deployed by scripts/deploy-site.ps1
# (wrangler). Terraform here manages only free-tier supporting resources; run `terraform plan`
# first and never apply paid resources. Firebase/Auth0/GCP resources are intentionally not
# provisioned here because they require the owner's project credentials and terms acceptance.

resource "cloudflare_workers_kv_namespace" "fusion_cache" {
  account_id = var.cloudflare_account_id
  title      = "ionity-fusion-cache"
}

resource "cloudflare_d1_database" "fusion_db" {
  account_id = var.cloudflare_account_id
  name       = "ionity-fusion-db"
}

resource "cloudflare_r2_bucket" "fusion_assets" {
  account_id = var.cloudflare_account_id
  name       = "ionity-fusion-assets"
  location   = var.r2_location
}

# Custom domain route (the Worker must already exist — deploy with wrangler first).
resource "cloudflare_workers_custom_domain" "fusion_ai" {
  zone_id     = var.cloudflare_zone_id
  hostname    = var.site_hostname
  service     = var.worker_name
  environment = "production"
}

output "kv_namespace_id" {
  value = cloudflare_workers_kv_namespace.fusion_cache.id
}

output "d1_database_id" {
  value = cloudflare_d1_database.fusion_db.id
}

output "r2_bucket_name" {
  value = cloudflare_r2_bucket.fusion_assets.name
}

output "site_url" {
  value = "https://${var.site_hostname}/"
}
