import test from 'node:test';
import assert from 'node:assert/strict';
import { shareLine } from '../src/ui/arenaShare';

test('a shared arena win says which way SOL was called and what it paid', () => {
  const win = { who: 'bob', usdc: 11.984, question: 'SOL up in 5 minutes?', mine: true, marketId: 'abc123', side: 'no' as const, house: true };
  assert.equal(shareLine(win), 'I called SOL ↓ and won 11.98 test USDC in Call It Arena');
  assert.equal(shareLine({ ...win, side: 'yes', usdc: 0 }), 'I called SOL ↑ right in Call It Arena');
  assert.equal(shareLine({ ...win, house: false, side: 'yes' }), 'I called YES and won 11.98 test USDC in Call It Arena');
});
