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

cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/python3</string>
    <string>$SRC</string>
    <string>--host</string><string>127.0.0.1</string>
    <string>--port</string><string>$PORT</string>
    <string>--bridge-only</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>LINK_TOKEN_FILE</key><string>$TOKEN_FILE</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG_DIR/bridge.log</string>
  <key>StandardErrorPath</key><string>$LOG_DIR/bridge.err.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl kickstart -k "gui/$(id -u)/$LABEL"
sleep 2
if [ -f "$TOKEN_FILE" ]; then
  TOKEN=$(tr -d ' \r\n\t' < "$TOKEN_FILE")
  echo "health: $(curl -s -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:$PORT/bridge/health" || echo unreachable)"
else
  echo "installed (no token file yet): curl http://127.0.0.1:$PORT/bridge/health after creating $TOKEN_FILE"
fi
echo "Serve (optional, for wss://<mac-mini>.ts.net:443/bridge/v1):"
echo "  /Applications/Tailscale.app/Contents/MacOS/tailscale serve --bg --https=443 --set-path=/bridge http://127.0.0.1:$PORT"
