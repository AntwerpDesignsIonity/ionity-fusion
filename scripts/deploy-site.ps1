# Deploy the Ionity Fusion site (site/) to https://ai.ionity.co.za.
# Default: Cloudflare Worker Static Assets ("ionity-fusion-ai", custom domain ai.ionity.co.za).
# Usage: pwsh scripts\deploy-site.ps1                # sync references PDF + deploy to Cloudflare
#        pwsh scripts\deploy-site.ps1 -SkipDeploy    # only refresh site\references.pdf
#        pwsh scripts\deploy-site.ps1 -GitHubPages   # publish the site/ mirror to the gh-pages branch
# Token: uses CLOUDFLARE_API_TOKEN, or the Workers-scoped token stored in the
# "DNS IONITY GLOBAL CLOUDFLARE" environment variable on this PC. The token needs
# Account -> Workers Scripts: Edit and Workers Routes: Edit.
param(
  [switch]$SkipDeploy,
  [switch]$GitHubPages,
  [string]$Remote = "origin",
  [string]$Branch = "gh-pages"
)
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
if (-not (Test-Path (Join-Path $root "site\CNAME"))) {
  Set-Content -Path (Join-Path $root "site\CNAME") -Value "ai.ionity.co.za" -Encoding ascii
}
if (-not (Test-Path (Join-Path $root "site\.nojekyll"))) {
  Set-Content -Path (Join-Path $root "site\.nojekyll") -Value "" -Encoding ascii
}
if ($SkipDeploy) { exit 0 }

if ($GitHubPages) {
  $tmp = Join-Path $env:TEMP ("ionity-gh-pages-" + [guid]::NewGuid().ToString("N"))
  Push-Location $root
  try {
    git worktree add --detach $tmp | Out-Host
    Push-Location $tmp
    try {
      git rm -rf --quiet .
      Get-ChildItem -Force | Where-Object { $_.Name -ne ".git" } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
      Copy-Item (Join-Path $root "site\*") $tmp -Recurse -Force
      Copy-Item (Join-Path $root "site\.nojekyll") $tmp -Force
      git add -A
      git -c user.name="Ionity Deploy" -c user.email="ai@ionity.today" commit -m "deploy: publish site mirror to GitHub Pages" | Out-Host
      git push --force $Remote "HEAD:refs/heads/$Branch" | Out-Host
    } finally {
      Pop-Location
    }
  } finally {
    Pop-Location
    git worktree remove --force $tmp 2>$null
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Host "Published site/ mirror to $Remote $Branch (https://antwerpdesignsionity.github.io/ionity-fusion/)."
  exit 0
}

# Default: Cloudflare Worker Static Assets with custom domain ai.ionity.co.za.
$workersToken = [System.Environment]::GetEnvironmentVariable('DNS IONITY GLOBAL CLOUDFLARE')
if ($workersToken) {
  $env:CLOUDFLARE_API_TOKEN = $workersToken
} elseif (-not $env:CLOUDFLARE_API_TOKEN) {
  throw "Set CLOUDFLARE_API_TOKEN (Workers Scripts: Edit + Workers Routes: Edit) or run 'npx wrangler@4 login' and unset the API token."
}
$env:CLOUDFLARE_ACCOUNT_ID = if ($env:CLOUDFLARE_ACCOUNT_ID) { $env:CLOUDFLARE_ACCOUNT_ID } else { "6c0280c272d9755d9e9d38845ecca0db" }
$env:WRANGLER_HIDE_BANNER = "true"
$env:WRANGLER_SEND_METRICS = "false"
Push-Location $root
try {
  npx --yes wrangler@4 deploy --config cloudflare\worker\wrangler.toml
} finally {
  Pop-Location
}
Write-Host "Deployed site/ to Cloudflare Worker ionity-fusion-ai -> https://ai.ionity.co.za"
