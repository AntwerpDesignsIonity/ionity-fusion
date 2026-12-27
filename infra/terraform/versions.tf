terraform {
  required_version = ">= 1.6.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 4.40"
    }
  }

  # Local state by default. For team use, configure an encrypted remote backend
  # (R2/S3 or Terraform Cloud) in backend.tf; never commit state or plan files.
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}
