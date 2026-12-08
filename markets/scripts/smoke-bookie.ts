/**
 * Devnet check of the Bookie Booth against the real pm-AMM program, with a throwaway master secret (nothing of the resort's):
 * launch a market, put liquidity in as a bookie, check the position maths against the chain, trade, take half out, pair the tokens back.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { PublicKey } from '@solana/web3.js';
import { Chain, explorer } from '../src/chain.js';
import { loadConfig } from '../src/config.js';
import { poolFacts, position } from '../src/bookie.js';
import { marketState } from '../src/quotes.js';
import { builderKeypair, playerKeypair, requestFaucet } from '../src/wallets.js';

const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const log0 = log;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// The owner's own devnet wallets (a funded builder is needed: the public devnet SOL faucet is closed). Set SMOKE_SECRET_FILE to use a
// throwaway secret kept in that file instead.
const secretFile = process.env.SMOKE_SECRET_FILE;
const secret = secretFile ? (existsSync(secretFile) ? readFileSync(secretFile, 'utf8').trim() : (() => { const x = randomBytes(32).toString('hex'); writeFileSync(secretFile, x, { mode: 0o600 }); return x; })()) : loadConfig().masterSecret;
const chain = new Chain(process.env.RPC || 'https://api.devnet.solana.com');
const builder = builderKeypair(secret);
// Devnet SOL for the builder, from the public airdrop (it is rate limited, so try a few times).
for (let i = 0; i < 3 && (await chain.balances(builder.publicKey)).sol < 0.5; i++) {
  try { await chain.connection.confirmTransaction(await chain.connection.requestAirdrop(builder.publicKey, 1_000_000_000), 'confirmed'); } catch (e) { console.log('airdrop:', (e as Error).message.slice(0, 80)); await sleep(8000); }
}
log0('builder SOL', (await chain.balances(builder.publicKey)).sol);
const [alice, bob, carol] = ['alice', 'bob', 'carol'].map((n) => playerKeypair(secret, `smoke:${n}`));

for (const [name, kp, role] of [['builder', builder, 'builder'], ['alice', alice, 'player'], ['bob', bob, 'player'], ['carol', carol, 'player']] as const) {
  const f = await requestFaucet(kp.publicKey.toBase58(), role as 'player' | 'builder');
  log(name, f.ok ? `faucet +${f.usdc ?? 0} USDC +${f.sol ?? 0} SOL` : 'faucet: ' + f.error, JSON.stringify(await chain.balances(kp.publicKey)));
}
for (const kp of [alice, bob, carol]) {
  const b = await chain.balances(kp.publicKey);
  if (b.sol < 0.05) await chain.sendSol(builder, kp.publicKey, 0.06 - b.sol).catch((e) => log('sendSol failed', (e as Error).message.slice(0, 120)));
}

const created = await chain.createBetVault(builder, { name: 'Bookie smoke ' + Date.now().toString(36) + '?', commitSecs: 45, marketSecs: 900, minTotal: 2, voidGraceSecs: 600 });
const vault = new PublicKey(created.betVaultPda);
log('vault', explorer(created.betVaultPda));
await chain.betCommit(alice, vault, 'yes', 6);
await chain.betCommit(bob, vault, 'no', 5);
let v = (await chain.vaults([vault]))[0]!;
while (Date.now() / 1000 < v.commitEndTs.toNumber() + 2) await sleep(3000);
const launched = await chain.launch(builder, vault);
const market = new PublicKey(launched.marketPda);
log('launched', explorer(launched.marketPda));

const read = async () => (await chain.markets([market]))[0]!;
let m = await read();
const facts = poolFacts(m);
log('pool', JSON.stringify(facts), 'chance YES', (marketState(m).price * 100).toFixed(1) + '%');

const usdc0 = (await chain.balances(carol.publicKey)).usdc;
log('carol deposits 10 →', (await chain.lpDeposit(carol, market, 10)).slice(0, 12));
await sleep(2500);
m = await read();
const [lp] = await chain.lpPositions([{ market, owner: carol.publicKey }]);
const pos = position(m, lp)!;
log('position', JSON.stringify(pos));
const spent = usdc0 - (await chain.balances(carol.publicKey)).usdc;
log('USDC left carol', spent.toFixed(4), '(expect 10) | value now', pos.value.toFixed(4), 'deposited', pos.deposited.toFixed(4), 'pool share %', pos.poolSharePct.toFixed(2));
if (Math.abs(spent - 10) > 0.01) throw new Error('deposit did not take 10 USDC');
if (Math.abs(pos.deposited - 10) > 0.01) throw new Error('position.deposited is not 10: units wrong');
if (pos.value < 7 || pos.value > 10.5) throw new Error('position value is not near the deposit: ' + pos.value);

// Traders move the price, so the bookie's value changes.
await chain.swap(alice, market, 'usdcToYes', 3_000_000);
await sleep(2500);
m = await read();
const [lp2] = await chain.lpPositions([{ market, owner: carol.publicKey }]);
log('after a trade: price', (marketState(m).price * 100).toFixed(1) + '%', 'position', JSON.stringify(position(m, lp2)));

// Take half out, pair the tokens.
const before = await chain.outcomeTokens(market, carol.publicKey);
const usdcBefore = (await chain.balances(carol.publicKey)).usdc;
const burn = lp2!.shares.muln(50).divn(100);
log('withdraw 50% →', (await chain.lpWithdraw(carol, market, burn)).slice(0, 12));
await sleep(2500);
const after = await chain.outcomeTokens(market, carol.publicKey);
const gotYes = after.yes - before.yes, gotNo = after.no - before.no;
log('tokens received YES', gotYes / 1e6, 'NO', gotNo / 1e6);
const pair = Math.floor(Math.min(gotYes, gotNo));
if (pair >= 1) log('redeem pair', pair / 1e6, '→', (await chain.redeemPair(carol, market, pair)).slice(0, 12));
await sleep(2500);
const back = (await chain.balances(carol.publicKey)).usdc - usdcBefore;
log('USDC back from the pairing', back.toFixed(4), '(expect', (pair / 1e6).toFixed(4) + ')');
if (Math.abs(back - pair / 1e6) > 0.01) throw new Error('redeem did not return the pair value');
const [lp3] = await chain.lpPositions([{ market, owner: carol.publicKey }]);
log('what is left in the pool for carol', JSON.stringify(position(await read(), lp3)));
log('BOOKIE SMOKE OK');
