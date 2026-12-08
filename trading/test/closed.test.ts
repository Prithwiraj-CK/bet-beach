import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedBets, closedPerps } from '../src/closed.js';
import { rid, setup } from './fakes.js';

async function bet(t: ReturnType<typeof setup>, user: string, usdc: string) {
  const q = await t.service.demo.quote(user, { kind: 'predictBuy', requestId: rid(), marketId: 'POLY-1', side: 'yes', usdc });
  await t.service.demo.confirm(user, { quoteId: q.quoteId });
}

test('Closed lists finished bets with what each made, and the hall leaderboard ranks the players', async () => {
  const t = setup();
  t.service.seen('ann', 'Ann');
  t.service.seen('bob', 'Bob');
  await bet(t, 'ann', '10');
  await bet(t, 'bob', '40');
  assert.deepEqual(await t.service.demo.closed('ann', 'predict'), [], 'a running bet is not closed');
  assert.deepEqual((await t.service.predictScreens()).leaders, []);

  Object.assign(t.api.market, { status: 'closed', result: 'yes' });
  t.advance(120_000);
  const [won] = await t.service.demo.closed('ann', 'predict');
  assert.equal(won.outcome, 'won');
  assert.ok(Math.abs(won.pnlUsd - (10 / 0.72 - won.paidUsd!)) < 1e-4);
  await t.service.demo.tick();
  const { leaders } = await t.service.predictScreens();
  assert.deepEqual(leaders.map((l) => [l.name, l.wins, l.bets]), [['Bob', 1, 1], ['Ann', 1, 1]]);
  assert.deepEqual(await t.service.demo.closed('ann', 'perps'), []);

  t.service.setTvShare('bob', false);
  assert.deepEqual((await t.service.predictScreens()).leaders.map((l) => l.name), ['Ann'], 'sharing off keeps a player off the board');
});

test('real history: only trades that ended are listed, newest first', () => {
  const bets = closedBets([
    { id: 1, eventType: 'order_filled', isBuy: true, realizedPnl: null, timestamp: 10 },
    { id: 2, eventType: 'position_lost', realizedPnl: '-5000000', payoutAmountUsd: '0', timestamp: 20, eventMetadata: { title: 'BTC up?' }, isYes: true },
    { id: 3, eventType: 'payout_claimed', realizedPnl: '2000000', payoutAmountUsd: '7000000', timestamp: 30, eventMetadata: { title: 'ETH up?' }, isYes: false },
  ] as never);
  assert.deepEqual(bets.map((b) => [b.outcome, b.pnlUsd, b.paidUsd, b.backUsd]), [['won', 2, 5, 7], ['lost', -5, 5, 0]]);
  const perps = closedPerps([
    { positionName: 'BTC-PERP', side: 'short', action: 'Increase', orderType: 'Market', price: '60000', size: '100', pnl: null, createdTime: 10, txHash: 'a' },
    { positionName: 'BTC-PERP', side: 'short', action: 'Decrease', orderType: 'Liquidation', price: '66000', size: '100', pnl: '-10', createdTime: 20, txHash: 'b' },
  ] as never);
  assert.deepEqual(perps.map((p) => [p.title, p.outcome, p.pnlUsd]), [['BTC short', 'liquidated', -10]]);
});
