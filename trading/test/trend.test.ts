import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampLeverage, completedCloses, dailyCloses, hitStop, sma, trendSignal } from '../src/trend.js';
import { setup } from './fakes.js';

const bare = () => setup({ tradingEnabled: false, privyAppId: '', privyAppSecret: '', privySignerId: '', privySignerPrivateKey: '', privyPolicyId: '', treasuryAddress: '' });
const rising = (n = 60) => Array.from({ length: n }, (_, i) => 100 + i);
const falling = (n = 60) => Array.from({ length: n }, (_, i) => 200 - i);

test('trend rules: signal needs history, long above the average, short otherwise', () => {
  assert.equal(sma([1, 2, 3], 5), null);
  assert.equal(sma([1, 2, 3, 4], 2), 3.5);
  assert.equal(trendSignal(rising(10)), null);
  assert.equal(trendSignal(rising()), 'long');
  assert.equal(trendSignal(falling()), 'short');
});

test('leverage is clamped to 1x..3x and the stop is a quarter of the collateral', () => {
  assert.equal(clampLeverage(undefined), 1);
  assert.equal(clampLeverage(0), 1);
  assert.equal(clampLeverage(NaN), 1);
  assert.equal(clampLeverage(50), 3);
  assert.equal(clampLeverage(2), 2);
  assert.equal(hitStop(-24, 100), false);
  assert.equal(hitStop(-25, 100), true);
  assert.equal(hitStop(-1, 0), false);
});

test('today\'s partial candle is dropped and the Binance rows are read', async () => {
  const now = Date.UTC(2026, 11, 6, 9);
  const day = 86_400_000, today = Math.floor(now / day) * day;
  assert.deepEqual(completedCloses([{ openTime: today, close: 9 }, { openTime: today - day, close: 8 }, { openTime: today - 2 * day, close: 7 }], now), [7, 8]);
  const rows = [[today - 2 * day, '0', '0', '0', '7'], [today - day, '0', '0', '0', '8'], [today, '0', '0', '0', '9']];
  const fetcher = (async (url: string) => { assert.match(String(url), /SOLUSDT/); return new Response(JSON.stringify(rows)); }) as unknown as typeof fetch;
  assert.deepEqual(await dailyCloses('SOL', now, fetcher), [7, 8]);
  await assert.rejects(dailyCloses('DOGE', now, fetcher), /No price history/);
});

test('the bot opens by the trend, flips with it, is stopped at a loss and never touches the player\'s own trades', async () => {
  const t = bare();
  t.history.SOL = rising();
  t.service.demo.trendSet('ann', { asset: 'SOL', enabled: true, leverage: 99 });
  assert.equal(t.service.demo.trendStatus('ann').assets[0].leverage, 3, 'clamped');
  t.service.demo.trendSet('ann', { asset: 'SOL', enabled: true, leverage: 1 });
  await t.service.demo.tick();
  let [p] = await t.service.demo.perpsPositions('ann');
  assert.equal(p.side, 'long');
  assert.equal(p.bot, true);
  assert.ok(p.sizeUsd > 900 && p.sizeUsd < 1000, String(p.sizeUsd));
  await t.service.demo.tick();
  assert.equal((await t.service.demo.perpsPositions('ann')).length, 1, 'once a day only');

  // Next day the trend turns: the long closes and a short opens.
  t.history.SOL = falling();
  t.advance(86_400_000);
  await t.service.demo.tick();
  const ps = await t.service.demo.perpsPositions('ann');
  assert.equal(ps.length, 1);
  assert.equal(ps[0].side, 'short');

  // A fall of 30% on a short is a gain; a rise of 30% hits the stop long before liquidation at 1x.
  t.api.perpPrice = String(72.5 * 1.3);
  t.advance(4000);
  await t.service.demo.tick();
  assert.deepEqual(await t.service.demo.perpsPositions('ann'), [], 'stopped out');
  const left = Number((await t.service.demo.account('ann')).cashMicro) / 1e6;
  assert.ok(left > 600 && left < 850, 'lost about a quarter of the stake, not all of it: ' + left);
});

test('the bot only runs for accounts that opted in, can be turned off, and reset clears it', async () => {
  const t = bare();
  t.history.SOL = rising();
  await t.service.demo.tick();
  assert.deepEqual(await t.service.demo.perpsPositions('ann'), []);
  assert.throws(() => t.service.demo.trendSet('ann', { asset: 'DOGE', enabled: true }), /Pick SOL/);
  assert.throws(() => t.service.demo.trendSet('ann', { asset: 'SOL', enabled: 'yes' }), /on or off/);
  t.service.demo.trendSet('ann', { asset: 'SOL', enabled: true });
  t.service.demo.trendSet('ann', { asset: 'SOL', enabled: false });
  await t.service.demo.tick();
  assert.deepEqual(await t.service.demo.perpsPositions('ann'), []);
  t.service.demo.trendSet('ann', { asset: 'SOL', enabled: true });
  t.service.demo.reset('ann');
  assert.equal(t.service.demo.trendStatus('ann').assets.every((a) => !a.enabled), true);
  assert.equal(t.wallets.signed.length + t.api.executed.length, 0, 'no wallet, no real order');
});

test('leaderboard falls back to last week when the newest week is refused as "future"', async () => {
  const { Jupiter } = await import('../src/jupiter.js');
  const NOW = Date.UTC(2026, 11, 7, 3); // a Monday, just after the week rolled over
  const weeks: string[] = [];
  const j = new Jupiter(() => 'k', async (url: string) => {
    const week = /week=(\d+)/.exec(url)?.[1] ?? '';
    weeks.push(week);
    if (week === '50') throw new Error('Cannot query data for future weeks');
    return { topTradersByPnl: [{ owner: '6hfJes2DEhRduFYCzMwk1pakYEHoeqAT8GkP5uDYDu54', totalPnlUsd: '38571879750', totalVolumeUsd: '1584905103980' }] };
  }, () => NOW);
  const rows = await j.topTraders('SOL');
  assert.equal(rows.length, 1);
  assert.deepEqual(weeks, ['50', '49']);
});

test('a perps position is read from the names and units Jupiter really sends', async () => {
  const { toPosition } = await import('../src/jupiter.js');
  const p = toPosition({
    positionPubkey: 'P1', marketMint: 'So11111111111111111111111111111111111111112', side: 'short', size: '215830.74', sizeUsdDelta: '215830737707',
    collateralUsd: '8831566370', collateral: '8831.57', entryPrice: '122.98', markPrice: '61.82', liquidationPrice: '127.67', leverage: '24.43',
    pnlAfterFeesUsd: '107047.93', pnlChangePctAfterFees: '1212.11',
  })!;
  assert.deepEqual(p, { positionPubkey: 'P1', asset: 'SOL', side: 'short', sizeUsd: 215830.74, collateralUsd: 8831.56637, entryPrice: 122.98, markPrice: 61.82, liquidationPrice: 127.67, leverage: 24.43, pnlUsd: 107047.93, pnlPct: 1212.11 });
});

test('the bot screen lists each buy and sell with the result, and the price it reads', async () => {
  const t = bare();
  t.history.SOL = rising();
  t.service.demo.trendSet('ann', { asset: 'SOL', enabled: true });
  await t.service.demo.tick();
  const first = await t.service.demo.trendView('ann');
  assert.deepEqual(first.report.trades.map((x) => [x.action, x.side]), [['open', 'long']]);
  assert.equal(first.open.length, 1);
  assert.equal(first.assets[0].market?.close, 159);
  t.advance(86_400_000);
  t.history.SOL = falling();
  await t.service.demo.tick();
  const next = await t.service.demo.trendView('ann');
  assert.deepEqual(next.report.trades.map((x) => [x.action, x.side, x.reason]), [['open', 'short', null], ['close', 'long', 'flip'], ['open', 'long', null]]);
  assert.equal(next.report.closed, 1);
});
