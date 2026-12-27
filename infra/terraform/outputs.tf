output "zone_name" {
  description = "Managed Cloudflare zone."
  value       = var.zone_name
}

output "worker_name" {
  description = "Existing Worker serving ai.ionity.co.za."
  value       = var.worker_name
}

output "ai_custom_domain" {
  description = "Workers Custom Domain attached to ai.ionity.co.za."
  value       = var.manage_worker_custom_domain ? cloudflare_workers_custom_domain.ai[0].hostname : null
}

output "roadmap_kv_namespace_id" {
  description = "KV namespace id for ionity-fusion-roadmap (ROADMAP_KV binding)."
  value       = cloudflare_workers_kv_namespace.roadmap.id
}

output "cache_kv_namespace_id" {
  description = "Optional cache KV namespace id (when supporting free-tier resources are enabled)."
  value       = var.manage_supporting_free_tier ? cloudflare_workers_kv_namespace.cache[0].id : null
}

output "d1_database_id" {
  description = "Optional D1 database id."
  value       = var.manage_supporting_free_tier ? cloudflare_d1_database.fusion[0].id : null
}

output "r2_bucket_name" {
  description = "Optional R2 bucket name."
  value       = var.manage_supporting_free_tier ? cloudflare_r2_bucket.assets[0].name : null
}

output "versions_endpoint" {
  description = "Live platform/domain version registry."
  value       = "https://ai.${var.zone_name}/api/versions"
}
