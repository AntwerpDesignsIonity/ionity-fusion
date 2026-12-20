#!/usr/bin/env bash
# One-command Linux bootstrap for Ionity Fusion (Ubuntu 22.04/24.04 or similar).
#   bash scripts/bootstrap.sh              # engine + npm + tests + deb/AppImage build + package
#   SKIP_ENGINE=1 bash scripts/bootstrap.sh
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
for cmd in node npm cargo git curl; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Missing '$cmd'. Install Node.js 24+, Rust stable, git, curl first." >&2; exit 1; }
done
if [ "${SKIP_ENGINE:-0}" != "1" ]; then
  bash scripts/build-opencode.sh
fi
if [ ! -f src-tauri/resources/opencode/opencode ]; then
  echo "OpenCode Linux engine missing at src-tauri/resources/opencode/opencode" >&2; exit 1
fi
npm ci || npm install
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
npx tauri build --bundles deb,appimage
DIST="../dist-linux"; mkdir -p "$DIST"
cp src-tauri/target/release/ionity-fusion "$DIST/IonityFusion-linux-x64"
cp src-tauri/target/release/bundle/deb/*.deb "$DIST/" 2>/dev/null || true
cp src-tauri/target/release/bundle/appimage/*.AppImage "$DIST/" 2>/dev/null || true
(cd "$DIST" && sha256sum "Ionity Fusion_1.0.0_amd64.AppImage" "Ionity Fusion_1.0.0_amd64.deb" IonityFusion-linux-x64 2>/dev/null > SHA256SUMS-linux.txt || sha256sum *.AppImage *.deb IonityFusion-linux-x64 > SHA256SUMS-linux.txt)
echo "Linux deliverables written to $DIST (checksums: SHA256SUMS-linux.txt)"
