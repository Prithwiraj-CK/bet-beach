#!/bin/bash
# Adds proximity voice chat: runs a LiveKit voice server on this machine.
# Signalling goes through the Cloudflare tunnel (rtc.<your domain>); the audio itself uses two narrow ports
# (7881/tcp and 7882/udp), the only ones besides the shell that are opened.
# Run as root from the unpacked package, after setup.sh and tunnel.sh:
#   bash deploy/linux/livekit.sh [--host rtc.example.com]
# Without --host the voice address is rtc.<PUBLIC_HOST without its first label>.
set -euo pipefail

HOME_DIR=/opt/sol-resort
RTC_HOST=""
while [ $# -gt 0 ]; do
  case "$1" in
    --host) RTC_HOST="${2:-}"; shift 2 ;;
    *) echo "Unknown option $1" >&2; exit 2 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "Run this as root." >&2; exit 1; }
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NODE="$HOME_DIR/tools/node/bin/node"
SETTINGS="$HOME_DIR/settings.env"
pin() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["linux"][sys.argv[2]][sys.argv[3]])' "$SRC/deploy/windows/downloads.json" "$1" "$2"; }

PUBLIC_HOST="$(grep -E '^PUBLIC_HOST=' "$SETTINGS" | head -1 | cut -d= -f2- | tr -d "\"' \r")"
[ -n "$PUBLIC_HOST" ] || { echo "PUBLIC_HOST is not set in $SETTINGS." >&2; exit 1; }
[ -n "$RTC_HOST" ] || RTC_HOST="rtc.${PUBLIC_HOST#*.}"

echo "== Voice server program (checked against the publisher's checksum)"
if [ ! -x "$HOME_DIR/tools/livekit/livekit-server" ]; then
  tmp="$(mktemp -d)"
  curl -fsSL --retry 3 -o "$tmp/lk.tgz" "$(pin livekit url)"
  echo "$(pin livekit sha256)  $tmp/lk.tgz" | sha256sum -c --status || { echo "Checksum does not match; refusing to use it." >&2; exit 1; }
  mkdir -p "$HOME_DIR/tools/livekit"; tar -xzf "$tmp/lk.tgz" -C "$HOME_DIR/tools/livekit" livekit-server; rm -rf "$tmp"
fi

echo "== Voice keys and settings"
KEYS="$HOME_DIR/livekit.keys"
if [ ! -s "$KEYS" ]; then
  umask 077
  printf 'LIVEKIT_API_KEY=API%s\nLIVEKIT_API_SECRET=%s\n' "$(openssl rand -hex 8)" "$(openssl rand -hex 32)" > "$KEYS"
fi
chown root:resort "$KEYS"; chmod 640 "$KEYS"
# shellcheck disable=SC1090
. "$KEYS"
cat > "$HOME_DIR/livekit.yaml" <<YML
port: 7880
bind_addresses:
  - "127.0.0.1"
rtc:
  tcp_port: 7881
  udp_port: 7882
  use_external_ip: true
keys:
  $LIVEKIT_API_KEY: $LIVEKIT_API_SECRET
logging:
  level: warn
YML
chown root:resort "$HOME_DIR/livekit.yaml"; chmod 640 "$HOME_DIR/livekit.yaml"

echo "== Start at boot, restart on failure"
cat > /etc/systemd/system/sol-resort-livekit.service <<UNIT
[Unit]
Description=Voice server for the resort
After=network-online.target
Wants=network-online.target

[Service]
User=resort
Group=resort
ExecStart=$HOME_DIR/tools/livekit/livekit-server --config $HOME_DIR/livekit.yaml
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable sol-resort-livekit.service >/dev/null 2>&1
systemctl restart sol-resort-livekit.service

echo "== Firewall: audio ports only"
ufw allow 7881/tcp >/dev/null
ufw allow 7882/udp >/dev/null

echo "== Public voice address (through the tunnel)"
bash "$SRC/deploy/linux/tunnel.sh" "$PUBLIC_HOST" "$RTC_HOST"

echo "== Pointing the game at it"
"$NODE" - "$SETTINGS" "wss://$RTC_HOST" "$LIVEKIT_API_KEY" "$LIVEKIT_API_SECRET" <<'JS'
const fs = require('fs');
const [file, url, key, secret] = process.argv.slice(2);
const values = { LIVEKIT_URL: url, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret };
let text = fs.readFileSync(file, 'utf8');
for (const [name, value] of Object.entries(values)) {
  const line = `${name}=${value}`;
  text = new RegExp(`^${name}=.*$`, 'm').test(text) ? text.replace(new RegExp(`^${name}=.*$`, 'm'), line) : text.replace(/\n?$/, `\n${line}\n`);
}
fs.writeFileSync(file, text, { mode: 0o600 });
JS
chown resort:resort "$SETTINGS"; chmod 600 "$SETTINGS"
echo "Voice is on at wss://$RTC_HOST (the game restarts by itself within seconds)."
