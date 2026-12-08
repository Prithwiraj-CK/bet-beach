import {createPmAmm} from './pmamm.js';
import { loadConfig, readiness } from './config.js';
import { SolanaChain } from './chain.js';
import { createTradingServer, nakamaAuthenticator } from './http.js';
import { Jupiter } from './jupiter.js';
import { PrivyWallets } from './privy.js';
import { TradingService } from './service.js';
import { TradingStore } from './store.js';

const start = loadConfig();
const store = new TradingStore(start.dataDir);
const recovered = store.recoverStuckSigning(Date.now(), 0);
if (recovered) console.warn(`[trading] ${recovered} action(s) were interrupted by a restart; they are marked failed. Check audit.jsonl and the chain.`);
// The RPC address can carry an API key, so it is read dynamically here and never printed.
const chain = new SolanaChain(() => loadConfig().solanaRpcUrl);
const wallets = new PrivyWallets(() => loadConfig());
const service = new TradingService({
  config: () => loadConfig(),
  store,
  wallets,
  chain,
  // The API key is read on each request, so adding one to the private file takes effect at once.
  jupiter: new Jupiter(() => loadConfig().jupiterApiKey),
});
const pm = createPmAmm(() => loadConfig(),store,wallets,u=>service.limit(u,'sign'),(u,basis,kind)=>service.chargeMarketFee(u,basis,kind));
void pm.verify().catch(()=>console.warn('[pm-AMM] mainnet program check pending; orders require verification.'));
const server = createTradingServer(service, nakamaAuthenticator(start.nakamaUrl),pm.routes);
server.listen(start.port, start.host, () => {
  const r = readiness(start);
  console.log(`[trading] listening on http://${start.host}:${start.port}`);
  console.log(r.trading ? '[trading] real trading is ON' : `[trading] real trading is OFF. Missing: ${r.missing.join(', ')}`);
});
const timer=setInterval(()=>{if(!pm.ready()){void pm.verify().catch(()=>{});return;}if(readiness(loadConfig()).trading) void pm.service.tick();},15000);
service.warmScreens();
const demoTimer=setInterval(()=>void service.demo.tick().catch(()=>{}),15000);
const watchTimer=setInterval(()=>{try{service.watch.tick();}catch{}},30000);
const trendTimer=setInterval(()=>void service.trendReal.tick().catch(()=>{}),15000);
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => {clearInterval(timer);clearInterval(demoTimer);clearInterval(trendTimer);clearInterval(watchTimer);server.close(() => process.exit(0));});
