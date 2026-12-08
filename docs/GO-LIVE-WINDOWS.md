# Going live on a Windows server (not used; the live server is Linux, see GO-LIVE.md)

Updated 6 December 2026. Tested on macOS only: **the Windows parts have not yet run on a real Windows server.** If setup stops, send me the last lines on screen (cover any long random string first).

## 1. Buy the server

| Setting | Choose |
|---|---|
| System | **Windows Server 2022** (2025 should also work) |
| Size | **4 vCPU, 8 GB RAM, 80 GB SSD** or more |
| Location | **Europe: Frankfurt, London or Amsterdam** |

* Avoid US, Australian and South Korean locations: Jupiter rejects prediction buys from those addresses ([docs](https://developers.jup.ag/docs/prediction)). It matters only once real money is on.
* Check on the order page whether backups and DDoS protection are included. This setup makes its own backups either way.
* Use an established seller with a proper Windows licence. Whoever runs the server can read what is stored on it.

## 2. Make the game package (on this Mac)

```bash
npm run bundle:windows
```

It writes `.tools/bundle/sol-resort-windows-….zip` (about 19 MB). No private file goes into it.

## 3. Connect and copy it over

1. Install **Windows App** from the Mac App Store (Microsoft's Remote Desktop).
2. Add a PC with the server's IP, user and password. Under **Folders**, share your Downloads folder.
3. First thing on the server, open **PowerShell as administrator** and set a new long password nobody else has:

```bash
net user Administrator *
```

If your seller gave you a different user name, use that name instead of `Administrator`.

4. Copy the zip to the server's desktop, right-click it, **Extract All**.

## 4. Install

In the administrator PowerShell, go into the extracted folder (`cd`, then drag the folder in) and run:

```bash
powershell -ExecutionPolicy Bypass -File .\deploy\windows\setup.ps1
```

Allow 10–20 minutes. It installs Node.js, PostgreSQL, the game server and Cloudflare's tunnel program (each checked against its publisher), makes new random keys, starts the game at every boot, restarts whatever crashes, backs up nightly, and locks the server down:

* only Remote Desktop accepts connections from the internet; the game goes out through a Cloudflare tunnel, so no web ports are opened
* the database and admin pages listen on the server itself only
* ten wrong passwords lock an account for 15 minutes; Windows updates install daily at 04:00 (it may restart then)
* real-money trading is forced off

## 5. Fill in the settings

```bash
notepad C:\sol-resort\settings.env
```

| Line | Where it comes from |
|---|---|
| `PRIVY_APP_ID`, `PRIVY_APP_SECRET`, `PRIVY_SIGNER_ID`, `PRIVY_POLICY_ID` | [dashboard.privy.io](https://dashboard.privy.io/) |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | [cloud.livekit.io](https://cloud.livekit.io/) (voice) |
| `BACKUP_PASSPHRASE` | make up a long phrase and keep a copy off the server |
| `PUBLIC_HOST` | see step 6 |

Paste values only into that file, never into chat. Save; the game restarts by itself. It stays closed until the Privy app ID and secret are in.

## 6. The address

**Temporary, nothing to buy:** leave `PUBLIC_HOST` empty. The address appears in `C:\sol-resort\link.txt`. It **changes whenever the game restarts**, including after nightly updates that reboot, and each new one must be added in Privy. Good for a first test only.

**Permanent (use this for players):**
1. Make a [Cloudflare account](https://dash.cloudflare.com/sign-up) and [buy a domain](https://developers.cloudflare.com/registrar/get-started/register-domain/) or [add one you own](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/). A domain needs contact details.
2. Cloudflare → **Networking → Tunnels → Create a tunnel** ([guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)). Choose Windows.
3. On the server run `cd C:\sol-resort\tools`, then the command Cloudflare shows, starting it with `.\cloudflared.exe`. It contains a secret token.
4. In the tunnel add a **published application**: subdomain `play`, your domain, service `http://localhost:8080`.
5. Put `PUBLIC_HOST=play.yourdomain.com` in the settings file and save.

**In Privy**, add your address to **Allowed origins**, and to the OAuth redirect URLs under **Configuration → App settings → Advanced** (needed for Google sign-in).

## 7. Check it

Double-click `C:\sol-resort\check.cmd`. Every line should say `ok`. Then open the address on your phone and sign in.

## Day to day

| To | Do |
|---|---|
| See what is working | `C:\sol-resort\check.cmd` |
| Restart the game | `C:\sol-resort\restart.cmd` (as administrator) |
| Read logs | `C:\sol-resort\logs` |
| Back up now | `C:\sol-resort\backup.cmd` |
| Update the game | make a new package, copy, extract, run `setup.ps1` again. Settings and data stay |
| Be told when it is down | point [UptimeRobot](https://uptimerobot.com/) at your address |

**Copy backups off the server.** Once a week, copy the newest file in `C:\sol-resort\backups` to your Mac. The last 14 are kept. To unpack one:

```bash
node deploy/windows/backup.mjs --restore backup-file.solbk --out restored
```

Turn on two-step sign-in for the server seller, Cloudflare, Privy, LiveKit and the email behind them. If your home IP never changes, `RDP_ALLOW_FROM=your.ip` (then run `setup.ps1` again) closes Remote Desktop to everyone else; with a changing IP this would lock you out.

## What players get

* **A fresh start.** Accounts, demo balances and pool-race history from the test link are not moved. Signing in with the same email makes a new game account and a **new wallet**; if any old wallet holds money, move it out first.
* **Lag:** walking and camera are instant. Others appear behind by both players' ping plus 0.1 s. Rough round trips to western Europe, not measured for this game: Europe 10–40 ms, US East 80–110, India 110–160, South-East Asia 150–200, Australia 250–300.
* Start with 20–50 players. How many one server holds is not yet measured.

## Costs besides the server

| Item | Cost |
|---|---|
| Domain | about $10–15 a year (estimate) |
| Voice (LiveKit) | free to 5,000 person-minutes and 50 GB, then from $50 ([pricing](https://livekit.com/pricing)) |
| Sign-in and wallets (Privy) | free to 499 monthly players, then $299 up to 2,499 ([pricing](https://privy.io/pricing)) |

## Not done yet

* A daily limit on free test SOL (each new pool-race wallet is topped up with no overall limit).
* Longer caching for the resort models and animations, which would speed up first loads for far players.
* **Real money.** Keep it off until you have legal advice for where you and your players are, country blocking in the game (not built), a current read of Jupiter's terms, privacy and terms pages, and one small trade you made yourself.

## Pool race

Each race costs about 0.031 devnet SOL, about 0.2 an hour nonstop. Free faucets struggle with that. It is test money.
