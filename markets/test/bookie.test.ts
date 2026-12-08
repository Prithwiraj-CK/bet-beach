import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { BOOKIE, checkDeposit, checkPercent, leaderboard, poolFacts, position, previewDeposit } from '../src/bookie.js';
import { marketState } from '../src/quotes.js';
import { BN, math } from '../src/sdk.js';
import { MarketsService } from '../src/service.js';
import { Store } from '../src/store.js';
import type { MarketsConfig } from '../src/config.js';

/** A number as the program stores it: 48 fraction bits. */
const q = (n: number) => new BN((BigInt(Math.round(n * 2 ** 20)) << 28n).toString());
const NOW = Math.floor(Date.UTC(2026, 11, 6, 12) / 1000);

/** A market with a day left, evenly priced, 1000 shares of liquidity in all. */
function market(over: Record<string, unknown> = {}): any {
  const endTs = NOW + 86_400, lZero = 600;
  const lEff = lZero * Math.sqrt(endTs - NOW);
  const side = lEff * 0.3989422804; // at a 50% price each reserve is about this
  return {
    endTs: new BN(endTs), lZero: q(lZero), reserveYes: q(side), reserveNo: q(side), lastAccrualTs: new BN(NOW),
    totalLpShares: q(1000), cumYesPerShare: q(0), cumNoPerShare: q(0), resolved: false, winningSide: 0, ...over,
  };
}
const lp = (shares: number, deposited: number): any => ({ shares: q(shares), collateralDeposited: new BN(Math.round(deposited * 1e6)), yesPerShareCheckpoint: q(0), noPerShareCheckpoint: q(0), excessYes: new BN(0), excessNo: new BN(0) });

test('amounts are checked with plain messages', () => {
  assert.equal(checkDeposit('12.345'), 12.35);
  assert.throws(() => checkDeposit(0.5), /at least 1/);
  assert.throws(() => checkDeposit(101), /at most 100/);
  assert.throws(() => checkDeposit('lots'), /amount/);
  assert.equal(checkPercent(100), 100);
  assert.throws(() => checkPercent(0), /1% to 100%/);
  assert.throws(() => checkPercent(101), /1% to 100%/);
});

test('an open market reports its pool and what bookies are expected to lose a day', () => {
  const f = poolFacts(market(), NOW);
  assert.equal(f.open, true);
  assert.ok(f.poolUsdc > 0);
  // The paper: with one day left the expected daily cost is half the pool.
  assert.ok(Math.abs(f.dailyCostPct - 50) < 1, `daily cost ${f.dailyCostPct}`);
  assert.equal(poolFacts(market(), NOW + 86_500).open, false, 'past its end');
  assert.equal(poolFacts(market({ resolved: true }), NOW).open, false, 'resolved');
});

test('a 5-minute round shows its cost to the end (about half), not a per-day rate in the thousands', () => {
  // Six minutes before the end of a market: the daily rate extrapolates to ~12000%, which was what the Booth showed.
  const f = poolFacts(market(), NOW + 86_400 - 360);
  assert.ok(f.dailyCostPct > 1000, `daily rate ${f.dailyCostPct}`);
  assert.ok(Math.abs(f.costToEndPct - 50) < 2, `cost to end ${f.costToEndPct}`);
  assert.ok(Math.abs(poolFacts(market(), NOW).costToEndPct - 50) < 1, 'a day left: also about half');
});

test('a deposit preview says how much of the pool it buys and the expected end value', () => {
  const p = previewDeposit(market(), 10, NOW);
  assert.ok(p.poolSharePct > 0 && p.poolSharePct < 100);
  assert.equal(p.expectedAtEnd, 5);
});

test('a position is worth its share of the pool, by the same maths as the SDK', () => {
  const m = market();
  const s = marketState(m, NOW);
  const whole = math.poolValue(s.price, s.lEff) / 1e6;
  const mine = position(m, lp(250, 100), NOW)!; // a quarter of the shares
  assert.ok(Math.abs(mine.value - whole / 4) < 1e-6);
  assert.equal(mine.deposited, 100);
  assert.ok(Math.abs(mine.poolSharePct - 25) < 1e-9);
  assert.equal(position(m, null, NOW), null);
  assert.equal(position(m, lp(0, 5), NOW), null, 'no shares, no position');
});

test('tokens the pool has released to a bookie count toward what they own', () => {
  const released = position(market({ cumYesPerShare: q(1000), cumNoPerShare: q(2000) }), lp(10, 5), NOW)!;
  const none = position(market(), lp(10, 5), NOW)!;
  assert.ok(released.releasedYes > 0 && released.releasedNo > released.releasedYes);
  assert.ok(released.value > none.value);
  assert.ok(released.ifYes > none.ifYes);
});

test('the leaderboard ranks by profit as a share of what went in, counting open pools and leftovers', () => {
  const ledger = [
    { market_id: 'a', who: 'ana', kind: 'deposit' as const, usdc: 100, leftover: 0, at: 1 },
    { market_id: 'a', who: 'ben', kind: 'deposit' as const, usdc: 10, leftover: 0, at: 2 },
    { market_id: 'a', who: 'ben', kind: 'withdraw' as const, usdc: 8, leftover: 3, at: 3 },
    { market_id: 'b', who: 'cy', kind: 'deposit' as const, usdc: 20, leftover: 0, at: 4 },
    { market_id: 'b', who: 'dee', kind: 'withdraw' as const, usdc: 5, leftover: 0, at: 5 },
  ];
  const board = leaderboard(ledger, [{ who: 'ana', marketId: 'a', value: 80 }, { who: 'cy', marketId: 'b', value: 30 }, { who: 'dee', marketId: 'b', value: 99 }]);
  assert.deepEqual(board.map((b) => b.who), ['cy', 'ben', 'ana'], 'dee never put money in, so is not ranked');
  assert.equal(board[0].pnl, 10);
  assert.equal(board[1].pnl, 1); // 8 + 3 - 10
  assert.equal(board[2].pnl, -20);
  assert.equal(Math.round(board[2].pnlPct), -20);
});

// ---------- the service, with a fake chain ----------

function fixture() {
  let now = NOW * 1000;
  const m = market();
  const sent: string[] = [];
  const wallets = new Map<string, Keypair>();
  const who = (k: string) => wallets.get(k) ?? (wallets.set(k, Keypair.generate()), wallets.get(k)!);
  const positions = new Map<string, any>();
  const tokens = new Map<string, { yes: number; no: number }>();
  const usdc = new Map<string, number>();
  const chain: any = {
    settings: { network: 'devnet' },
    markets: async (list: PublicKey[]) => list.map(() => m),
    vaults: async (list: PublicKey[]) => list.map(() => null),
    price: () => 0.5,
    balances: async (o: PublicKey) => ({ sol: 1, usdc: usdc.get(o.toBase58()) ?? 500 }),
    outcomeTokens: async (_m: PublicKey, o: PublicKey) => tokens.get(o.toBase58()) ?? { yes: 0, no: 0 },
    lpPositions: async (pairs: { market: PublicKey; owner: PublicKey }[]) => pairs.map((p) => positions.get(p.owner.toBase58()) ?? null),
    lpDeposit: async (p: Keypair, _m: PublicKey, amount: number) => { sent.push('deposit ' + amount); positions.set(p.publicKey.toBase58(), lp(100, amount)); usdc.set(p.publicKey.toBase58(), 500 - amount); return 'sigDeposit'; },
    lpWithdraw: async (p: Keypair, _m: PublicKey, burn: any) => { sent.push('withdraw ' + (burn.eq(q(50)) ? 'half' : 'other')); tokens.set(p.publicKey.toBase58(), { yes: 7_000_000, no: 5_000_000 }); return 'sigWithdraw'; },
    redeemPair: async (p: Keypair, _m: PublicKey, amount: number) => { sent.push('redeem ' + amount); usdc.set(p.publicKey.toBase58(), (usdc.get(p.publicKey.toBase58()) ?? 500) + amount / 1e6); return 'sigRedeem'; },
  };
  const store = new Store(null);
  const service = new MarketsService({ config: () => ({ masterSecret: '1'.repeat(64) }) as MarketsConfig, store, chain, pyth: {} as any, now: () => now, sharedWallet: { wallet: (k: string) => who(k), ensureFunded: async () => {} } });
  const addMarket = (id: string, kind: 'friends' | 'race' = 'friends') => store.saveMarket({
    id, vault: Keypair.generate().publicKey.toBase58(), market: Keypair.generate().publicKey.toBase58(), kind, question: 'Will it rain?', creator: 'game:z', createdAt: now - 60_000,
    commitEnd: now - 30_000, marketEnd: now + 86_400_000, phase: 'trading', proposed: null, disputeUntil: null, disputedBy: null, disputeReason: null, voteUntil: null, outcome: null, price: null, closedAt: null,
  } as any);
  return { service, store, sent, addMarket, wait: (ms: number) => { now += ms; } };
}

test('Booth: a bookie puts money in, shows on the board, and the retry of a tap does not deposit twice', async () => {
  const f = fixture();
  f.addMarket('m1');
  f.service.seen('game:ana', 'Ana');
  const before = await f.service.bookie('game:ana');
  assert.equal(before.pools.length, 1);
  assert.equal(before.pools[0].canDeposit, true);
  assert.equal(before.me, null);
  const r = await f.service.bookieDeposit('game:ana', { id: 'm1', usdc: 10, requestId: 'req-aaaaaaaa' });
  assert.equal(r.signature, 'sigDeposit');
  await f.service.bookieDeposit('game:ana', { id: 'm1', usdc: 10, requestId: 'req-aaaaaaaa' });
  assert.deepEqual(f.sent, ['deposit 10'], 'the same request id ran once');
  const after = await f.service.bookie('game:ana');
  assert.equal(after.pools[0].mine?.deposited, 10);
  assert.equal(after.me?.rank, 1);
  assert.equal(after.board[0].name, 'Ana');
  assert.equal(after.board[0].mine, true);
});

test('Booth: pool races, unknown markets, bad amounts and markets about to end are refused', async () => {
  const f = fixture();
  f.addMarket('race1', 'race');
  f.addMarket('m1');
  await assert.rejects(() => f.service.bookieDeposit('game:ana', { id: 'race1', usdc: 5, requestId: 'req-bbbbbbbb' }), /not taking liquidity/);
  await assert.rejects(() => f.service.bookieDeposit('game:ana', { id: 'nope', usdc: 5, requestId: 'req-cccccccc' }), /not found/);
  await assert.rejects(() => f.service.bookieDeposit('game:ana', { id: 'm1', usdc: 5000, requestId: 'req-dddddddd' }), /at most/);
  f.wait(86_400_000 - 120_000); // two minutes left, less than the cut-off
  await assert.rejects(() => f.service.bookieDeposit('game:ana', { id: 'm1', usdc: 5, requestId: 'req-eeeeeeee' }), /too close/);
  assert.deepEqual(f.sent, [], 'nothing was sent to the chain');
});

test('Booth: taking money out pairs the YES and NO tokens back into USDC and leaves the odd ones', async () => {
  const f = fixture();
  f.addMarket('m1');
  await f.service.bookieDeposit('game:ana', { id: 'm1', usdc: 10, requestId: 'req-ffffffff' });
  const r = await f.service.bookieWithdraw('game:ana', { id: 'm1', percent: 50, requestId: 'req-gggggggg' });
  // 7 YES and 5 NO came out: 5 pairs are redeemed to 5 USDC, 2 YES stay in the wallet.
  assert.deepEqual(f.sent, ['deposit 10', 'withdraw half', 'redeem 5000000']);
  assert.equal(r.usdc, 5);
  assert.ok(r.leftoverTokens > 0 && r.leftoverTokens <= 2, 'two spare YES tokens, valued at the price');
  await assert.rejects(() => f.service.bookieWithdraw('game:ben', { id: 'm1', percent: 100, requestId: 'req-hhhhhhhh' }), /no liquidity/);
  await assert.rejects(() => f.service.bookieWithdraw('game:ana', { id: 'm1', percent: 0, requestId: 'req-iiiiiiii' }), /1% to 100%/);
});

test('Booth: the confirm step explains the risk and shows what it will do', async () => {
  const f = fixture();
  f.addMarket('m1');
  const dep = await f.service.bookiePreview('game:ana', 'lpDeposit', { id: 'm1', usdc: 10 });
  assert.equal(dep.spendUsdc, 10);
  assert.match(dep.fee, /expected to lose/);
  assert.doesNotMatch(dep.fee, /earn/i);
  const out = await f.service.bookiePreview('game:ana', 'lpWithdraw', { id: 'm1', percent: 25 });
  assert.equal(out.spendUsdc, 0);
  assert.equal(BOOKIE.minUsdc, 1);
});
