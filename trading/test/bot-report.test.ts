import { test } from 'node:test';
import assert from 'node:assert/strict';
import { botMarket, botReport, realBotTrades, type BotOrder } from '../src/bot-report.js';

const MIN = 60_000, DAY = 86_400_000;
const T = Date.UTC(2026, 11, 5);
const fill = (at: number, action: 'Increase' | 'Decrease', side: 'long' | 'short', extra: Record<string, unknown> = {}) =>
  ({ positionName: 'SOL-PERP', side, action, orderType: 'Market', price: '200', size: '13.2', pnl: action === 'Decrease' ? '0.5' : null, createdTime: at / 1000, ...extra });

test("the bot's fills are picked out of the wallet's trades, with their results", () => {
  const orders: BotOrder[] = [
    { at: T, action: 'open', side: 'long' },
    { at: T + DAY, action: 'close', reason: 'flip' },
    { at: T + DAY + MIN, action: 'open', side: 'short' },
  ];
  const trades = realBotTrades(orders, [
    fill(T - DAY, 'Increase', 'long'),                       // the player's own, long before
    fill(T - DAY + MIN, 'Decrease', 'long', { pnl: '9' }),
    fill(T + 5_000, 'Increase', 'long'),
    fill(T + DAY + 4_000, 'Decrease', 'long', { pnl: '1.25' }),
    fill(T + DAY + MIN + 6_000, 'Increase', 'short'),
    fill(T + 100, 'Increase', 'long', { positionName: 'BTC-PERP' }),
  ], 'SOL');
  const report = botReport(trades);
  assert.deepEqual(report.trades.map((t) => [t.action, t.side, t.reason]), [['open', 'short', null], ['close', 'long', 'flip'], ['open', 'long', null]]);
  assert.equal(report.realizedUsd, 1.25);
  assert.deepEqual([report.closed, report.wins, report.losses], [1, 1, 0]);
});

test('a position the player closed or Jupiter liquidated says so, and an order never filled shows nothing', () => {
  const trades = realBotTrades([{ at: T, action: 'open', side: 'short' }, { at: T + 2 * DAY, action: 'open', side: 'short' }, { at: T + 4 * DAY, action: 'open', side: 'long' }], [
    fill(T + 3_000, 'Increase', 'short'),
    fill(T + 3_600_000, 'Decrease', 'short', { pnl: '-0.4' }),
    fill(T + 2 * DAY + 3_000, 'Increase', 'short'),
    fill(T + 3 * DAY, 'Decrease', 'short', { orderType: 'Liquidation', pnl: '-12' }),
  ], 'SOL');
  assert.deepEqual(trades.filter((t) => t.action === 'close').map((t) => [t.reason, t.pnlUsd]), [['you', -0.4], ['liquidated', -12]]);
  assert.equal(trades.filter((t) => t.action === 'open').length, 2);
  assert.equal(botReport(trades).losses, 2);
});

test('the price panel carries the last close, the 50-day average and one point a day', () => {
  const closes = Array.from({ length: 80 }, (_, i) => 100 + i);
  const market = botMarket(closes, T + 5 * MIN)!;
  assert.equal(market.close, 179);
  assert.equal(market.average, 154.5);
  assert.equal(market.points.length, 60);
  assert.deepEqual(market.points.at(-1), { t: T - DAY, p: 179 });
  assert.equal(botMarket(closes.slice(0, 10), T), null);
});
