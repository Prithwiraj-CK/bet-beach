import { Chain } from './chain.js';
import { loadConfig } from './config.js';
import { createMarketsServer, nakamaAuthenticator } from './http.js';
import { Jupiter5m } from './jup.js';
import { Pyth } from './pyth.js';
import { MarketsService } from './service.js';
import { Store } from './store.js';
import { builderKeypair } from './wallets.js';

const start = loadConfig();
if (!start.masterSecret) throw new Error('No master secret yet. Run: npm run markets:setup');
const chain = new Chain(start.rpcUrl);
await chain.assertDevnet();
const store = new Store(start.dataDir);
const service = new MarketsService({
  config: () => loadConfig(), store, chain, pyth: new Pyth(chain.connection), jup: new Jupiter5m(process.env.JUPITER_API_KEY ?? ''),
});
const server = createMarketsServer(service, nakamaAuthenticator(start.nakamaUrl));
server.listen(start.port, start.host, async () => {
  const b = await chain.balances(builderKeypair(start.masterSecret).publicKey);
  console.log(`[markets] listening on http://${start.host}:${start.port} (Solana devnet, test money only)`);
  console.log(`[markets] resort wallet holds ${b.sol.toFixed(3)} devnet SOL and ${b.usdc.toFixed(2)} test USDC`);
  if (b.sol < 0.2) console.warn('[markets] the resort wallet is low on devnet SOL: new markets and wallet top-ups will fail soon.');
});
const timer = setInterval(() => void service.tick(), 5_000);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { clearInterval(timer); server.close(() => process.exit(0)); });
