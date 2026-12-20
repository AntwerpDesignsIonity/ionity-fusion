#!/usr/bin/env bash
# Register the Ionity Fusion native messaging host for Chrome/Chromium/Edge/Brave on Linux.
# Usage:
#   bash scripts/install-native-host.sh [path-to-IonityFusion-binary]
#   bash scripts/install-native-host.sh --unregister
set -euo pipefail
HOST="com.ionity.fusion.bridge"
EXT_ID="${IONITY_EXTENSION_ID:-opojoiifndlojbpiknledokhlcfinahn}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIRS=(
  "$HOME/.config/google-chrome/NativeMessagingHosts"
  "$HOME/.config/chromium/NativeMessagingHosts"
  "$HOME/.config/microsoft-edge/NativeMessagingHosts"
  "$HOME/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts"
)
if [ "${1:-}" = "--unregister" ]; then
  for d in "${DIRS[@]}"; do rm -f "$d/$HOST.json"; done
  echo "Removed Ionity Fusion native messaging host registration."
  exit 0
fi
EXE="${1:-$ROOT/../dist-linux/IonityFusion-linux-x64}"
if [ ! -x "$EXE" ]; then
  echo "Ionity Fusion Linux binary not found or not executable: $EXE" >&2
  echo "Pass the path: bash scripts/install-native-host.sh /path/to/IonityFusion-linux-x64" >&2
  exit 1
fi
EXE="$(cd "$(dirname "$EXE")" && pwd)/$(basename "$EXE")"
# JSON-escape backslashes and double quotes in the path.
ESC_EXE="$(printf '%s' "$EXE" | sed 's/\\/\\\\/g; s/"/\\"/g')"
for d in "${DIRS[@]}"; do
  mkdir -p "$d"
  cat > "$d/$HOST.json" <<EOF
{
  "name": "$HOST",
  "description": "Ionity Fusion capture bridge (Chrome/Edge extension to workspace inbox and .ionity.ai)",
  "path": "$ESC_EXE",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
EOF
done
echo "Native messaging host registered for Chrome/Chromium/Edge/Brave:"
echo "  Host:       $HOST"
echo "  Extension:  $EXT_ID"
echo "  Executable: $EXE"
echo "Load the unpacked extension from chrome-extension/ in chrome://extensions (Developer mode)."
