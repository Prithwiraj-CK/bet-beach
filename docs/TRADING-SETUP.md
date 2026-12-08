# Trading desks: what the owner needs to set up

Two halls sit either side of the pools:

- **Prediction Hall** (west): Jupiter's prediction markets. Sports, politics, crypto and economics markets (from Polymarket, through Jupiter) and Jupiter Forecast's 15-minute BTC up/down rounds.
- **Perps Arena** (east): Jupiter Perps. Long or short SOL, ETH and BTC with leverage.

Each hall has five live big screens and a desk (press **T** at a screen, or click it). Players trade with real USDC from a wallet Privy holds for them. Everything is built and tested, but **real trading stays switched off** until you finish the steps below. Until then players see live markets and prices, can browse, and see a notice that trading is off.

You never need to paste a secret into a chat, an email or this repository. Everything secret goes into one private file on the computer that runs the game.

## What you need to provide

| What | Where it comes from | Secret? |
|---|---|---|
| Treasury wallet address | A Solana wallet you control that receives the fees | No (an address is public) |
| Privy app ID | Privy dashboard | No |
| Privy app secret | Privy dashboard | **Yes** |
| Privy authorization key ID | Privy dashboard, when you create the key | No |
| Privy authorization private key | Downloaded once when you create the key | **Yes** |
| Privy policy ID | Privy dashboard, after you create the policy | No |
| A Solana RPC address (recommended) | For example a Helius or Triton plan | **Yes** if it contains an API key |
| Jupiter API key (recommended) | https://developers.jup.ag/portal | **Yes** |

## Step 1. Treasury wallet

1. Create or choose a Solana wallet that you control (for example in Phantom or a hardware wallet). Use a new one only for game fees.
2. Send it a little SOL **and at least 0.01 USDC**. Fees are paid in USDC, and receiving USDC needs a USDC account; sending it any USDC creates one. The desk refuses to charge fees until that account exists.
3. Keep its address ready for Step 5.

## Step 2. Privy app

Use a **new Privy app for the game**, separate from the Valhalla bot's app, so game wallets and bot wallets never mix.

1. Go to https://dashboard.privy.io and create a new app, for example "Bet Beach".
2. Under **Login methods**, turn on **Email** (players get a code by email). Turn off the others unless you want them.
3. Under **Embedded wallets**, enable **Solana** and set "Create wallet on login" to **Off** (the game server creates wallets).
4. Under **Settings → Allowed origins** (also called domains), add every address players open the game from, for example `https://your-game-domain.com`, and `http://127.0.0.1:5173` for testing on this Mac. A Cloudflare quick-tunnel link changes each time, so add the new one whenever you share a new link.
5. Note the **App ID** and **App secret** from the app settings.

## Step 3. Authorization key (lets the game server sign)

1. In the Privy dashboard open **Authorization keys** (sometimes under "Key quorums") and click **Create authorization key**, type **P-256**.
2. Download the private key. It looks like `wallet-auth:MIGHAgEA…`. This is the most sensitive item: anyone with it and the app secret can ask Privy to sign within the policy. Store it in a password manager.
3. Note the key's **ID**.

## Step 4. Policy (limits what that key can sign)

Follow `docs/PRIVY-POLICY.md`. It lists the ten rules (one per allowed Solana program: Jupiter's prediction, perps, oracle and swap programs plus the standard ones). After saving, note the **Policy ID**.

Make sure you (not a key you might lose) can edit the policy later. The Valhalla bot once lost the key that owned its policy and could never edit it again.

## Step 5. Jupiter API key (recommended)

Without a key, Jupiter allows half a prediction request a second. The screens cache their data so they work without one, but a key keeps the desks fast when several people trade.

1. Sign in at https://developers.jup.ag/portal and create a key.
2. On the computer that runs the game, copy `.env.example` to `.env` (if you have not already), find the line `# JUPITER_API_KEY=`, remove the `# ` and paste the key after the `=`. Save. `.env` is never committed. (Or put it in the private file in the next step as `"jupiterApiKey"`.)

Jupiter's prediction API refuses requests from the **United States and South Korea**. Run the trading service from somewhere else; players from those regions also should not use the Prediction Hall.

## Step 6. Put the values in the private file

On the computer that runs the game:

1. Open the folder `soldecgame/.tools/`. (It is hidden in Finder: press Cmd+Shift+. to show hidden files.) `.tools` is never committed to git.
2. Copy `trading/trading.private.example.json` from the repository to `.tools/trading.private.json`.
3. Open `.tools/trading.private.json` in TextEdit (Format → Make Plain Text) and fill in the values between the quotes. Leave `"tradingEnabled": false` for now.
4. Save. In Terminal, make the file readable only by you:

   ```bash
   chmod 600 .tools/trading.private.json
   ```

5. Restart the backend (`npm run backend`, or `npm run dev`). The line starting `[trading]` says either "real trading is OFF. Missing: …" (the list tells you what is still empty or wrong) or "real trading is ON".

## Step 7. Test with a tiny amount, then switch on

1. With `"tradingEnabled": false`, open the game, walk into the Prediction Hall, press **T** at a screen, sign in with Privy on the **Wallet** tab and link a wallet. Check the address appears.
2. Set `"tradingEnabled": true` and save the file (no restart needed: the server re-reads it).
3. Send about 0.1 SOL to your game wallet. On the Wallet tab use **Get USDC** to swap a little of it, for example 0.15 SOL.
4. **Prediction Hall:** bet 5 USDC on a market, check the fee shown, confirm. Check the treasury received 0.05 USDC and that the bet appears under **My bets**. Sell it.
5. **Perps Arena:** open a 10 USDC long at 2×, check the entry and liquidation prices, confirm, then close it under **My positions**. Check the treasury received its fee.
6. Check the audit log: `.tools/trading/audit.jsonl` has one line per step. If a step says `refused`, the `problems` explain why (for example a program Jupiter started using: see `docs/PRIVY-POLICY.md`).

## Demo accounts

Players choose a **demo account** or **real money** on the desks and can switch at any time. Anything not explicitly switched to real is demo.

- **Predictions and perps:** $1,000 of paper money kept by the `trading/` service at Jupiter's live prices, with the desk fee, `maxTradeUsd`, `maxLeverage` and at most 10 open positions per hall. It has no wallet or chain connection, so it cannot sign or send anything. It works with no keys at all and with real trading switched off. Players can start again with $1,000.
- **pm-AMM Hall and pool race:** a devnet wallet with test USDC from the legacy `markets/` service. The client reaches it on `/demo-markets/*`, which the preview proxies to `RACE_PROXY_TARGET` (default `127.0.0.1:7361`). Each new demo wallet costs the resort wallet about 0.02 devnet SOL.
- **Real money** is the Privy account set up below. Pool race bets stay demo only: this server both runs and settles the race.

## The kill switch

To stop all real trading immediately, set `"tradingEnabled": false` in `.tools/trading.private.json` and save. It takes effect on the next request, no restart. Quotes already shown can no longer be confirmed. Players can still see markets, their bets and positions. (Setting the environment variable `TRADING_ENABLED=false` also forces it off.)

## Limits (in the same file)

- `limits.maxTradeUsd` (default 250): the most USDC for one bet or one perps position's collateral. Jupiter's BTC rounds also cap at 250.
- `limits.maxDailyUsd` (default 1000): the most USDC a player can put into bets and perps per UTC day.
- `limits.maxLeverage` (default 20): the highest leverage the perps desk offers. Jupiter allows far more; the desk keeps it sane.
- `limits.maxDailySol` (default 20): the most SOL a player can withdraw per UTC day.
- `limits.requestsPerMinute` (default 90) and `limits.signsPerMinute` (default 6) per player.

## What players pay

Jupiter's own fees and prices are Jupiter's. On top, the desk charges (both editable in the private file):

- **Prediction bets:** `predictFeeBps` (default 10 = **0.1%** of the USDC staked). No desk fee on sells and claims.
- **Perps:** `perpsFeeBps` (default 5 = **0.05%** of the position size) when a position opens and again when it closes. Jupiter charges 0.06% each way on top.
- **Get USDC** (swap) and withdrawals: no desk fee.
- A single fee never exceeds 25 USDC.
- **Referrals:** if the player entered a referral code, 20% of each fee goes to the referrer's USDC account. If the referrer has no USDC account yet, that share goes to the treasury, so the player never pays extra.

The fee is a separate small USDC transfer sent right after Jupiter confirms the trade, so a trade that fails costs no fee. If the fee transfer itself fails, the trade stands and the fee is added to that player's next trade. Before confirming, the player sees one total that already includes the fee; the desks do not list fee figures separately. Check what your players' countries require before turning real trading on.

Rough money: 100 players each betting 20 USDC a day is 2 USDC a day in prediction fees; $50,000 of perps opened and closed a day is $50.

## How it is kept safe

- Privy holds the wallet keys. The game server holds only the authorization key, and Privy lets it sign only for the ten programs in the policy.
- Jupiter builds each bet and perps transaction; before anything is signed the server checks who pays and who signs, that every program is on the list, and **simulates** the transaction: it is refused if it would take more of the player's USDC than they confirmed, or more SOL than fees and refundable rent. The check runs again at the moment of signing, and Privy's signed copy must match it exactly.
- The desk's own fee and withdrawal transactions are built by the server and checked instruction by instruction.
- Every signing needs a fresh Privy sign-in from the wallet's owner, not just the game sign-in.
- Each quote can be signed once. Retries return the first result instead of signing again.
- Withdrawal addresses must be typed twice and need the Privy sign-in.
- Every signing attempt is written to `.tools/trading/audit.jsonl` and the local database, without secrets.
- Jupiter's trader wallets are never shown in full on the screens; players appear only by game name, and only if they leave sharing on.

## Legal note

Prediction markets and leveraged trading are regulated in many places; real-money trading inside a game may need licences or registration where you or your players live (in India: the 2026 online gaming law and possibly FIU-IND registration for crypto services). The desks ask players to confirm they are 18 or older, show a risk notice, never promise returns, and show every fee, but they do not check identity or location. Please get legal advice before switching real trading on for the public.

## One wallet across all three halls

The trading process now serves both `/trading/*` and `/markets/*`. pm-AMM mainnet uses the same persisted Privy wallet, Solana RPC, mainnet USDC mint, risk acceptance and spend limits as Jupiter predictions and perps. Set the preview's `MARKETS_PROXY_TARGET` to the same URL as `TRADING_PROXY_TARGET`; the default now follows it.

The separate `npm run markets` process remains the legacy devnet service, with its original test wallets and database. Mainnet uses a separate `pm-amm-mainnet` directory inside the trading data directory. Test funds and old market addresses are not migrated to mainnet.

Add the pm-AMM program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` to the existing Privy `signTransaction` policy using the same `solana_program_instruction.programId` Equals/Allow rule as the Jupiter programs. Keep the other rules. No additional player wallet or seed phrase is needed.

pm-AMM actions use expiring, immutable server quotes followed by explicit confirmation with a fresh Privy login. The server checks the exact instruction and simulates the final transaction before signing. A submitted transaction whose confirmation is uncertain retains its spend reservation and cannot be replayed through the same quote.

An app-owned Privy wallet is the on-chain market authority/resolver, so players cannot bypass the recorded report/dispute process. It holds no player wallet keys. The market creator pays creation and launch rent from their shared wallet. An unsigned simulation measures the exact SOL top-up needed by the authority; that top-up and the program action execute atomically in one transaction. Unused SOL is not transferred as a reserve. Creation, launch and settlement transactions are capped at 0.025 SOL each including rent and network fees, and refunds/claims use the recipient's wallet for network fees. The shared SOL/day limit also applies.

The protocol's swap fee is included in pm-AMM quotes; there is no additional Jupiter desk fee on pm-AMM stakes. Price-based questions require a fresh Pyth account before creation, and settlement waits for a valid post-deadline update. Friends' questions retain their creator report, dispute window and staker vote flow.

## Browser security headers

Both the Vite development server and production preview set an enforced `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and a strict-origin referrer policy. The game cannot be embedded by another site (`frame-ancestors 'none'`). Production scripts do not permit inline JavaScript or general `eval`; local Draco decoding uses `wasm-unsafe-eval` and blob workers/fetches. Vite development refresh has an inline-script exception that is absent from preview.

The policy keeps wallet authentication, the same-host Nakama websocket, LiveKit voice and public market thumbnails available. The existing Internet-on-TV feature intentionally permits public HTTPS child frames and media; embedded websites retain their sandbox and their own frame restrictions. This does not permit those sites to frame the game. Recheck these headers on the actual public URL after changing the serving stack, then exercise game entry, avatar textures and the wallet UI before confirming Privy's security checklist.
