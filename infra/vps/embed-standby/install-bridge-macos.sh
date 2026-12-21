#!/bin/bash
# KanbanOS EmbedStandby bridge listener (Option A) — macOS launchd install.
#
# Usage: ./install-bridge-macos.sh [standby.py-path] [port]
# Token: create ~/.kanbanos/bridge-token first (43-char pairing token,
# whitespace-stripped by the listener; chmod 600). The listener reads it via
# LINK_TOKEN_FILE. Muse's bridge dials this listener; nothing dials out.
set -euo pipefail

SRC="${1:-$HOME/embed-remote/standby.py}"
PORT="${2:-18082}"
case "$PORT" in
  ''|*[!0-9]*)
    echo "port must be numeric: $PORT" >&2; exit 1 ;;
esac
if [ "$((10#$PORT))" -lt 1 ] || [ "$((10#$PORT))" -gt 65535 ]; then
  echo "port must be 1-65535: $PORT" >&2; exit 1
fi
TOKEN_FILE="$HOME/.kanbanos/bridge-token"
LABEL="com.kanbanos.embed-bridge"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/embed-remote"

if [ ! -f "$SRC" ]; then
  echo "standby.py not found at $SRC (pass its path as arg 1)" >&2
  exit 1
fi
if [ ! -f "$TOKEN_FILE" ]; then
  echo "WARNING: token file missing at $TOKEN_FILE - create it (chmod 600) or hellos will be refused" >&2
fi
mkdir -p "$(dirname "$PLIST")" "$LOG_DIR"

xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' -e 's/"/\&quot;/g' -e "s/'/\&apos;/g"
}
ESC_LABEL=$(xml_escape "$LABEL")
ESC_SRC=$(xml_escape "$SRC")
ESC_PORT=$(xml_escape "$PORT")
ESC_TOKEN_FILE=$(xml_escape "$TOKEN_FILE")
ESC_LOG_DIR=$(xml_escape "$LOG_DIR")

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$ESC_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/python3</string>
    <string>$ESC_SRC</string>
    <string>--host</string><string>127.0.0.1</string>
    <string>--port</string><string>$ESC_PORT</string>
    <string>--bridge-only</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LINK_TOKEN_FILE</key><string>$ESC_TOKEN_FILE</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$ESC_LOG_DIR/bridge.log</string>
  <key>StandardErrorPath</key><string>$ESC_LOG_DIR/bridge.err.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/$LABEL"
sleep 2
if [ -f "$TOKEN_FILE" ]; then
  # Bearer via a curl config file (0600, removed on exit) so the token
  # never appears in curl's argv/ps output; -f fails on HTTP >= 400.
  CFG=""
  trap 'if [ -n "${CFG:-}" ]; then rm -f "$CFG"; fi' EXIT
  CFG=$(mktemp)
  chmod 600 "$CFG"
  { printf 'header = "Authorization: Bearer '; tr -d ' \r\n\t' < "$TOKEN_FILE"; printf '"\n'; } > "$CFG"
  if health=$(curl -fsS -K "$CFG" "http://127.0.0.1:$PORT/bridge/health" 2>/dev/null); then
    echo "health: $health"
  else
    echo "health check failed (HTTP error status or unreachable): http://127.0.0.1:$PORT/bridge/health" >&2
  fi
else
  echo "installed (no token file yet): curl http://127.0.0.1:$PORT/bridge/health after creating $TOKEN_FILE"
fi
echo "Serve (optional, for wss://<mac-mini>.ts.net:443/bridge/v1):"
echo "  /Applications/Tailscale.app/Contents/MacOS/tailscale serve --bg --https=443 --set-path=/bridge http://127.0.0.1:$PORT"
