# Going live: a Linux server + Cloudflare

Updated 6 December 2026. The game runs at **https://play.betbeach.online** (when the sign-in settings below are filled in).

## What is set up

| Part | How |
|---|---|
| Server | a rented Linux server, Ubuntu 24.04, 2 vCPU / 8 GB / 100 GB. Its address is kept out of this repository: the commands below read it from `SOL_RESORT_SERVER` |
| Address | `play.betbeach.online` through a Cloudflare tunnel (free plan). No web port is open on the server |
| Game | one service (`sol-resort`) that runs the game server, trading desk, pool race and web page, restarts anything that stops, and starts at every boot |
| Database | PostgreSQL on the server itself, not reachable from outside |
| Shell access | key only (no passwords), 3 tries, banned for an hour after repeated failures, firewall allows only port 22 |
| Updates | Ubuntu security updates install by themselves; the server restarts at 04:00 if one needs it |
| Backups | nightly 03:30, encrypted, last 14 kept in `/opt/sol-resort/backups`; the host also takes a weekly snapshot |
| Watchdog | every 5 minutes: if the web page does not answer twice, the game is restarted |
| Voice chat | own LiveKit voice server on the same machine (`sol-resort-livekit`). Signalling goes through the tunnel at `wss://rtc.betbeach.online`; audio uses 7881/tcp and 7882/udp, the only ports open besides the shell. Installed by `deploy/linux/livekit.sh` |
| Old address | `betbeach.online` and `www.betbeach.online` forward (301) to `play.betbeach.online` (Cloudflare redirect rule) |
| Caching | Cloudflare keeps the game's files (code, models, animations) near each player |
| Free test SOL | at most 0.1 SOL per player and 2 SOL for everybody per day |
| Real money | forced off on this server |

## The one thing left for you: the sign-in settings

The game stays closed (the address shows an error) until the Privy app ID and secret are on the server. On your Mac, in Terminal, from the project folder (put your own server address in the first line):

```bash
export SOL_RESORT_SERVER=root@<server address>
python3 deploy/linux/send-settings.py --env path/to/your/.env
```

It takes the values from your own file (or asks you to type them; secrets are hidden), makes a backup passphrase and saves it as `~/Documents/sol-resort-backup-passphrase.txt` (**keep a copy somewhere safe**), and sends everything to the server over the encrypted connection. Nothing is shown on screen. The game then restarts by itself within seconds.

Then in [dashboard.privy.io](https://dashboard.privy.io/) add `https://play.betbeach.online` to **Allowed origins** and to the OAuth redirect URLs (for Google sign-in).

## Check it

```bash
ssh -i ~/.ssh/sol_resort_ed25519 "$SOL_RESORT_SERVER" "cd /opt/sol-resort/current && /opt/sol-resort/tools/node/bin/node deploy/windows/check.mjs --home /opt/sol-resort"
```

Every line should say `ok`.

## Day to day

| To | Do (after `ssh -i ~/.ssh/sol_resort_ed25519 "$SOL_RESORT_SERVER"`) |
|---|---|
| See if it runs | `systemctl status sol-resort sol-resort-tunnel` |
| Restart the game | `systemctl restart sol-resort` |
| Read logs | `/opt/sol-resort/logs/` (game parts) and `journalctl -u sol-resort-tunnel` |
| Back up now | `systemctl start sol-resort-backup` |
| Update the game | on your Mac `npm run bundle:windows`, copy `.tools/bundle/*.tar.gz` to the server (`scp -i ~/.ssh/sol_resort_ed25519`), unpack it in a new folder and run `bash deploy/linux/setup.sh`. Settings, data and backups stay |

**Copy backups to your Mac** (a backup that only lives on the server is lost with it):

```bash
bash deploy/linux/pull-backups.sh
```

To unpack one: `node deploy/windows/backup.mjs --restore <file> --out <new folder>` (needs the passphrase in `BACKUP_PASSPHRASE`).

## Tested on the real server (6 December 2026)

* Installer run twice (fresh install and update): everything stays running, settings kept.
* 100 simulated players in 5 full instances for a minute: the server's work per game tick averaged about 2 ms of a 50 ms budget, 20 snapshots a second to everyone, no position corrections, memory 1.8 GB of 8.
* A live connection through `play.betbeach.online` (the real-time socket) worked; Cloudflare serves the game's files from its cache.
* Backup made and unpacked with its passphrase.
* Voice: two participants exchanged audio through the real voice server over `wss://rtc.betbeach.online` (muted headless Chrome with fake microphones); the game server can manage rooms on it.
* **Not yet tested:** a real Privy sign-in, real phones in different countries, voice between real people.

## Costs

Server rental (check its renewal date with your host), domain renewal yearly, Cloudflare free. Voice runs on your own server (no per-minute fee), Privy free to 499 monthly players.

## Not done / later

* A pool race needs devnet SOL in the resort wallet; public faucets are closed. Send test SOL to `7RUEUY8ZSrU5sqNjrtjZED8j5fvpLFhRrccHsSJw2VUD` from [faucet.solana.com](https://faucet.solana.com/) (needs a GitHub sign-in). Everything else works without it.
* Alerts when the site is down: add `https://play.betbeach.online` to [UptimeRobot](https://uptimerobot.com/) (free, needs your email).
* **Real money:** keep it off until you have legal advice for where you and your players are, country blocking in the game (not built), privacy and terms pages, and one small trade you made yourself. The name `betbeach` sounds like a betting site, which payment and sign-in providers may dislike.
