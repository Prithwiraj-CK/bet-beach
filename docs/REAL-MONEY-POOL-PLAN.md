# Real-money bets on the pool race: plan

Status: a plan only. Nothing here is built. Written 2026-12-06.

## Where things stand today

- The pool race runs in the **markets service on Solana devnet** (`markets/src/service.ts`, `markets/src/race.ts`). Test USDC only.
- The real-money pm-AMM Hall runs inside the **trading service** (`trading/src/pmamm.ts`) on mainnet, with each player's own Privy wallet and a quote-then-confirm step for every action.
- The race code refuses to run on the real-money service on purpose (`markets/src/service.ts`: "Pool races use test money only").
- To make sure every race launches, the resort **covers both sides itself** (`coverRace`, `RACE_COVER`). With test money that costs nothing. With real money it would be the house's own USDC at risk.
- The race result comes from a secret seed that the **server picks and knows**. Its fingerprint is committed before betting and the seed is published after. That proves the result was not changed. It does not prove nobody used it: whoever runs the server knows the winner while bets are still open.

## Design (recommended)

**One race, two pools.** Each race keeps its demo market. A second, real-money market opens beside it on mainnet from the same seed and swimmers. The panel gets a **Demo / Real** switch, so friends can keep playing for free. Both markets finish with the same winner.

**Fair randomness.** Replace "the server picks the seed" with commit-and-reveal mixed with a public random beacon published after betting closes (for example drand). Then nobody, including the owner, can know the result when bets are open. This is the main fairness fix, and it should be done before any real bet.

**Who pays what.**
- Players stake from their own Privy wallet (USDC), and need a little SOL for fees. The panel checks both and says what is missing.
- The resort's own wallet pays rent and launches and resolves the market. It does not bet by default (see decision 2).
- Resolution is automatic from the seed. If one side has no bets, or the market cannot launch, every stake is refunded by the vault.

**Guards.**
- A separate switch for real races, `RACE_REAL_ENABLED`, apart from `TRADING_ENABLED`, so you can stop races without stopping the desks.
- Per-bet cap, per-day cap and a tester allowlist at the start.
- The existing signing rate limit and audit log, plus a reconcile job that compares the vault with our records.
- Real races pause by themselves if the resort wallet runs low.

## Build steps

1. **Randomness change** in `markets/src/race.ts` and `shared/src/race.ts`, with tests, including a replay check.
2. **Run races on the real-money service**: lift the test-money block behind a flag, add the resort operator wallet as race creator and resolver, add the opening, resolving and refund loops to `trading/src/pmamm.ts`.
3. **Real bet path**: `POST /trading/race/*` using quote then confirm with the Privy token, per-bet and per-day caps, allowlist, audit lines.
4. **Panel**: Demo / Real switch, a plain "real money, you can lose it" confirm before the first bet, balance and missing-SOL messages, clear states for open, closed, refunded and paid.
5. **Tests**: unit rules, fake-chain integration (double bet, bet after close, one-sided race, void, refund), then the two-bot suite extended with real-mode probes.
6. **Rehearsal on devnet** with real Privy wallets and devnet USDC: you and a few friends, full cycle including a refund.
7. **Mainnet, tiny**: allowlist only, a few dollars per bet, one week, daily reconcile.
8. **Widen** caps and access only after a clean week.

Rough size: steps 1–5 are about one to two days of focused work. Steps 6–8 depend on your testers, not on me.

## Decisions that are yours

1. **Legal.** Paying out real money on a chance event is gambling in most countries. The site is international. Before step 7, take advice on licensing, blocked countries, an age limit and checks on players. I can build the country block and age gate, but I cannot judge what is legal for you.
2. **House cover.** Today the resort puts test money on both sides so every race launches. With real money, choose one: no cover (races refund when one side is empty, which will be common with few players), or a small funded cover you accept can lose.
3. **Caps.** Starting per-bet and per-day limits. Suggestion: $5 and $25, allowlist of up to 10 people.
4. **Fee.** Whether race bets carry the 0.1% desk fee. Fee figures stay hidden from players either way.
5. **Funding the resort wallet** for rent and fees, and who tops it up.

## What I will not do

Place bets or move money myself. Testing with real funds is yours to do, with your own wallet.

## Main risks

- A bug that loses or locks player money: the reason for devnet rehearsal, caps and the allowlist.
- Solana or RPC trouble during a race (a paid RPC is already in use): refunds must work when a race cannot finish.
- The resolver key: a stolen key could resolve the wrong way. Keep it as is in Privy, with a policy limited to this program.
- Regulation (decision 1).

## Build log

**Step 1, fair seed: done and tested, not deployed.** Every new race now has a drand round fixed at creation, equal to the moment the race starts. The seed is finished by that round's public randomness, fetched from two independent relays that must agree. Nothing about the winner exists, even on the server, until the race starts. Test-money races fall back to the resort seed after 20 seconds and say so; real-money races never fall back and are called off and refunded instead. Races already stored keep working from their seed alone. The panel shows the round and number next to the seed after the race. While doing this I also fixed a save bug: updating a stored race row never wrote the race column, so the beacon would not have been kept.

**What step 2 needs before it can start** (found in the code):
- The real-money chain class is fixed to mainnet and real USDC. A devnet rehearsal needs a setting for network and USDC mint.
- It only knows wallets of the form `game:<id>`. The race's house identities (race creator, optional cover) have no wallet there. The race creator and resolver must be the resort operator wallet, which needs its own funding rules.
- The existing race runner lives in the test-money markets service. The real runner has to open, launch, resolve and refund through the Privy path, with its per-minute signing limit, and must not let a real race hold the pool when the wallet is low.
- Decisions 2 (house cover) and 3 (limits) change that code, so they come first.

**Steps 2 to 4, built and tested with fakes, not deployed. Your choices: no house cover, $5 a bet, $25 a day, invited players only.**
- *Switches* (private trading file, all off by default; the environment can only switch the race off): `raceRealEnabled`, `raceRealMaxBetUsd` (5), `raceRealMaxDailyUsd` (25), `raceRealAllow` (list of game account ids), `pmammNetwork` (`mainnet-beta` or `devnet`).
- *Real races* run on the pm-AMM service only while `raceRealEnabled` is on and trading is ready. No house cover: if one side has no bets, every stake is refunded. No live trading on real races: bets are placed before the race starts.
- *Resort wallet*: the operator wallet opens, launches, resolves, settles and voids race markets. It can never bet, trade or claim, signs nothing for any player, and refuses to sign when the race switch is off.
- *Limits* are checked when a bet is quoted and again when it is confirmed. A bet that is refused uses none of the daily allowance.
- *Panel*: players on the list see a Test money / Real money switch. A real bet shows a "real money, you can lose it" confirm step before anything is spent. Everyone else sees nothing new.
- *Network*: `pmammNetwork: "devnet"` points the real-money path at devnet with test USDC, for the rehearsal. Explorer links follow the network.

**Still to do:** step 6, the rehearsal on devnet with real Privy wallets (needs your Privy keys and a separate trading service so the live halls stay on mainnet); the panel has not been looked at on screen; payouts and refunds for races on the real path rely on the hall's existing claim and refund code, which has not been exercised on a race.

**To run a rehearsal** (yours to do, it uses your secrets): start a second trading service with its own data folder and port, with a private file containing `tradingEnabled: true`, `pmammNetwork: "devnet"`, a devnet `solanaRpcUrl`, your Privy values, `raceRealEnabled: true` and `raceRealAllow: ["<your game account id>"]`. Fund the Privy operator wallet with devnet SOL, and your player wallet with devnet SOL and devnet USDC.
