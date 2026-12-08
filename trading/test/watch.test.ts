import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPool, price, swap } from '../src/watch-math.js';
import { WATCH } from '../src/watch.js';
import { setup } from './fakes.js';

const room = () => setup({ tradingEnabled: false, privyAppId: '', privyAppSecret: '', privySignerId: '', privySignerPrivateKey: '', privyPolicyId: '', treasuryAddress: '', watchHosts: ['host'] });
const cash = (t: ReturnType<typeof room>, u: string) => t.service.watch.view(u).cashMicro / 1e6;

test('pm-AMM pool: starts at 50%, a buy raises the price, selling back returns the stake, late bets move it more', () => {
  const p = newPool(WATCH.depthMicro, 0, 300_000);
  assert.ok(Math.abs(price(p, 0) - 0.5) < 1e-6);
  const buy = swap(p, 'usdcToYes', 10e6, 0);
  assert.ok(buy.out > 10e6 && price(buy.pool, 0) > 0.5);
  const back = swap(buy.pool, 'yesToUsdc', buy.out, 0);
  assert.ok(Math.abs(back.out - 10e6) < 5, 'no fee: the round trip gives the stake back');
  const early = price(swap(p, 'usdcToYes', 10e6, 0).pool, 0), late = price(swap(p, 'usdcToYes', 10e6, 270_000).pool, 270_000);
  assert.ok(late - 0.5 > early - 0.5, 'liquidity shrinks toward the deadline');
});

test('only the host opens and settles, and one question is open at a time', () => {
  const t = room(), w = t.service.watch;
  assert.throws(() => w.open('ann', { question: 'Goal in the next 5 minutes?' }), /Only the host/);
  const v = w.open('host', { question: 'Goal in the next 5 minutes?', minutes: 5 });
  assert.equal(v.market?.state, 'open');
  assert.throws(() => w.open('host', { question: 'Another question here?' }), /Settle the open question/);
  assert.throws(() => w.resolve('ann', { id: v.market!.id, outcome: 'yes' }), /Only the host/);
  assert.throws(() => w.open('host', { question: 'short' }), /at least 8/);
  assert.throws(() => w.open('host', { question: 'Fine question here?', minutes: 90 }), /between 1 and 30/);
});

test('bets use the demo cash; YES pays 1 per share, losers get nothing, and the money adds up', () => {
  const t = room(), w = t.service.watch;
  const id = w.open('host', { question: 'Does SOL break $75 before half-time?', minutes: 5 }).market!.id;
  assert.equal(cash(t, 'ann'), 1000);
  const a = w.buy('ann', { id, side: 'yes', usdc: 20 });
  w.buy('bob', { id, side: 'no', usdc: 10 });
  assert.equal(cash(t, 'ann'), 980);
  assert.equal(a.market!.mine!.spentMicro, 20_000_000);
  assert.ok(a.market!.chance > 0.5);
  const before = cash(t, 'ann');
  t.advance(60_000);
  const done = w.resolve('host', { id, outcome: 'yes' });
  assert.equal(done.market, null);
  assert.equal(done.last!.state, 'resolved');
  const shares = a.market!.mine!.yesShares / 1e6;
  assert.ok(Math.abs(cash(t, 'ann') - (before + shares)) < 0.01, 'winning shares pay 1 each');
  assert.equal(cash(t, 'bob'), 990, 'a losing bet pays nothing');
  assert.throws(() => w.resolve('host', { id, outcome: 'no' }), /already settled/);
});

test('cashing out before the deadline gives back about the stake; VOID refunds what is still in', () => {
  const t = room(), w = t.service.watch;
  const id = w.open('host', { question: 'Goal in the next 5 minutes?' }).market!.id;
  w.buy('ann', { id, side: 'yes', usdc: 10 });
  w.sell('ann', { id, side: 'yes' });
  assert.ok(Math.abs(cash(t, 'ann') - 1000) < 0.01);
  w.buy('ann', { id, side: 'no', usdc: 15 });
  w.buy('bob', { id, side: 'yes', usdc: 5 });
  w.resolve('host', { id, outcome: 'void' });
  assert.ok(Math.abs(cash(t, 'ann') - 1000) < 0.01 && Math.abs(cash(t, 'bob') - 1000) < 0.01);
});

test('after the deadline no more bets; a question the host forgets is voided and paid back', () => {
  const t = room(), w = t.service.watch;
  const id = w.open('host', { question: 'Goal in the next 5 minutes?', minutes: 1 }).market!.id;
  w.buy('ann', { id, side: 'yes', usdc: 10 });
  t.advance(61_000);
  assert.equal(w.view('ann').market!.state, 'closed');
  assert.throws(() => w.buy('bob', { id, side: 'no', usdc: 5 }), /has closed/);
  t.advance(WATCH.autoVoidMs);
  w.tick();
  assert.equal(w.view('ann').market, null);
  assert.equal(cash(t, 'ann'), 1000);
});

test('stakes are limited and cannot exceed the cash', () => {
  const t = room(), w = t.service.watch;
  const id = w.open('host', { question: 'Goal in the next 5 minutes?' }).market!.id;
  assert.throws(() => w.buy('ann', { id, side: 'yes', usdc: 0.5 }), /smallest stake/);
  assert.throws(() => w.buy('ann', { id, side: 'yes', usdc: 51 }), /most for one bet/);
  assert.throws(() => w.buy('ann', { id, side: 'maybe', usdc: 5 }), /YES or NO/);
});
