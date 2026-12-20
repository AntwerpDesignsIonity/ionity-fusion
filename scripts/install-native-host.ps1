# Register the Ionity Fusion native messaging host for Chrome, Edge, Chromium and Brave (current user).
# Usage:
#   pwsh -NoProfile -File scripts\install-native-host.ps1 -ExePath "..\dist\IonityFusion.exe"
#   pwsh -NoProfile -File scripts\install-native-host.ps1 -ExePath "..\dist\IonityFusion.exe" -Unregister
param(
  [string]$ExePath = "",
  [string]$ExtensionId = "opojoiifndlojbpiknledokhlcfinahn",
  [switch]$Unregister
)
$ErrorActionPreference = "Stop"
$hostName = "com.ionity.fusion.bridge"
$manifestDir = Join-Path $env:APPDATA "IonityFusion"
$manifestPath = Join-Path $manifestDir "$hostName.json"
$providers = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$hostName",
  "HKCU:\Software\Chromium\NativeMessagingHosts\$hostName",
  "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$hostName"
)
if ($Unregister) {
  foreach ($key in $providers) { if (Test-Path $key) { Remove-Item -Path $key -Recurse -Force } }
  if (Test-Path $manifestPath) { Remove-Item -Path $manifestPath -Force }
  Write-Host "Removed Ionity Fusion native messaging host registration."
  exit 0
}
if (-not $ExePath) {
  $candidates = @(
    (Join-Path $PSScriptRoot "..\dist\IonityFusion.exe"),
    (Join-Path $env:LOCALAPPDATA "Ionity Fusion\ionity-fusion.exe"),
    (Join-Path $PSScriptRoot "..\..\dist\IonityFusion.exe")
  )
  $ExePath = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $ExePath -or -not (Test-Path $ExePath)) { throw "IonityFusion.exe not found. Pass -ExePath <path to IonityFusion.exe>." }
$exeFull = (Resolve-Path $ExePath).Path
New-Item -ItemType Directory -Force -Path $manifestDir | Out-Null
$manifest = [ordered]@{
  name = $hostName
  description = "Ionity Fusion capture bridge (Chrome/Edge extension to workspace inbox and .ionity.ai)"
  path = $exeFull
  type = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$manifest | ConvertTo-Json -Depth 4 | Set-Content -Path $manifestPath -Encoding UTF8 -NoNewline
foreach ($key in $providers) {
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name "(Default)" -Value $manifestPath
}
Write-Host "Native messaging host registered:"
Write-Host "  Host:        $hostName"
Write-Host "  Extension:   $ExtensionId"
Write-Host "  Executable:  $exeFull"
Write-Host "  Manifest:    $manifestPath"
Write-Host "Load the unpacked extension from chrome-extension\ or IonityFusion-chrome-extension.zip, then press Capture page."
