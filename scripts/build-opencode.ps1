# Build the OpenCode engine used by Ionity Fusion and place it in src-tauri/resources/opencode/.
# Usage (from the ionity-fusion repository root):
#   pwsh scripts/build-opencode.ps1
# Requires: git, PowerShell 7, internet access. Downloads Bun 1.4.4 locally (the OpenCode 2.6.6 build script requires ^1.4.4).
param(
  [string]$OpenCodeRepo = "https://github.com/AntwerpDesignsIonity/opencode.git",
  [string]$WorkDir = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $WorkDir) { $WorkDir = Join-Path (Split-Path -Parent $root) ".opencode-engine-build" }
$toolsDir = Join-Path $WorkDir "tools"
$srcDir = Join-Path $WorkDir "opencode"
$bunDir = Join-Path $toolsDir "bun-1.4.4"
$bunExe = Join-Path $bunDir "bun-windows-x64\bun.exe"

New-Item -ItemType Directory -Force -Path $WorkDir, $toolsDir | Out-Null
if (-not (Test-Path $srcDir)) {
  git clone --depth 1 $OpenCodeRepo $srcDir
}
if (-not (Test-Path $bunExe)) {
  $zip = Join-Path $toolsDir "bun-1.4.4.zip"
  Invoke-WebRequest -Uri "https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-windows-x64.zip" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $bunDir -Force
}
Push-Location $srcDir
& $bunExe install --frozen-lockfile
Pop-Location
Push-Location (Join-Path $srcDir "packages\cli")
& $bunExe run script/build.ts --single --skip-web-ui --skip-install --outdir=dist-fusion
Pop-Location
$built = Join-Path $srcDir "packages\cli\dist-fusion\cli-windows-x64\bin\opencode.exe"
if (-not (Test-Path $built)) { throw "OpenCode build did not produce $built" }
$targetDir = Join-Path $root "src-tauri\resources\opencode"
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
Copy-Item $built (Join-Path $targetDir "opencode.exe") -Force
Write-Host "Copied OpenCode engine to $(Join-Path $targetDir 'opencode.exe')"
