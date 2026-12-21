# Deploy the Ionity Fusion site (https://ai.ionity.co.za) to Cloudflare Workers Static Assets.
# Usage: pwsh scripts\deploy-site.ps1            # sync references PDF + deploy
#        pwsh scripts\deploy-site.ps1 -SkipDeploy # only refresh site\references.pdf
param([switch]$SkipDeploy)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$pdfCandidates = @(
  (Join-Path (Split-Path -Parent $root) "dist\Ionity-Global-Johan-van-Antwerp-References.pdf"),
  (Join-Path $root "dist\Ionity-Global-Johan-van-Antwerp-References.pdf")
)
$pdf = $pdfCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($pdf) {
  Copy-Item $pdf (Join-Path $root "site\references.pdf") -Force
  Write-Host "Synced references PDF into site\references.pdf"
} else {
  Write-Warning "References PDF not found in deliverables dist; deploying site without refreshing site\references.pdf"
}
if ($SkipDeploy) { exit 0 }
$env:WRANGLER_HIDE_BANNER = "true"
$env:WRANGLER_SEND_METRICS = "false"
Push-Location $root
try {
  npx --yes wrangler@4 deploy --config cloudflare\worker\wrangler.toml
} finally {
  Pop-Location
}
