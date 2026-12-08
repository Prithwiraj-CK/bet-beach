import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreboard, type ScoreMarket } from '../src/scores.js';

const market = (id: string, outcome: ScoreMarket['outcome'], closedAt: number, stakes: ScoreMarket['stakes'], payouts: ScoreMarket['payouts'] = [], trades: ScoreMarket['trades'] = []): ScoreMarket =>
  ({ id, outcome, closedAt, stakes, payouts, trades });

test('a right call scores 1, a right call against the crowd scores 2', () => {
  const board = scoreboard([
    market('a', 'yes', 1, [{ who: 'ana', side: 'yes', usdc: 10 }, { who: 'bo', side: 'no', usdc: 2 }]),
    market('b', 'no', 2, [{ who: 'ana', side: 'yes', usdc: 10 }, { who: 'bo', side: 'no', usdc: 2 }]),
  ]);
  const ana = board.find((s) => s.key === 'ana')!, bo = board.find((s) => s.key === 'bo')!;
  assert.equal(ana.points, 1);
  assert.equal(bo.points, 2);
  assert.equal(bo.contrarianWins, 1);
  assert.equal(board[0].key, 'bo');
  assert.equal(ana.hitRate, 50);
});

test('net counts stakes, trades and payouts; VOID questions count for nothing', () => {
  const board = scoreboard([
    market('a', 'yes', 1, [{ who: 'ana', side: 'yes', usdc: 5 }, { who: 'bo', side: 'no', usdc: 5 }], [{ who: 'ana', usdc: 9.4 }, { who: 'bo', usdc: 0 }],
      [{ who: 'bo', direction: 'usdcToYes', usdc: 2, received: 3.1 }]),
    market('v', 'void', 2, [{ who: 'ana', side: 'no', usdc: 50 }], [{ who: 'ana', usdc: 50 }]),
  ]);
  assert.equal(board.find((s) => s.key === 'ana')!.net, 4.4);
  assert.equal(board.find((s) => s.key === 'bo')!.net, -7);
  assert.equal(board.find((s) => s.key === 'ana')!.calls, 1);
});

test('the streak is the run of right calls up to the latest one', () => {
  const s = (side: 'yes' | 'no') => [{ who: 'ana', side, usdc: 1 }, { who: 'bo', side: side === 'yes' ? 'no' as const : 'yes' as const, usdc: 1 }];
  const board = scoreboard([market('1', 'yes', 1, s('no')), market('2', 'yes', 2, s('yes')), market('3', 'no', 3, s('no'))]);
  assert.equal(board.find((x) => x.key === 'ana')!.streak, 2);
  assert.equal(board.find((x) => x.key === 'bo')!.streak, 0);
});

test('the house is left off the board', () => {
  const board = scoreboard([market('a', 'yes', 1, [{ who: 'house', side: 'yes', usdc: 1 }, { who: 'ana', side: 'no', usdc: 1 }])], (k) => k === 'house');
  assert.deepEqual(board.map((s) => s.key), ['ana']);
});

test('a practice round scores the call but moves no money; the arena fee comes off net', () => {
  const board = scoreboard([
    { ...market('p', 'yes', 1, [{ who: 'ana', side: 'yes', usdc: 5 }]), practice: true },
    market('a', 'yes', 2, [{ who: 'ana', side: 'yes', usdc: 5 }, { who: 'bo', side: 'no', usdc: 5 }], [{ who: 'ana', usdc: 10 }, { who: 'ana', usdc: -0.25 }, { who: 'bo', usdc: 0 }]),
  ]);
  const ana = board.find((s) => s.key === 'ana')!;
  assert.equal(ana.points, 2);
  assert.equal(ana.calls, 2);
  assert.equal(ana.net, 4.75);
});
