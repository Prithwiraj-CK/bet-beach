import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { BN } from '../src/sdk.js';
import { HOUSE, MarketsService, ROUND } from '../src/service.js';
import { Store } from '../src/store.js';
import type { MarketsConfig } from '../src/config.js';
import { JUP_ROUND_MS, parseLive, parseResult, type JupLive, type JupRounds } from '../src/jup.js';

/** 12:01 UTC: the next window starts at 12:05. */
const T0 = Date.UTC(2026, 11, 7, 12, 1);
const W1 = Date.UTC(2026, 11, 7, 12, 5);

function arena({ listed = true } = {}) {
  let now = T0, result: 'yes' | 'no' | null = null;
  const vaults = new Map<string, any>();
  const jup: JupRounds = {
    live: async (): Promise<JupLive | null> => {
      if (!listed && now >= W1) return null;
      const start = Math.floor(now / JUP_ROUND_MS) * JUP_ROUND_MS;
      return { start, marketId: 'POLY-' + start + '-0', upChance: 0.7 };
    },
    result: async (marketId) => { assert.equal(marketId, 'POLY-' + W1 + '-0'); return { result }; },
  };
  const chain: any = {
    balances: async () => ({ sol: 1, usdc: 500 }), sendSol: async () => 'sol',
    createBetVault: async (_b: unknown, input: { commitSecs: number; marketSecs: number }) => {
      const pda = Keypair.generate().publicKey.toBase58();
      vaults.set(pda, {
        yesTotal: new BN(0), noTotal: new BN(0), minTotal: new BN(2_000_000), launched: false, settled: false, voided: false,
        commitEndTs: new BN(Math.floor(now / 1000) + input.commitSecs), marketEndTs: new BN(Math.floor(now / 1000) + input.commitSecs + input.marketSecs),
      });
      return { betVaultPda: pda, signature: 'create' };
    },
    vaults: async (list: PublicKey[]) => list.map((k) => vaults.get(k.toBase58()) ?? null), markets: async (l: unknown[]) => l.map(() => null),
    betCommit: async (_k: unknown, vault: PublicKey, side: 'yes' | 'no', usdc: number) => {
      const v = vaults.get(vault.toBase58()), field = side + 'Total';
      v[field] = v[field].add(new BN(usdc * 1e6));
      return 'bet';
    },
    launch: async () => ({ marketPda: Keypair.generate().publicKey.toBase58(), signature: 'launch' }),
    swap: async () => ({ expectedOut: 1_000_000, signature: 'swap', fee: 0 }),
  };
  const store = new Store(null);
  const cfg = { masterSecret: '1'.repeat(64), voidGraceSecs: 7200, proposeMinutes: 1, disputeMinutes: 1, voteMinutes: 1 } as MarketsConfig;
  const service = new MarketsService({ config: () => cfg, store, chain, jup, pyth: {} as any, now: () => now });
  store.seen('game:ana', 'ana');
  return {
    service, store,
    to: (at: number) => { now = at; },
    decide: (r: 'yes' | 'no') => { result = r; },
    round: (start: number) => store.marketsBy(HOUSE, 20).find((m) => m.price?.jup?.start === start),
  };
}

test('a round opens for the next window, covered on both sides, only while someone is in the arena', async () => {
  const f = arena();
  await f.service.tick();
  assert.equal(f.round(W1), undefined);
  await f.service.list('game:ana', true);
  await f.service.tick();
  const m = f.round(W1)!;
  assert.equal(m.question, 'SOL up 12-07 12:05-12:10 UTC?');
  assert.equal(m.commitEnd, W1, 'staking closes as the window starts');
  assert.equal(m.marketEnd, W1 + JUP_ROUND_MS + ROUND.settleMs);
  const view = (await f.service.list('game:ana', true)).find((v) => v.id === m.id)!;
  assert.equal(view.stakes.yes, ROUND.cover);
  assert.equal(view.stakes.no, ROUND.cover);
  assert.equal(view.stakes.people, 0, 'the house is not counted as a player');
  assert.equal(view.price, null);
  assert.deepEqual(view.jupiter, { start: W1, end: W1 + JUP_ROUND_MS, upChance: null });
  await f.service.tick();
  assert.equal(f.store.marketsBy(HOUSE, 20).length, 1, 'one round takes stakes at a time');
});

test('it trades during its window, the next one takes stakes, and Jupiter settles it', async () => {
  const f = arena();
  await f.service.list('game:ana', true);
  await f.service.tick();
  const id = f.round(W1)!.id;
  await f.service.stake('game:ana', { requestId: 'arena-bet-0001', id, side: 'yes', usdc: 5 });
  f.to(W1 + 5000);
  await f.service.list('game:ana', true);
  await f.service.tick();
  await f.service.tick();
  const running = f.round(W1)!;
  assert.equal(running.phase, 'trading');
  assert.ok(running.market, 'launched on pm-AMM');
  assert.equal(running.price!.jup!.marketId, 'POLY-' + W1 + '-0');
  assert.ok(f.round(W1 + JUP_ROUND_MS), 'the next window is taking stakes');
  await f.service.trade('game:ana', { requestId: 'arena-trade-001', id, action: 'buyYes', amount: 1 });
  f.to(W1 + JUP_ROUND_MS - 5000);
  await assert.rejects(() => f.service.trade('game:ana', { requestId: 'arena-trade-002', id, action: 'buyYes', amount: 1 }), /not trading/);
  f.to(W1 + JUP_ROUND_MS + ROUND.settleMs + 1000);
  await f.service.tick();
  assert.equal(f.round(W1)!.outcome, null, 'waits for Jupiter');
  f.decide('no');
  await f.service.tick();
  assert.equal(f.round(W1)!.outcome, 'no');
});

test('a window Jupiter never listed is void, and players cannot open Jupiter rounds themselves', async () => {
  const f = arena({ listed: false });
  await f.service.list('game:ana', true);
  await f.service.tick();
  const m = f.round(W1)!;
  f.to(W1 + 5000);
  await f.service.tick();
  f.to(m.marketEnd + 1000);
  await f.service.tick();
  assert.equal(f.round(W1)!.outcome, 'void');
  await assert.rejects(() => f.service.create('game:ana', { requestId: 'sneaky-round-01', kind: 'price', jupStart: W1 + 3 * JUP_ROUND_MS, bettingMinutes: 5, tradingMinutes: 10 }), /SOL or BTC/);
});

test('reading Jupiter: the running SOL window and its decision', () => {
  const event = (slug: string) => ({ metadata: { slug }, markets: [{ title: 'Down', marketId: 'POLY-1-1' }, { title: 'Up', marketId: 'POLY-1-0', pricing: { buyYesPriceUsd: 170000 } }] });
  const body = { data: [event('btc-updown-5m-' + W1 / 1000), event('sol-updown-5m-' + (W1 + JUP_ROUND_MS) / 1000), event('sol-updown-5m-' + W1 / 1000)] };
  assert.deepEqual(parseLive(body, W1 + 1000), { start: W1, marketId: 'POLY-1-0', upChance: 0.17 });
  assert.equal(parseLive(body, W1 - 1000), null);
  assert.equal(parseLive({}, W1), null);
  assert.deepEqual([parseResult({ result: null }), parseResult({ result: 'pending' }), parseResult({ result: 'yes' }), parseResult({ result: 'no' }), parseResult({ result: 'cancelled' })], [null, null, 'yes', 'no', 'void']);
});
