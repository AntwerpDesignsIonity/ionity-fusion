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
# Auth order: existing CLOUDFLARE_API_TOKEN / Workers token, then wrangler OAuth login.
# A token must have Account -> Workers Scripts: Edit + Workers Routes: Edit. If the token is
# missing or scoped only for DNS, the deploy falls back to the local wrangler OAuth session.
$env:CLOUDFLARE_ACCOUNT_ID = if ($env:CLOUDFLARE_ACCOUNT_ID) { $env:CLOUDFLARE_ACCOUNT_ID } else { "6c0280c272d9755d9e9d38845ecca0db" }
$env:WRANGLER_HIDE_BANNER = "true"
$env:WRANGLER_SEND_METRICS = "false"
# Node on Windows often prefers broken IPv6 routes to Cloudflare; prefer IPv4 so wrangler OAuth/API calls work.
if ($env:NODE_OPTIONS -notmatch 'dns-result-order') { $env:NODE_OPTIONS = (($env:NODE_OPTIONS, "--dns-result-order=ipv4first") | Where-Object { $_ }) -join ' ' }
$workersToken = [System.Environment]::GetEnvironmentVariable('DNS IONITY GLOBAL CLOUDFLARE')
if (-not $env:CLOUDFLARE_API_TOKEN -and $workersToken) { $env:CLOUDFLARE_API_TOKEN = $workersToken }
Push-Location $root
try {
  $deployArgs = @("--yes", "wrangler@4", "deploy", "--config", "cloudflare\worker\wrangler.toml")
  & npx @deployArgs
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    Write-Warning "Deploy with the environment API token failed (missing Workers Scripts edit permission?). Retrying with the wrangler OAuth session..."
    $savedToken = $env:CLOUDFLARE_API_TOKEN
    Remove-Item Env:CLOUDFLARE_API_TOKEN -ErrorAction SilentlyContinue
    try {
      & npx @deployArgs
      $code = $LASTEXITCODE
    } finally {
      if ($savedToken) { $env:CLOUDFLARE_API_TOKEN = $savedToken }
    }
  }
  if ($code -ne 0) {
    throw "Cloudflare deploy failed. Run 'npx wrangler@4 login' or set a CLOUDFLARE_API_TOKEN with Workers Scripts: Edit + Workers Routes: Edit."
  }
} finally {
  Pop-Location
}
Write-Host "Deployed site/ to Cloudflare Worker ionity-fusion-ai -> https://ai.ionity.co.za"
