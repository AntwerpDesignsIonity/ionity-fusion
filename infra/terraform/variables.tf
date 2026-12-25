variable "cloudflare_api_token" {
  description = "Cloudflare API token (Workers Scripts:Edit, Workers Routes:Edit, D1:Edit, Workers KV Storage:Edit, R2:Edit)"
  type        = string
  sensitive   = true
}

variable "cloudflare_account_id" {
  description = "Cloudflare account id"
  type        = string
  default     = "6c0280c272d9755d9e9d38845ecca0db"
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone id for ionity.co.za"
  type        = string
  default     = "d1c9e85783d714e3e3d5ebac4a558042"
}

variable "worker_name" {
  description = "Existing Worker deployed by wrangler (Wrangler config: cloudflare/worker/wrangler.toml)"
  type        = string
  default     = "ionity-fusion-ai"
}

variable "site_hostname" {
  description = "Custom domain for the site"
  type        = string
  default     = "ai.ionity.co.za"
}

variable "r2_location" {
  description = "R2 bucket location hint (free tier: 10 GB-month storage, zero egress)"
  type        = string
  default     = "WEUR"
}
