#!/bin/bash
# Installs the resort on a fresh Ubuntu 24.04 server and locks it down. Run as root from the unpacked package:
#   bash deploy/linux/setup.sh [--host play.example.com]
# Safe to run again: it updates the game and keeps settings, keys, data and backups.
set -euo pipefail

HOME_DIR=/opt/sol-resort
USER_NAME=resort
HOST=""
while [ $# -gt 0 ]; do
  case "$1" in
    --host) HOST="${2:-}"; shift 2 ;;
    *) echo "Unknown option $1" >&2; exit 2 ;;
  esac
done
[ "$(id -u)" = 0 ] || { echo "Run this as root." >&2; exit 1; }
. /etc/os-release
[ "${ID:-}" = ubuntu ] || { echo "This script is for Ubuntu (found ${PRETTY_NAME:-unknown})." >&2; exit 1; }

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
step() { printf '\n== %s\n' "$*"; }
export DEBIAN_FRONTEND=noninteractive

# Reads a field of the pinned download list (deploy/windows/downloads.json, "linux" section).
pin() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["linux"][sys.argv[2]][sys.argv[3]])' "$SRC/deploy/windows/downloads.json" "$1" "$2"; }

# Downloads a file and refuses it unless it is exactly the one the publisher released.
fetch() { # name destination
  local url sha file
  url="$(pin "$1" url)"; sha="$(pin "$1" sha256)"; file="$(mktemp)"
  curl -fsSL --retry 3 -o "$file" "$url"
  echo "$sha  $file" | sha256sum -c --status || { rm -f "$file"; echo "Checksum of $url does not match; refusing to use it." >&2; exit 1; }
  mv "$file" "$2"
}

step "System packages"
apt-get update -qq
apt-get install -y -qq postgresql ufw fail2ban unattended-upgrades curl ca-certificates unzip xz-utils git python3 build-essential >/dev/null
systemctl enable --now postgresql >/dev/null

step "Program files (each checked against its publisher's checksum)"
mkdir -p "$HOME_DIR/tools"
NODE_VERSION="$(pin node version)"
if [ ! -x "$HOME_DIR/tools/node/bin/node" ] || [ "$("$HOME_DIR/tools/node/bin/node" -v)" != "$NODE_VERSION" ]; then
  tmp="$(mktemp -d)"; fetch node "$tmp/node.tar.xz"
  rm -rf "$HOME_DIR/tools/node"; mkdir -p "$HOME_DIR/tools/node"
  tar -xJf "$tmp/node.tar.xz" -C "$HOME_DIR/tools/node" --strip-components=1; rm -rf "$tmp"
fi
if [ ! -x "$HOME_DIR/tools/nakama/nakama" ]; then
  tmp="$(mktemp -d)"; fetch nakama "$tmp/nakama.tar.gz"
  mkdir -p "$HOME_DIR/tools/nakama"; tar -xzf "$tmp/nakama.tar.gz" -C "$HOME_DIR/tools/nakama"; rm -rf "$tmp"
fi
if [ ! -x "$HOME_DIR/tools/cloudflared" ]; then
  fetch cloudflared "$HOME_DIR/tools/cloudflared"; chmod 755 "$HOME_DIR/tools/cloudflared"
fi
export PATH="$HOME_DIR/tools/node/bin:$PATH"

step "Service account and folders"
id "$USER_NAME" >/dev/null 2>&1 || useradd --system --home-dir "$HOME_DIR/home" --create-home --shell /usr/sbin/nologin "$USER_NAME"
mkdir -p "$HOME_DIR"/{data/markets,data/nakama,data/trading,logs,backups,releases,home}
UID_N="$(id -u "$USER_NAME")"; GID_N="$(id -g "$USER_NAME")"

step "Game files"
STAMP="$(date -u +%Y%m%dT%H%M%S)"
REL="$HOME_DIR/releases/$STAMP"
mkdir -p "$REL"
# Everything except a previous install's leftovers.
tar -C "$SRC" --exclude=node_modules -cf - . | tar -C "$REL" -xf -
chown -R "$USER_NAME:$USER_NAME" "$REL"
step "Installing the game's libraries (a few minutes)"
(cd "$REL" && runuser -u "$USER_NAME" -- env HOME="$HOME_DIR/home" PATH="$PATH" GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.https://github.com/.insteadOf GIT_CONFIG_VALUE_0=ssh://git@github.com/ SCARF_ANALYTICS=false npm ci --no-audit --no-fund --loglevel=error)

step "Settings and keys"
node "$REL/deploy/linux/prepare.mjs" --home "$HOME_DIR" ${HOST:+--host "$HOST"} --uid "$UID_N" --gid "$GID_N"

step "Database"
DB_PASSWORD="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).dbPassword)' "$HOME_DIR/secrets.json")"
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'sol_resort') THEN CREATE ROLE sol_resort LOGIN; END IF;
END \$\$;
ALTER ROLE sol_resort WITH PASSWORD '$DB_PASSWORD';
SQL
runuser -u postgres -- psql -tAc "SELECT 1 FROM pg_database WHERE datname='sol_resort'" | grep -q 1 || runuser -u postgres -- createdb -O sol_resort sol_resort
# The database listens on this machine only.
PGCONF="$(runuser -u postgres -- psql -tAc 'SHOW config_file')"
grep -Eq "^listen_addresses *= *'localhost'" "$PGCONF" || { sed -i "s/^#\?listen_addresses.*/listen_addresses = 'localhost'/" "$PGCONF"; systemctl restart postgresql; }

step "Permissions"
chown root:root "$HOME_DIR"; chmod 755 "$HOME_DIR"
chown -R "$USER_NAME:$USER_NAME" "$HOME_DIR"/{data,logs,backups,home}
chmod 700 "$HOME_DIR"/{data,backups,home}
chown "$USER_NAME:$USER_NAME" "$HOME_DIR"/{settings.env,secrets.json,markets.private.json,link.txt}
chmod 600 "$HOME_DIR"/{settings.env,secrets.json,markets.private.json}
chmod 644 "$HOME_DIR/link.txt"
ln -sfn "$REL" "$HOME_DIR/current"

step "Pool-race test money"
if [ "$(grep -c . "$HOME_DIR/markets.private.json")" -gt 0 ] && [ ! -e "$HOME_DIR/data/markets/.funded" ]; then
  (cd "$REL" && runuser -u "$USER_NAME" -- env HOME="$HOME_DIR/home" PATH="$PATH" MARKETS_CONFIG="$HOME_DIR/markets.private.json" node --import tsx markets/scripts/setup-devnet.ts) \
    && touch "$HOME_DIR/data/markets/.funded" \
    || echo "   (devnet faucets are often busy; the pool race may start without test money. Everything else works.)"
fi

step "Start at boot, restart on failure, back up nightly"
install -m 644 "$REL/deploy/linux/sol-resort.service" /etc/systemd/system/sol-resort.service
install -m 644 "$REL/deploy/linux/sol-resort-backup.service" /etc/systemd/system/sol-resort-backup.service
install -m 644 "$REL/deploy/linux/sol-resort-backup.timer" /etc/systemd/system/sol-resort-backup.timer
install -m 644 "$REL/deploy/linux/sol-resort-watchdog.service" /etc/systemd/system/sol-resort-watchdog.service
install -m 644 "$REL/deploy/linux/sol-resort-watchdog.timer" /etc/systemd/system/sol-resort-watchdog.timer
install -m 755 "$REL/deploy/linux/watchdog.sh" "$HOME_DIR/watchdog.sh"
systemctl daemon-reload
systemctl enable sol-resort.service sol-resort-backup.timer sol-resort-watchdog.timer >/dev/null 2>&1
systemctl restart sol-resort.service
systemctl start sol-resort-backup.timer sol-resort-watchdog.timer

step "Locking the server down"
# Only the secure shell is reachable from the internet. The game leaves through a Cloudflare tunnel.
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw limit 22/tcp >/dev/null
# The reset above would close the voice server's audio ports again; keep them open when voice is installed.
if [ -f /etc/systemd/system/sol-resort-livekit.service ]; then
  ufw allow 7881/tcp >/dev/null
  ufw allow 7882/udp >/dev/null
fi
ufw --force enable >/dev/null
# Key-only sign-in for the shell (a drop-in that is read first, so cloud images cannot override it).
cat > /etc/ssh/sshd_config.d/00-sol-resort.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
MaxAuthTries 3
LoginGraceTime 30
EOF
sshd -t && systemctl reload ssh
cat > /etc/fail2ban/jail.d/sol-resort.local <<'EOF'
[sshd]
enabled = true
maxretry = 4
findtime = 10m
bantime = 1h
EOF
systemctl enable --now fail2ban >/dev/null 2>&1; systemctl restart fail2ban
cat > /etc/apt/apt.conf.d/52sol-resort <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:00";
EOF
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
# Keep old releases only briefly (the last three).
ls -1dt "$HOME_DIR"/releases/* | tail -n +4 | xargs -r rm -rf

step "Done"
echo "Game folder: $HOME_DIR   Settings: $HOME_DIR/settings.env   Status: systemctl status sol-resort"
echo "The game stays closed until PRIVY_APP_ID and PRIVY_APP_SECRET are filled in the settings file."
