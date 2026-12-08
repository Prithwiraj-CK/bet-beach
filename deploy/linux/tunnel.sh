#!/bin/bash
# Gives the game its permanent address through a Cloudflare tunnel (no web ports are opened on the server).
# First run `cloudflared tunnel login` as the resort user and approve the domain in Cloudflare (see docs/GO-LIVE.md), then:
#   bash tunnel.sh play.example.com [rtc.example.com]
# The optional second address carries the voice server's signalling (see livekit.sh).
set -euo pipefail
HOST="${1:?Give the address, e.g. play.example.com}"
RTC_HOST="${2:-}"
H=/opt/sol-resort/home
CF=/opt/sol-resort/tools/cloudflared
as_resort() { runuser -u resort -- env HOME="$H" "$@"; }
[ -f "$H/.cloudflared/cert.pem" ] || { echo "No Cloudflare login yet: run '$CF tunnel login' as the resort user first." >&2; exit 1; }
tunnel_id() { as_resort "$CF" tunnel list --output json 2>/dev/null | python3 -c 'import json,sys; print(next((t["id"] for t in (json.load(sys.stdin) or []) if t["name"]=="sol-resort"), ""))'; }
ID="$(tunnel_id)"
if [ -z "$ID" ]; then as_resort "$CF" tunnel create sol-resort; ID="$(tunnel_id)"; fi
as_resort "$CF" tunnel route dns --overwrite-dns sol-resort "$HOST"
[ -z "$RTC_HOST" ] || as_resort "$CF" tunnel route dns --overwrite-dns sol-resort "$RTC_HOST"
cat > "$H/.cloudflared/config.yml" <<YML
tunnel: $ID
credentials-file: $H/.cloudflared/$ID.json
ingress:
  - hostname: $HOST
    service: http://127.0.0.1:8080
${RTC_HOST:+  - hostname: $RTC_HOST
    service: http://127.0.0.1:7880
}  - service: http_status:404
YML
chown resort:resort "$H/.cloudflared/config.yml"
cat > /etc/systemd/system/sol-resort-tunnel.service <<UNIT
[Unit]
Description=Cloudflare tunnel for the resort
After=network-online.target
Wants=network-online.target

[Service]
User=resort
Group=resort
Environment=HOME=$H
ExecStart=$CF --no-autoupdate tunnel --config $H/.cloudflared/config.yml run
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/sol-resort
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now sol-resort-tunnel.service
echo "Tunnel running for https://$HOST"
