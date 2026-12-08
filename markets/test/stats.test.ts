import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.js';

test('the public numbers count arena rounds and on-chain transactions, and leave the house wallets out', () => {
  const store = new Store(null);
  const market = (id: string, creator: string, launched: boolean, outcome: string | null) => store.db.prepare(
    `INSERT INTO markets (id, vault, market, kind, question, creator, created_at, commit_end, market_end, phase, outcome)
     VALUES (?, 'v', ?, 'price', 'SOL up?', ?, 0, 0, 0, ?, ?)`).run(id, launched ? 'm' : null, creator, outcome ? 'closed' : 'trading', outcome);
  market('a1', 'house:arena', true, 'yes');
  market('a2', 'house:arena', true, 'void');
  market('a3', 'house:arena', false, null);
  market('f1', 'game:bob', true, 'no');
  store.addStake('a1', { who: 'game:bob', side: 'yes', usdc: 5, sig: 's1', at: 1 });
  store.addStake('a1', { who: 'house:arena', side: 'no', usdc: 5, sig: 's2', at: 2 });
  store.addTrade('a1', 'game:alice', 'usdcToYes', 2, 3, 't1', 3);
  store.markClaimed('a1', 'game:bob', 'payout', 'c1', 4);
  const t = store.totals();
  assert.deepEqual(t.arena, { rounds: 3, launched: 2, settled: 1 });
  assert.equal(t.onchainTx, 4);
  assert.equal(t.stakes.count, 1, 'the house cover is not a player stake');
  assert.equal(t.traders, 2);
});
