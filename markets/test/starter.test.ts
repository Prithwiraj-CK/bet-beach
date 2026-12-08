import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MarketsService, STARTER } from '../src/service.js';
import { Store } from '../src/store.js';
import type { MarketsConfig } from '../src/config.js';

/** A resort wallet with `reserve` test USDC, empty player wallets, and a faucet that is capped for the day. */
function fixture(reserve: number) {
  let now = Date.UTC(2026, 11, 7, 12), asked = 0, builder = '';
  const held = new Map<string, number>();
  const chain: any = {
    balances: async (who: { toBase58(): string }) => ({ sol: 1, usdc: held.get(who.toBase58()) ?? (who.toBase58() === builder ? reserve : 0) }),
    sendUsdc: async (_from: unknown, to: { toBase58(): string }, usdc: number) => { held.set(to.toBase58(), (held.get(to.toBase58()) ?? 0) + usdc); reserve -= usdc; return 'sig'; },
  };
  const store = new Store(null);
  const service = new MarketsService({ config: () => ({ masterSecret: '1'.repeat(64) }) as MarketsConfig, store, chain, pyth: {} as any, now: () => now });
  builder = (service as any).builder('x').publicKey.toBase58();
  const real = globalThis.fetch;
  globalThis.fetch = (async () => { asked++; return new Response(JSON.stringify({ error: 'The faucet hit its daily cap' }), { status: 429 }); }) as typeof fetch;
  return { service, store, asked: () => asked, wait: (ms: number) => { now += ms; }, restore: () => { globalThis.fetch = real; } };
}

test('a new account gets test money by itself when the public faucet is capped', async () => {
  const f = fixture(2000);
  try {
    f.store.seen('game:ana', 'Ana');
    assert.equal((await f.service.wallet_('game:ana')).usdc, STARTER.usdc);
    // The refused faucet request is not counted against the player.
    assert.equal(f.store.player('game:ana')?.last_faucet ?? null, null);
    assert.equal((await f.service.wallet_('game:ana')).usdc, STARTER.usdc);
    assert.equal(f.store.usdcGranted(0, 'game:ana'), STARTER.usdc);
  } finally { f.restore(); }
});

test('two requests at once hand out one starter, and only one a day', async () => {
  const f = fixture(2000);
  try {
    await Promise.all([f.service.ensureFunded('game:ben', 5), f.service.ensureFunded('game:ben', 5)]);
    assert.equal(f.store.usdcGranted(0, 'game:ben'), STARTER.usdc);
    await assert.rejects(() => f.service.ensureFunded('game:ben', 500), /No free test money/);
  } finally { f.restore(); }
});

test('the resort wallet keeps enough back for its own rounds', async () => {
  const f = fixture(STARTER.keep + STARTER.usdc - 1);
  try {
    await assert.rejects(() => f.service.ensureFunded('game:cy', 5), /No free test money right now: The faucet/);
    assert.equal(f.store.usdcGranted(0), 0);
  } finally { f.restore(); }
});
