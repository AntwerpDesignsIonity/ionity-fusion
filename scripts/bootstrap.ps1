# One-command local bootstrap for Ionity Fusion (Windows x64, PowerShell 7).
# Builds the OpenCode engine, installs dependencies, builds the app + installer and packages ..\dist.
#   pwsh scripts/bootstrap.ps1            # full build
#   pwsh scripts/bootstrap.ps1 -SkipEngine  # reuse existing src-tauri/resources/opencode/opencode.exe
param(
  [switch]$SkipEngine,
  [switch]$SkipInstaller
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Need($cmd, $hint) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "Missing '$cmd'. $hint" }
}
Need node "Install Node.js 24+ (https://nodejs.org)."
Need npm "Install npm 11+."
Need cargo "Install Rust stable (x86_64-pc-windows-msvc) + Visual Studio 2022 C++ build tools: https://rustup.rs."
Need git "Install Git for Windows."

if (-not $SkipEngine) {
  Write-Host "==> Building OpenCode engine (Bun 1.4.4 + AntwerpDesignsIonity/opencode)" -ForegroundColor Cyan
  & pwsh -NoProfile -File (Join-Path $PSScriptRoot "build-opencode.ps1")
  if ($LASTEXITCODE -ne 0) { throw "OpenCode engine build failed." }
}
$engine = Join-Path $root "src-tauri\resources\opencode\opencode.exe"
if (-not (Test-Path $engine)) { throw "OpenCode engine missing at $engine. Run without -SkipEngine or copy opencode.exe there." }

Write-Host "==> Installing npm dependencies" -ForegroundColor Cyan
npm ci
if ($LASTEXITCODE -ne 0) { npm install }

Write-Host "==> Running Rust tests" -ForegroundColor Cyan
cargo test --manifest-path src-tauri\Cargo.toml
if ($LASTEXITCODE -ne 0) { throw "Rust tests failed." }

Write-Host "==> Building frontend + release installer" -ForegroundColor Cyan
if ($SkipInstaller) {
  npm run build
  cargo build --release --manifest-path src-tauri\Cargo.toml
} else {
  npm run build:app
  if ($LASTEXITCODE -ne 0) { throw "Tauri build failed." }
}

Write-Host "==> Packaging deliverables into ..\dist" -ForegroundColor Cyan
& pwsh -NoProfile -File (Join-Path $PSScriptRoot "package.ps1")
Write-Host "Done. Installer and portable EXE are in $(Join-Path (Split-Path -Parent $root) 'dist')." -ForegroundColor Green
