# Ionity Fusion — Cloudflare free-tier infrastructure
# Worker code + static assets are deployed by Wrangler (scripts/deploy-site.ps1);
# Terraform manages/adopts the supporting Cloudflare resources and DNS/domain wiring.

locals {
  tags = merge(var.labels, { zone = var.zone_name })
}

# Adopt the existing roadmap KV namespace used by /api/roadmap/* and MCP.
# The import block is supported by Terraform >= 1.5 and is safe to keep in source:
# if the namespace is already in state Terraform skips the import.
import {
  to = cloudflare_workers_kv_namespace.roadmap
  id = "${var.cloudflare_account_id}/${var.roadmap_kv_existing_id}"
}

resource "cloudflare_workers_kv_namespace" "roadmap" {
  account_id = var.cloudflare_account_id
  title      = "ionity-fusion-roadmap"

  lifecycle {
    prevent_destroy = true
  }
}

resource "cloudflare_workers_kv_namespace" "cache" {
  count = var.manage_supporting_free_tier ? 1 : 0

  account_id = var.cloudflare_account_id
  title      = "ionity-fusion-cache"
}

resource "cloudflare_d1_database" "fusion" {
  count = var.manage_supporting_free_tier ? 1 : 0

  account_id = var.cloudflare_account_id
  name       = "ionity-fusion-db"
}

resource "cloudflare_r2_bucket" "assets" {
  count = var.manage_supporting_free_tier ? 1 : 0

  account_id = var.cloudflare_account_id
  name       = "ionity-fusion-assets"
  location   = var.r2_location
}

# Workers Custom Domain: ai.ionity.co.za -> existing ionity-fusion-ai Worker.
resource "cloudflare_workers_custom_domain" "ai" {
  count = var.manage_worker_custom_domain ? 1 : 0

  zone_id     = var.cloudflare_zone_id
  hostname    = "ai.${var.zone_name}"
  service     = var.worker_name
  environment = var.worker_environment
}

# Opt-in DNS records for other Ionity subdomains (empty by default).
# Add entries in terraform.tfvars after confirming the target origins.
resource "cloudflare_record" "subdomains" {
  for_each = var.dns_records

  zone_id         = var.cloudflare_zone_id
  name            = each.key
  type            = each.value.type
  content         = each.value.content
  proxied         = each.value.proxied
  ttl             = each.value.proxied ? 1 : each.value.ttl
  comment         = each.value.comment
  allow_overwrite = true
}
