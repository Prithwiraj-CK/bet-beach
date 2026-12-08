import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MarketsService } from '../src/service.js';
import { Store } from '../src/store.js';
import type { MarketsConfig } from '../src/config.js';

/** A service whose wallets hold plenty of test USDC but no SOL, counting what the resort wallet sends. */
function fixture() {
  let now = Date.UTC(2026, 11, 6, 12);
  const sent: number[] = [];
  const chain: any = { balances: async () => ({ sol: 0, usdc: 500 }), sendSol: async (_f: unknown, _t: unknown, sol: number) => (sent.push(sol), 'sig') };
  const service = new MarketsService({
    config: () => ({ masterSecret: '1'.repeat(64) }) as MarketsConfig, store: new Store(null), chain, pyth: {} as any, now: () => now,
  });
  return { service, sent, wait: (ms: number) => { now += ms; } };
}

test('free test SOL is limited per player and per day', async () => {
  const f = fixture();
  for (let i = 0; i < 5; i++) await f.service.ensureFunded('game:ana');
  assert.equal(f.sent.length, 5);
  // The sixth top-up in a day would pass 0.1 SOL for one player; with no SOL left she is told to wait.
  await assert.rejects(() => f.service.ensureFunded('game:ana'), /run out for today/);
  assert.equal(f.sent.length, 5);
  // Another player is not affected, and tomorrow the limit has reset.
  await f.service.ensureFunded('game:ben');
  assert.equal(f.sent.length, 6);
  f.wait(25 * 3600_000);
  await f.service.ensureFunded('game:ana');
  assert.equal(f.sent.length, 7);
});
