# Pool race

Two computer swimmers race in the pool north of the Lagoon Bar and players bet on the winner. A race opens only while someone is near that pool. It is a bet vault that takes stakes for 90 seconds, then trades on pm-AMM; the swim starts 35 seconds before trading ends, so there is live betting for the first part of it.

- The race is test money on Solana devnet only. The game reaches it on `/race/*`, which the client proxies to this service (`RACE_PROXY_TARGET`, default `127.0.0.1:7361`) whatever serves the hall's `/markets/*`. A service holding the shared mainnet wallet refuses to run one.
- The result comes from the swimmers' public form and a random seed. The first 8 hex characters of the seed's SHA-256 are in the on-chain market name before anyone bets, and the seed is published after the finish, so anyone can re-run `runRace` and check it.
- This service decides the result, so players are trusting it.
- Two house wallets put 40 test USDC on the swimmers, split by form odds, so one player alone can bet.
- Each race uses some of the resort wallet's devnet SOL; no race opens below 0.3.
