/**
 * Local UI demo of the Prediction Hall and Perps Arena desks with NO real money: fake Privy (accepts
 * tokens `privy:<name>`), a fake chain and an in-memory Jupiter API. No trading API or Solana RPC
 * calls leave this demo. Quotes, signatures, execution results and market prices are fixtures.
 * Real game sign-in through a running Nakama is still required.
 *
 * Usage: TRADING_NAKAMA_URL=http://127.0.0.1:7350 TRADING_PORT=7360 node --import tsx trading/scripts/demo-server.ts
 * In a dev build of the client, set localStorage 'afterlife.trading.devPrivyToken' to 'privy:<name>'.
 * To try email-only accounts, give this and the game server the same EMAIL_SIGN_IN_SECRET.
 */
import { Keypair } from '@solana/web3.js';
import { createTradingServer, nakamaAuthenticator } from '../src/http.js';
import { Jupiter } from '../src/jupiter.js';
import { TradingService } from '../src/service.js';
import { TradingStore } from '../src/store.js';
import { FakeChain, FakeJupiterApi, FakeWallets, testConfig, usdcAta } from '../test/fakes.js';

const base = testConfig();
const config = testConfig({ limits: { ...base.limits, signsPerMinute: Number(process.env.DEMO_SIGNS_PER_MINUTE || base.limits.signsPerMinute) }, treasuryAddress: Keypair.generate().publicKey.toBase58(), tradingEnabled: process.env.DEMO_TRADING !== 'off', signInSecret: process.env.EMAIL_SIGN_IN_SECRET || '' });
const chain = new FakeChain();
chain.fake.existing.add(usdcAta(config.treasuryAddress));
const wallets = new FakeWallets();
const create = wallets.createWallet.bind(wallets);
wallets.createWallet = async (user: string) => {
  const w = await create(user);
  // Pretend the player deposited 2.5 SOL and 150 USDC.
  chain.fake.lamports.set(w.address, 2_500_000_000n);
  chain.fake.usdc.set(usdcAta(w.address), 150_000_000n);
  chain.fake.existing.add(usdcAta(w.address));
  return w;
};
const service = new TradingService({
  config: () => config, store: new TradingStore(null), wallets, chain,
  jupiter: new Jupiter(() => 'demo', new FakeJupiterApi().fetch),
});
const port = Number(process.env.TRADING_PORT || 7360);
createTradingServer(service, nakamaAuthenticator(process.env.TRADING_NAKAMA_URL || 'http://127.0.0.1:7350')).listen(port, '127.0.0.1', () =>
  console.log(`[trading demo] fake money and fixture market data, on http://127.0.0.1:${port}`),
);
