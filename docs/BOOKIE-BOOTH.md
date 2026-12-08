# Bookie Booth: be the house

In the pm-AMM Hall panel, the **Bookie Booth** tab lets any player put USDC into a trading market as liquidity, see what the position is worth, take it out whenever they like, and see how they rank against other bookies.

## What a bookie really gets (from the pm-AMM SDK itself)

- The 2% swap fee does **not** go to liquidity providers. Half goes to the protocol, half to the market's creator.
- A provider's money is released back to them as YES and NO tokens as the market runs down (the paper's continuous "dC_t").
- The paper's expected cost is that a provider ends with about **half** of what they put in over a market's whole life (`expectedTerminalWealth`), spread evenly instead of arriving at the end.

So the Booth shows value, profit and loss, and the expected cost per day. It never promises fee income, and the confirm step says bookies are expected to lose money. The reward is the leaderboard.

## How it works

- **Put in:** `deposit_liquidity` into a launched market that is not a pool race and has at least 3 minutes left. 1 to 100 USDC at a time.
- **Take out:** `withdraw_liquidity` burns shares and pays the matching YES and NO tokens (and any already released). Equal amounts of both are then turned back into USDC with `redeem_pair`. Odd leftover tokens stay in the player's wallet. If the pairing step fails, the money is safe in the wallet as tokens and the player is told.
- **Leaderboard:** ranked by profit as a share of what was put in: money back (USDC plus leftovers valued when taken out) plus what is still in pools, minus what went in.
- Code: `markets/src/bookie.ts` (the maths), `markets/src/service.ts` (`bookie*` methods), `client/src/ui/BookieBooth.tsx`.

## Test money and real money

- **Demo accounts** use the devnet markets service (`/demo-markets/bookie`) with test USDC. Always on.
- **Real accounts** use the trading service (`/markets/bookie`, then quote and confirm with the Privy token). **Off by default.** The deposit step is refused by the server and by the wallet signer unless the switch is on. Taking money out never depends on the switch.

To switch real deposits on, add to `/opt/sol-resort/settings.env` and restart `sol-resort`:

```
BOOKIE_REAL_ENABLED=true
BOOKIE_REAL_ALLOW=*
BOOKIE_REAL_MAX_DEPOSIT_USD=5
```

`BOOKIE_REAL_ALLOW` is `*` for every signed-in player, or a comma-separated list of game account ids; empty means the owner only. The cap is optional and defaults to 5. Keep each setting on its own line, with no comments after it.

Set `BOOKIE_REAL_ENABLED=false` (or remove it) to turn it off again. The shared wallet limits (per trade and per day) apply as well.

## Not yet checked

- The deposit, withdraw and pairing steps have **not** been run against the real program. The devnet public SOL faucet is closed, so `markets/scripts/smoke-bookie.ts` needs a funded devnet builder wallet: run `node --import tsx markets/scripts/smoke-bookie.ts` with the markets service's own config. It launches a market, deposits, checks the position maths against the chain, trades, withdraws half and pairs the tokens.
- Everything else is covered by unit tests with a fake chain, and the three instruction builders are checked against the wallet's intended-action rule.
