#!/usr/bin/env bash
# Build the OpenCode engine for Linux and place it in src-tauri/resources/opencode/opencode.
# Usage (from the ionity-fusion repository root):
#   bash scripts/build-opencode.sh
# Requires: git, curl, unzip, Node.js 24+, internet access. Downloads Bun 1.4.4 into .opencode-engine-build/.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OPENCODE_REPO="${OPENCODE_REPO:-https://github.com/AntwerpDesignsIonity/opencode.git}"
WORK_DIR="${WORK_DIR:-$(cd "$ROOT/.." && pwd)/.opencode-engine-build}"
TOOLS_DIR="$WORK_DIR/tools"
SRC_DIR="$WORK_DIR/opencode"
BUN_DIR="$TOOLS_DIR/bun-1.4.4"
BUN_EXE="$BUN_DIR/bun-linux-x64/bun"

mkdir -p "$WORK_DIR" "$TOOLS_DIR"
if [ ! -d "$SRC_DIR/.git" ]; then
  git clone --depth 1 "$OPENCODE_REPO" "$SRC_DIR"
fi
if [ ! -x "$BUN_EXE" ]; then
  ZIP="$TOOLS_DIR/bun-1.4.4.zip"
  curl -fsSL -o "$ZIP" "https://github.com/oven-sh/bun/releases/download/bun-v1.4.4/bun-linux-x64.zip"
  unzip -q -o "$ZIP" -d "$BUN_DIR"
  chmod +x "$BUN_EXE"
fi
# Package postinstall scripts call `bun` by name, so put the downloaded Bun on PATH.
export PATH="$BUN_DIR/bun-linux-x64:$PATH"
(cd "$SRC_DIR" && bun install --frozen-lockfile)
(cd "$SRC_DIR/packages/cli" && "$BUN_EXE" run script/build.ts --single --skip-web-ui --skip-install --outdir=dist-fusion)
BUILT="$SRC_DIR/packages/cli/dist-fusion/cli-linux-x64/bin/opencode"
if [ ! -f "$BUILT" ]; then
  echo "OpenCode build did not produce $BUILT" >&2
  exit 1
fi
mkdir -p "$ROOT/src-tauri/resources/opencode"
cp "$BUILT" "$ROOT/src-tauri/resources/opencode/opencode"
chmod +x "$ROOT/src-tauri/resources/opencode/opencode"
echo "Copied OpenCode engine to $ROOT/src-tauri/resources/opencode/opencode"
