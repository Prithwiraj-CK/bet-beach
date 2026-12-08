#!/bin/bash
# Run on YOUR computer: copies the server's encrypted backups here (a backup that only lives on the server is lost with it).
#   SOL_RESORT_SERVER=root@<address> bash deploy/linux/pull-backups.sh
# To do it every day at 09:00 on a Mac, see docs/GO-LIVE.md.
set -euo pipefail
SERVER="${SERVER:-${SOL_RESORT_SERVER:?Set SOL_RESORT_SERVER to root@ and the server address}}"
KEY="${KEY:-$HOME/.ssh/sol_resort_ed25519}"
DEST="${DEST:-$HOME/Documents/sol-resort-backups}"
mkdir -p "$DEST"
rsync -a -e "ssh -i $KEY -o IdentitiesOnly=yes -o BatchMode=yes" "$SERVER:/opt/sol-resort/backups/" "$DEST/"
chmod 700 "$DEST"
echo "Backups in $DEST: $(ls "$DEST" | wc -l | tr -d ' ') file(s), newest: $(ls -t "$DEST" | head -1)"
