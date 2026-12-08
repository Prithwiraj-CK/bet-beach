# Trend bot (experimental)

A once-a-day auto-trader on the Perps Trade tab. Rule: after each finished UTC day, if SOL's last daily close is above its 50-day average the bot is long, otherwise short. It closes a position that has lost 25% of its collateral. It was tested on past prices only.

## Demo account

Always available, play money, SOL / ETH / BTC, 1x to 3x. Code: `trading/src/trend.ts`, `trading/src/demo.ts`.

## Real money (built, OFF by default)

Code: `trading/src/trend-real.ts`. Every route (`/trading/trend`, `/trading/trend/enable`, `/trading/trend/disable`) answers 404 and the section is hidden until the owner switches it on.

**Switch on:** in `settings.env` add `TREND_REAL_ENABLED=true` (real trading must already be on). Optional `TREND_REAL_CAP_USD=25` (per player, clamped to 1 to 100). Restart the services.

**Switch off:** remove the line (or set it to `false`) and restart. Every bot then closes its position and stops.

**Instant stop, no restart:** create an empty file named `trend-real.kill` in the trading data folder. Within 15 seconds every bot closes its position and stops. Delete the file to allow bots again (players turn theirs on again themselves). `TREND_REAL_KILL=true` in `settings.env` does the same after a restart.

**What it does for a player:** SOL only, about 1x (Jupiter's API refuses exactly 1.0, so it asks for 1.1x), USDC from the player's own wallet, never more than the amount the player chose (10 to the cap). The player opts in with a consent box and a fresh Privy login, and has an OFF button that closes the position.

**How it trades:** each open and close is a normal desk trade: quote, then the guard reads and simulates the transaction, then Privy signs with the server's policy-limited signer, then Jupiter's keeper fills it. Same daily limit, audit log and desk fee as a trade made by hand. The request is saved before it is sent. If the order fails, or the keeper has not filled it within 2 minutes, that player's bot is frozen: no retry, an `ALERT` line in `audit.jsonl` and the service log. To unfreeze after checking the player's positions:

```
UPDATE trend_real SET state='idle', note=NULL, tries=0 WHERE user_id='<game user id>';
```

**The stop only works while the server is running.** There is no stop on the blockchain.

## Privy policy

No new rule is needed. The bot's transactions use the Jupiter perps program, the oracle and signature-check programs, the system, token, associated-token and compute-budget programs, all already allowed by `docs/PRIVY-POLICY.md` rules 2, 3, 5, 6, 7, 9 and 10. Privy cannot see inside the perps instruction, so the amount limit is enforced by the server: the guard refuses to sign a transaction that takes more USDC than the confirmed collateral, and the bot never asks for more than the player's saved amount.
