#!/usr/bin/env python3
"""Run on YOUR computer. Puts the sign-in and voice settings onto the server without them ever appearing in chat.
Values are read from a file you point at, or typed here (hidden). They travel over the encrypted SSH connection only.

  python3 deploy/linux/send-settings.py [--env path/to/.env ...] [--server root@YOUR_SERVER] [--key ~/.ssh/sol_resort_ed25519]
"""
import argparse, getpass, json, os, secrets, shlex, subprocess, sys

WANTED = ['PRIVY_APP_ID', 'PRIVY_APP_SECRET', 'PRIVY_SIGNER_ID', 'PRIVY_POLICY_ID', 'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'SOLANA_RPC_URL', 'JUPITER_API_KEY', 'PRIVY_SIGNER_PRIVATE_KEY', 'TRADING_TREASURY_ADDRESS']
REQUIRED = ['PRIVY_APP_ID', 'PRIVY_APP_SECRET']
HIDDEN = {'PRIVY_APP_SECRET', 'LIVEKIT_API_SECRET', 'JUPITER_API_KEY', 'PRIVY_SIGNER_PRIVATE_KEY'}
REAL_ONLY = {'PRIVY_SIGNER_PRIVATE_KEY', 'TRADING_TREASURY_ADDRESS'}

p = argparse.ArgumentParser()
p.add_argument('--env', action='append', default=[], help='a .env style file to take values from (repeatable)')
p.add_argument('--trading-json', action='append', default=[], help='a trading.private.json: takes the Privy app id/secret/signer id/policy id (never the signing private key)')
p.add_argument('--nakama-yml', action='append', default=[], help='a Nakama config with LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET lines')
p.add_argument('--server', default=os.environ.get('SOL_RESORT_SERVER', ''), help='root@ and the server address; or set SOL_RESORT_SERVER')
p.add_argument('--key', default=os.path.expanduser('~/.ssh/sol_resort_ed25519'))
p.add_argument('--real-trading', choices=['on', 'off'], help='on: switch REAL-MONEY trading on (needs the signing key and treasury address); off: switch it off')
a = p.parse_args()
if not a.server:
    sys.exit('Say which server: --server root@<address>, or set SOL_RESORT_SERVER.')

found = {}
for path in a.env:
    for line in open(os.path.expanduser(path), encoding='utf-8-sig'):
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        name, value = line.split('=', 1)
        name, value = name.strip().removeprefix('export ').strip(), value.strip().strip('"').strip("'")
        if name in WANTED and value:
            found[name] = value

import re
JSON_NAMES = {'privyAppId': 'PRIVY_APP_ID', 'privyAppSecret': 'PRIVY_APP_SECRET', 'privySignerId': 'PRIVY_SIGNER_ID', 'privyPolicyId': 'PRIVY_POLICY_ID'}
for path in a.trading_json:
    data = json.load(open(os.path.expanduser(path)))
    for key, name in JSON_NAMES.items():
        if data.get(key):
            found[name] = str(data[key])
for path in a.nakama_yml:
    for name, value in re.findall(r'(LIVEKIT_(?:URL|API_KEY|API_SECRET))=([^"\'\s]+)', open(os.path.expanduser(path)).read()):
        found[name] = value
print('Found in your files:', ', '.join(sorted(found)) or 'nothing')

if a.real_trading != 'on':
    for name in REAL_ONLY:
        found.pop(name, None)
if a.real_trading == 'on':
    print('REAL-MONEY trading will be switched ON. Players can then move real SOL and USDC.')
    if input('Type YES to continue: ').strip() != 'YES':
        sys.exit('Cancelled. Nothing was changed.')
    found['TRADING_ENABLED'] = 'true'
elif a.real_trading == 'off':
    found['TRADING_ENABLED'] = 'false'

for name in WANTED:
    if name in found:
        continue
    if name in REAL_ONLY and a.real_trading != 'on':
        continue
    required = name in REQUIRED
    ask = f"{name}{'' if required else ' (press Enter to skip)'}: "
    value = (getpass.getpass(ask) if name in HIDDEN else input(ask)).strip()
    if value:
        found[name] = value
    elif required:
        sys.exit(f'{name} is required.')

# A backup passphrase: made here and kept on this computer, because a backup is useless if its key is lost with the server.
keep = os.path.expanduser('~/Documents/sol-resort-backup-passphrase.txt')
if os.path.exists(keep):
    found['BACKUP_PASSPHRASE'] = open(keep).read().strip()
else:
    found['BACKUP_PASSPHRASE'] = secrets.token_urlsafe(32)
    fd = os.open(keep, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(found['BACKUP_PASSPHRASE'] + '\n')
    print(f'Backup passphrase saved on this computer: {keep}  (keep a copy somewhere safe; without it backups cannot be opened)')

remote = r'''
import json, os, re, sys
values = json.load(sys.stdin)
path = "/opt/sol-resort/settings.env"
text = open(path).read()
for name, value in values.items():
    if re.search(r"^%s=.*$" % name, text, re.M):
        text = re.sub(r"^%s=.*$" % name, lambda m: "%s=%s" % (name, value), text, flags=re.M)
    else:
        text += "\n%s=%s\n" % (name, value)
open(path, "w").write(text)
os.system("chown resort:resort " + path + "; chmod 600 " + path)
print("updated: " + ", ".join(sorted(values)))
'''
cmd = ['ssh', '-i', a.key, '-o', 'IdentitiesOnly=yes', a.server, 'python3 -c ' + shlex.quote(remote)]
result = subprocess.run(cmd, input=json.dumps(found), text=True)
print('Values set for:', ', '.join(sorted(found)))
if a.real_trading:
    print('Now run on the server: systemctl restart sol-resort   (the settings are read at start)')
sys.exit(result.returncode)
