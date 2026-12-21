# Deploy the Ionity Fusion site to GitHub Pages (https://ai.ionity.co.za).
# Usage: pwsh scripts\deploy-site.ps1            # sync references PDF + publish gh-pages branch
#        pwsh scripts\deploy-site.ps1 -SkipDeploy # only refresh site\references.pdf
#        pwsh scripts\deploy-site.ps1 -Branch main # push main first if you changed site/ on main
param(
  [switch]$SkipDeploy,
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
    git -c user.name="Ionity Deploy" -c user.email="ai@ionity.today" commit -m "deploy: publish site to GitHub Pages (ai.ionity.co.za)" | Out-Host
    git push --force $Remote "HEAD:refs/heads/$Branch" | Out-Host
  } finally {
    Pop-Location
  }
} finally {
  Pop-Location
  git worktree remove --force $tmp 2>$null
  Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "Published site/ to $Remote $Branch. GitHub Pages serves https://ai.ionity.co.za (custom domain in site/CNAME)."
Write-Host "DNS: CNAME ai.ionity.co.za -> antwerpdesignsionity.github.io (DNS-only / unproxied recommended for GitHub Pages)."
