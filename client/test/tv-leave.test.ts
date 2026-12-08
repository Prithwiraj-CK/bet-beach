import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNobody, type PerpsTVState } from '../src/net/trading';

test('leaving a hall takes names off its screens and keeps the prices', () => {
  const state = { hall: 'perps', markets: [{ asset: 'SOL' }], presenter: { name: 'billi', line: 'is at the desk', at: 1 }, alsoAtDesk: ['ana'], stations: { tv2: { name: 'billi' } }, events: [], trading: true, jlp: null, topTraders: [] } as unknown as PerpsTVState;
  const empty = withNobody(state) as PerpsTVState;
  assert.deepEqual([empty.presenter, empty.alsoAtDesk, empty.stations], [null, [], {}]);
  assert.equal(empty.markets, state.markets);
});
