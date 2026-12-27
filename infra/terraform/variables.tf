variable "cloudflare_api_token" {
  description = "Cloudflare API token with Workers Scripts:Edit, Workers Routes:Edit, Workers KV Storage:Edit, D1:Edit, R2:Edit and DNS:Edit for the Ionity zone. Pass via TF_VAR_cloudflare_api_token or CLOUDFLARE_API_TOKEN."
  type        = string
  sensitive   = true
  default     = null
}

variable "cloudflare_account_id" {
  description = "Cloudflare account id that owns the Ionity zone and the ionity-fusion-ai Worker."
  type        = string
  default     = "6c0280c272d9755d9e9d38845ecca0db"
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone id for ionity.co.za."
  type        = string
}

variable "zone_name" {
  description = "Apex zone managed by this stack."
  type        = string
  default     = "ionity.co.za"
}

variable "worker_name" {
  description = "Existing Cloudflare Worker that serves ai.ionity.co.za (deployed by scripts/deploy-site.ps1 / Wrangler). Terraform does not upload Worker code or static assets."
  type        = string
  default     = "ionity-fusion-ai"
}

variable "worker_environment" {
  description = "Workers custom domain environment."
  type        = string
  default     = "production"
}

variable "manage_worker_custom_domain" {
  description = "Attach ai.ionity.co.za to the existing Worker as a Workers Custom Domain."
  type        = bool
  default     = true
}

variable "roadmap_kv_existing_id" {
  description = "Existing KV namespace id for ionity-fusion-roadmap (used by the import block; override if the namespace was recreated)."
  type        = string
  default     = "c0bdf5cd467943068f378a289892574e"
}

variable "manage_supporting_free_tier" {
  description = "Create the free-tier supporting cache KV, D1 database and R2 bucket documented in docs/CLOUD_FREE_STACK.md."
  type        = bool
  default     = false
}

variable "r2_location" {
  description = "R2 location hint for ionity-fusion-assets."
  type        = string
  default     = "WEUR"
}

variable "dns_records" {
  description = "Optional DNS records to manage in ionity.co.za. Keys are record names (e.g. 'mcp', 'seo', '@', 'www'). Leave empty to avoid touching existing DNS. Do not add ai.ionity.co.za here when manage_worker_custom_domain is true (the Workers custom domain owns it)."
  type = map(object({
    type    = string
    content = string
    proxied = optional(bool, true)
    ttl     = optional(number, 1)
    comment = optional(string, "Managed by Ionity Fusion Terraform")
  }))
  default = {}
}

variable "labels" {
  description = "Tags/labels applied to created resources where supported."
  type        = map(string)
  default = {
    project   = "ionity-fusion"
    owner     = "ionity-global"
    managedBy = "terraform"
    policy    = "986-aed"
  }
}
