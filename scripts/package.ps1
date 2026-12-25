# Package the Ionity Fusion deliverables into ..\dist with SHA-256 checksums.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path (Split-Path -Parent $root) "dist"
New-Item -ItemType Directory -Force -Path $dist | Out-Null

$exe = Join-Path $root "src-tauri\target\release\ionity-fusion.exe"
$nsisDir = Join-Path $root "src-tauri\target\release\bundle\nsis"
$setup = Get-ChildItem -Path $nsisDir -Filter "*-setup.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not (Test-Path $exe)) { throw "Release executable not found: $exe. Run npm run build:app first." }

Copy-Item $exe (Join-Path $dist "IonityFusion.exe") -Force
# The portable EXE resolves its resources from <exe dir>\resources (legal pack, skills, brand, opencode.exe).
$resources = Join-Path $root "src-tauri\resources"
if (Test-Path $resources) {
    $targetResources = Join-Path $dist "resources"
    if (Test-Path $targetResources) { Remove-Item $targetResources -Recurse -Force }
    Copy-Item $resources $targetResources -Recurse -Force
}
if ($setup) {
    Copy-Item $setup.FullName (Join-Path $dist "Ionity Fusion_1.0.0_x64-setup.exe") -Force
} else {
    Write-Warning "NSIS setup executable not found in $nsisDir"
}

# Chrome/Edge capture extension (load unpacked or unzip) with bundled offline OCR engine.
$extDir = Join-Path $root "chrome-extension"
$extZip = Join-Path $dist "IonityFusion-chrome-extension.zip"
if (Test-Path $extDir) {
    if (Test-Path $extZip) { Remove-Item $extZip -Force }
    Compress-Archive -Path (Join-Path $extDir "*") -DestinationPath $extZip -CompressionLevel Optimal
}

$sums = @()
foreach ($file in Get-ChildItem $dist -File | Where-Object { $_.Extension -in ".exe", ".zip", ".pdf", ".vsix" } | Sort-Object Name) {
    $hash = (Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLower()
    $sums += "$hash  $($file.Name)"
    "{0,-42} {1,10:N1} MB  {2}" -f $file.Name, ($file.Length / 1MB), $hash
}
$sums | Set-Content (Join-Path $dist "SHA256SUMS.txt") -Encoding ascii
