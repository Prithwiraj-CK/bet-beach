# Bet Beach

**Prediction markets, perps and pools you play with friends, in a 3D resort on Solana.**

Trading and betting are usually done alone, in a tab. Bet Beach puts them in one island resort in your browser: you walk up to a screen, take a side, and the people next to you see it happen.

- **Play:** [play.betbeach.online](https://play.betbeach.online). No email needed: choose **Try it as a guest · test money only**.
- **Watch:** [pitch video](https://www.youtube.com/watch?v=FQNrRKEyYd0) and [how it works](https://www.youtube.com/watch?v=lhYQWM83MdM), about 90 seconds each. Some players in the videos are demo bots.
- **Live numbers:** [play.betbeach.online/numbers.html](https://play.betbeach.online/numbers.html) shows players, rounds, volume and recent on-chain transactions.

## Try it

1. Enter as a guest. **M** opens the map and **H** opens the controls.
2. Walk to **Call It Arena**, on the lawn behind the Perps Arena. Stand on **YES** or **NO** and press **F** to call whether SOL goes up in the next 5-minute round.
3. While that round runs, go to a TV in the **Prediction Hall** or **Perps Arena** and press **T**. You get a $1,000 demo account at Jupiter's live prices.
4. In the **pm-AMM Hall**, press **G** to ask your own YES/NO question, or open the **Bookie Booth** tab and be the house.

## What is in the resort

| Place | What you do | Money |
|---|---|---|
| **Call It Arena** | A new SOL up-or-down round for each of Jupiter's 5-minute windows. Stake before the window starts, trade on pm-AMM while it runs, share the round with a link, climb the leaderboard. | Devnet test USDC only |
| **pm-AMM Hall** | Create YES/NO markets for your friends: stake, then trade. **Bookie Booth** lets you put liquidity into a market and watch your position. | Devnet test USDC by default |
| **Prediction Hall** | Jupiter prediction markets, including short crypto rounds, with charts, live screens and four TVs to sit at. | Demo account, or real USDC |
| **Perps Arena** | SOL, ETH and BTC perps through Jupiter, with an experimental once-a-day [trend bot](docs/TREND-BOT.md). | Demo account, or real USDC |
| **[Pool race](docs/POOL-RACE.md)** | Two computer swimmers race in the pool north of the Lagoon Bar. Bet before the start and keep trading during the first part of the swim. | Devnet test USDC by default |
| **Members lounge** | A shared TV for videos and music. During a watch party the host opens short questions ("Goal in the next 5 minutes?") priced on a pm-AMM curve. | Demo money only |

It is also a place to hang out: nearby chat and voice (hold **Z** to talk), a phone with friends, messages and calls, emotes, dances, seats, the Lagoon Bar, and block and report.

## Built during the hackathon

The hackathon opened on 1 December 2026. The resort itself (world, avatars, chat, bar and shared TV) came before it, along with an early trading desk that has since been replaced. Everything you can bet or trade on today was built in hackathon week:

| Date | Built |
|---|---|
| 2 Dec | pm-AMM markets with friends, **Prediction Hall** and **Perps Arena** on Jupiter |
| 4 Dec | **Call It Arena**, **pool race**, $1,000 demo account |
| 6 Dec | Email or Google sign-in |
| 7 Dec | **Bookie Booth**, watch-party questions, Call It Arena live in the resort |
| 8 Dec | Twitch channels on the lounge TV |

Guest mode, share links and the live numbers page were also added that week. This repository is a clean copy of our private one, so its commit dates do not show that timeline.

## How pm-AMM is used

The markets run on the [pm-AMM program](https://explorer.solana.com/address/GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y?cluster=devnet) through [`@pm-amm/sdk`](https://www.npmjs.com/package/@pm-amm/sdk).

1. **Stake.** A bet vault collects YES and NO stakes.
2. **Trade.** The vault launches into a pm-AMM market, and players buy and sell as the odds move.
3. **Settle.** Arena rounds follow Jupiter's result for the same 5-minute window. Price questions settle from Pyth. Other questions are reported by their creator, and a disputed report goes to a vote.

The Arena puts equal test USDC on both sides of each round, so one player is enough to start a market.

**Bookie Booth** uses `deposit_liquidity`, `withdraw_liquidity` and `redeem_pair`. Swap fees do not go to liquidity providers, and the pm-AMM paper expects a provider to lose money over a market's life, so the Booth shows value, profit and loss and expected daily cost, and never promises income. Details: [docs/BOOKIE-BOOTH.md](docs/BOOKIE-BOOTH.md).

## Money and safety

- **Guests use test money only.** A guest cannot link a wallet, and the real-money market routes refuse guests.
- **Real money is optional, 18+, and off until the operator switches it on.** It needs an email or Google sign-in, which creates a [Privy](https://privy.io) wallet. The server checks and simulates trading transactions before they are signed, with per-player limits. See [docs/TRADING-SETUP.md](docs/TRADING-SETUP.md) and [docs/PRIVY-POLICY.md](docs/PRIVY-POLICY.md).
- **Call It Arena and watch parties never touch real money.**
- The game never asks for a seed phrase or private key.

This is an original, fictional resort.

## Known limits

- Arena rounds and pool races open only while someone is there, and need devnet SOL in the resort's wallet.
- A few Bookie Booth deposits can exceed Solana's compute limit. A refused deposit moves no money.
- Watch-party questions are opened and settled by the host.
- Built for desktop browsers. Touch controls exist but have not been tested on a real phone.

## How it fits together

```mermaid
flowchart LR
  B[Browser<br/>React + three.js] --> N[Nakama<br/>game and social server]
  B --> V[LiveKit<br/>voice]
  B --> M[markets service<br/>devnet]
  B --> T[trading service]
  M --> P[pm-AMM program]
  M --> J[Jupiter results<br/>Pyth prices]
  T --> JT[Jupiter prediction<br/>and perps]
  T --> W[Privy wallets]
```

| Layer | Technology |
|---|---|
| Client | React 19, TypeScript, Vite, three.js, React Three Fiber, zustand |
| Game and social server | [Nakama](https://heroiclabs.com/nakama/) 3.42 with a TypeScript runtime module (authoritative match at 20 Hz) |
| Database | PostgreSQL 16 |
| Voice | [LiveKit](https://livekit.io) with Web Audio spatial panning |
| Markets | `markets/`: a Node service using `@pm-amm/sdk` and `@solana/web3.js` |
| Trading | `trading/`: a Node service for Privy wallets and Jupiter's prediction and perps APIs |

## Run it on your computer

You need Node.js 22 or newer, PostgreSQL 16, [LiveKit server](https://docs.livekit.io/home/self-hosting/local/) and the [Nakama 3.42.0](https://github.com/heroiclabs/nakama/releases/tag/v3.42.0) binary.

1. Put the Nakama binary at `.tools/nakama/nakama`.
2. Create the database: `createdb afterlife`
3. Install, set up the devnet markets once, and start:

```bash
npm ci
npm run markets:setup
npm run dev
```

4. Open http://127.0.0.1:5173. To try two players in one browser, add `?profile=two` to the second tab.

`markets:setup` makes a private devnet key in `.tools/` (ignored by git) and asks the faucets for test funds. The faucets have daily limits; the resort wallet it prints needs at least 0.3 devnet SOL before rounds open. The demo desks need no keys.

Optional settings are listed in `.env.example`; copy it to `.env`.

**Accounts:** a username by default. To require an email (Google or an emailed code) for every account, with a Privy wallet made at sign-up, see [docs/EMAIL-SIGN-IN.md](docs/EMAIL-SIGN-IN.md).

**Game owner:** sign in once, find your account ID in the Nakama console (http://127.0.0.1:7351), set `AFTERLIFE_ADMIN_USER_ID` in `.env` and restart. The weather, time and watch-party host controls then appear.

**Share it with a friend:** with `cloudflared` installed, `npm run share` builds the game and prints a temporary public link. Voice for people outside your computer needs a public LiveKit server; see `.env.example`.

## Check it

```bash
npm run typecheck
npm run build
npm ci --prefix scripts/animations
npm test
```

`npm test` needs the build output. One test is skipped because the licensed model it checks is not part of this repository.

Scripts that play the game against a running server (use a throwaway database, since they create accounts):

```bash
NAKAMA_PORT=7350 npm run e2e
```

The others are `e2e:bar`, `e2e:stools`, `e2e:staff`, `e2e:loungers`, `e2e:resort-tv`, `e2e:social`, `e2e:calls`, `e2e:edge` and `e2e:trading` in `server/package.json`. The call script also needs LiveKit.

## Layout

- `client/`: the browser game. The island is in `client/src/game/SolResort.tsx` and the `Resort*` / `resort*` files.
- `server/nakama/`: the authoritative game server module.
- `shared/`: layout, colliders, movement physics and protocol, used by client and server.
- `markets/`: pm-AMM markets, the Arena, the pool race and the Bookie Booth. Devnet.
- `trading/`: the desks, demo accounts, watch parties and the signing guard. Real trading stays off until `.tools/trading.private.json` turns it on. `node --import tsx trading/scripts/demo-server.ts` runs the desks with live Jupiter data and fake money.
- `deploy/`: server setup and release bundling.

Some names are broader than their use here: `District*` files are the sky, light, rain and map, and `villaTV` files are the lounge TV.

Asset sources and licences are listed in [ASSETS.md](ASSETS.md).
