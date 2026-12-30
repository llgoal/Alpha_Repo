#!/bin/bash
# Installs the Times Tables sync server on a Mac, keeps it running in the
# background (also after a restart), opens it to the internet with Tailscale
# Funnel on port 10000, and prints the sync link to open on each device.
#
#   bash times-tables/server/install-mac.sh
#
# To update: git pull, then run it again. Progress is kept in ~/.timestables.
set -euo pipefail

APP="$(cd "$(dirname "$0")" && pwd)"
STATE="$HOME/.timestables"
PORT="${PORT:-8767}"
FUNNEL_PORT="${FUNNEL_PORT:-10000}"
PAGE="${PAGE:-https://llgoal.github.io/Alpha_Repo/times-tables/}"
LABEL=com.timestables.server
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PY=/usr/bin/python3
command -v "$PY" >/dev/null 2>&1 || PY="$(command -v python3)"
mkdir -p "$STATE" "$HOME/Library/LaunchAgents"

# 1. Start now and at every login.
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$PY</string><string>$APP/server.py</string><string>--port</string><string>$PORT</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$STATE/server.log</string>
  <key>StandardErrorPath</key><string>$STATE/server.log</string>
</dict></plist>
PL
SVC="gui/$(id -u)/$LABEL"
if launchctl print "$SVC" >/dev/null 2>&1; then
  launchctl bootout "$SVC" 2>/dev/null || true
  for i in $(seq 1 20); do launchctl print "$SVC" >/dev/null 2>&1 || break; sleep 0.5; done
fi
if ! launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>/dev/null; then
  launchctl kickstart -k "$SVC" 2>/dev/null || { echo "Could not start the server. Try: launchctl kickstart -k $SVC"; exit 1; }
fi
for i in $(seq 1 20); do
  if [ -f "$STATE/key" ] && curl -s -o /dev/null "http://127.0.0.1:$PORT/"; then break; fi
  sleep 0.5
done
KEY="$(cat "$STATE/key" 2>/dev/null || true)"
if [ -z "$KEY" ]; then echo "The server did not start. See $STATE/server.log"; exit 1; fi
echo "Sync server is running on port $PORT. Progress file: $STATE/progress.json"

# 2. Reach it from anywhere through Tailscale Funnel.
TS=""
command -v tailscale >/dev/null 2>&1 && TS=tailscale
[ -z "$TS" ] && [ -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ] && TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
if [ -z "$TS" ]; then
  echo "Tailscale not found. Install it, then run this script again."
  exit 1
fi
"$TS" funnel --bg --https="$FUNNEL_PORT" "http://127.0.0.1:$PORT" >/dev/null
DNS="$("$TS" status --json | "$PY" -c 'import json,sys; print(json.load(sys.stdin)["Self"]["DNSName"].rstrip("."))')"
SERVER="https://$DNS:$FUNNEL_PORT"
ENC="$("$PY" -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "$SERVER")"

echo
echo "Sync link (open it once on every phone, tablet or computer Brandon uses):"
echo
echo "    $PAGE#sync=$ENC&key=$KEY"
echo
echo "Open it first on the device that has Brandon's current progress."
echo "Logs: $STATE/server.log"
