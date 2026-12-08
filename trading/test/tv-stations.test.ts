import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TradingTV, TV_PRESENTER_MS } from '../src/tv';

const p = (name: string, at: number) => ({ name, line: 'is browsing the markets', at });

test('one player per screen: a second player at the same moment is refused and never shown', () => {
  const tv = new TradingTV();
  assert.equal(tv.present('a', p('Ana', 1000), 'tv1'), true);
  assert.equal(tv.present('b', p('Ben', 1001), 'tv1'), false, 'the first player keeps the screen');
  const s = tv.snapshot(1002);
  assert.equal(s.presenter?.name, 'Ana');
  assert.deepEqual(s.alsoAtDesk, [], 'the refused player is not listed anywhere');
  assert.deepEqual(s.stations.tv1, { name: 'Ana', line: 'is browsing the markets', detail: undefined });
});

test('different screens serve different players, and a player holds one screen at a time', () => {
  const tv = new TradingTV();
  assert.equal(tv.present('a', p('Ana', 1000), 'tv1'), true);
  assert.equal(tv.present('b', p('Ben', 1000), 'tv2'), true);
  assert.equal(tv.present('a', p('Ana', 1100), 'tv3'), true, 'moving frees the first screen');
  const s = tv.snapshot(1200);
  assert.equal(s.stations.tv1, undefined);
  assert.ok(s.stations.tv3 && s.stations.tv2);
  assert.equal(tv.present('b', p('Ben', 1300), 'tv1'), true, 'the freed screen can be taken');
});

test('a screen is freed when its player leaves, stops reporting, or turns sharing off', () => {
  const tv = new TradingTV();
  tv.present('a', p('Ana', 1000), 'tv1');
  tv.leave('a');
  assert.equal(tv.present('b', p('Ben', 1001), 'tv1'), true, 'leaving frees it at once');
  // A player who walked away or lost the connection stops sending updates: the screen frees itself.
  assert.equal(tv.present('c', p('Cy', 1002 + 1), 'tv1'), false);
  assert.equal(tv.present('c', p('Cy', 1001 + TV_PRESENTER_MS + 5), 'tv1'), true, 'a silent holder times out');
  // Sharing off: kept private, but the screen stays theirs.
  tv.present('d', p('Dee', 5000), 'tv2');
  tv.hide('d');
  assert.deepEqual(tv.snapshot(5001).stations.tv2, { private: true });
  assert.equal(tv.present('e', p('Eve', 5002), 'tv2'), false);
});
