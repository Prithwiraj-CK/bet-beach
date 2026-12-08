/** End-to-end check on devnet: create → two stakes → launch → trade → resolve → settle → claim. */
import { PublicKey } from '@solana/web3.js';
import { loadConfig } from '../src/config.js';
import { Chain, explorer, toUsdc } from '../src/chain.js';
import { builderKeypair, playerKeypair, requestFaucet } from '../src/wallets.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cfg = loadConfig();
const chain = new Chain(cfg.rpcUrl);
const builder = builderKeypair(cfg.masterSecret);
const tag = Date.now().toString(36);
const [alice, bob, carol] = ['alice', 'bob', 'carol'].map((n) => playerKeypair(cfg.masterSecret, `smoke:${n}:${tag}`));
for (const p of [alice, bob, carol]) {
  const f = await requestFaucet(p.publicKey.toBase58(), 'player');
  const b = await chain.balances(p.publicKey);
  if (b.sol < 0.015) await chain.sendSol(builder, p.publicKey, 0.02 - b.sol);
  console.log('player', p.publicKey.toBase58().slice(0, 6), f.ok ? `faucet +${f.usdc} USDC +${f.sol} SOL` : f.error, await chain.balances(p.publicKey));
}
const created = await chain.createBetVault(builder, { name: 'Smoke test ' + tag + '?', commitSecs: 60, marketSecs: 420, minTotal: 2, voidGraceSecs: 600 });
const vault = new PublicKey(created.betVaultPda);
console.log('vault', explorer(created.betVaultPda));
console.log('alice YES 7', await chain.betCommit(alice, vault, 'yes', 7));
console.log('bob NO 3', await chain.betCommit(bob, vault, 'no', 3));
let v = (await chain.vaults([vault]))[0]!;
while (Date.now() / 1000 < v.commitEndTs.toNumber() + 2) await sleep(3000);
const launched = await chain.launch(builder, vault);
const market = new PublicKey(launched.marketPda);
console.log('launched market', launched.marketId, explorer(launched.marketPda));
const m = (await chain.markets([market]))[0]!;
console.log('price YES', chain.price(m).toFixed(3));
const t = await chain.swap(carol, market, 'usdcToYes', 2_000_000);
console.log('carol bought YES for 2: expected', t.expectedOut / 1e6, 'fee', t.fee / 1e6);
console.log('carol tokens', await chain.outcomeTokens(market, carol.publicKey));
while (Date.now() / 1000 < (await chain.markets([market]))[0]!.endTs.toNumber() + 2) await sleep(10000);
console.log('resolve YES', await chain.resolve(builder, vault, 'yes'));
console.log('settle', await chain.settle(builder, vault));
for (const [n, p] of [['alice', alice], ['bob', bob]] as const) {
  const before = (await chain.balances(p.publicKey)).usdc;
  try { await chain.claimBet(p, vault); } catch (e) { console.log(n, 'claim error', (e as Error).message.slice(0, 160)); }
  console.log(n, 'claim delta', ((await chain.balances(p.publicKey)).usdc - before).toFixed(4));
}
const cb = (await chain.balances(carol.publicKey)).usdc;
await chain.claimWinnings(carol, market);
console.log('carol winnings', ((await chain.balances(carol.publicKey)).usdc - cb).toFixed(4));
v = (await chain.vaults([vault]))[0]!;
console.log('vault settled', v.settled, 'winningSide', v.winningSide, 'paidOut', toUsdc(v.paidOut));
