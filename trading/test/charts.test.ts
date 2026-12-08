import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bookLevels, isToken, marketHistory, roundCoin, spotHistory } from '../src/charts.js';

const json = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body })) as unknown as typeof fetch;

test('market history: seconds become milliseconds, chances stay between 0 and 1, bad rows are dropped', async () => {
  const f = json({ history: [{ t: 100, p: 0.4 }, { t: 200, p: 1.2 }, { t: 'x', p: 0.5 }, { t: 300 }] });
  assert.deepEqual(await marketHistory('1234567890123', '1d', 1, f), [{ t: 100_000, p: 0.4 }, { t: 200_000, p: 1 }]);
});

test('market history is cached for a short while and a failure throws', async () => {
  let calls = 0;
  const f = (async () => { calls++; return { ok: true, json: async () => ({ history: [{ t: 1, p: 0.5 }] }) }; }) as unknown as typeof fetch;
  await marketHistory('5555555555555', '6h', 1000, f);
  await marketHistory('5555555555555', '6h', 2000, f);
  assert.equal(calls, 1);
  await assert.rejects(marketHistory('6666666666666', '1h', 1, json({}, false)), /not available/);
});

test('spot history reads Binance minute candles and refuses unknown coins', async () => {
  const f = json([[1000, '1', '2', '0.5', '1.5'], [2000, '1.5', '2', '1', '1.8'], ['bad']]);
  assert.deepEqual(await spotHistory('BTC', 30, 1, f), [{ t: 1000, p: 1.5 }, { t: 2000, p: 1.8 }]);
  await assert.rejects(spotHistory('DOGE', 30), /No price history/);
});

test('only plain token ids and known coins reach a URL', () => {
  assert.equal(isToken('1234567890123'), true);
  assert.equal(isToken('12/../evil'), false);
  assert.equal(isToken('123'), false);
  assert.equal(roundCoin('Bitcoin Up or Down - 5m'), 'BTC');
  assert.equal(roundCoin('Solana Up or Down'), 'SOL');
  assert.equal(roundCoin('Who wins the election?'), null);
});

test('order book levels are grouped by price, best first, and trimmed', () => {
  assert.deepEqual(bookLevels([[10, 5], [12, 3], [10, 2], [0, 0], ['x', 1]], 2), [[12, 3], [10, 7]]);
  assert.deepEqual(bookLevels(undefined), []);
});
