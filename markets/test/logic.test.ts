import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, checkDurations, checkOneCall, checkSide, checkStake, checkVote, cleanQuestion, dispute, propose, RuleError, tally, timePhase, type MarketRecord, type Windows } from '../src/logic.js';
import { decodePriceUpdate, SETTLE_WINDOW_SECS, settleFrom } from '../src/pyth.js';

const W: Windows = { proposeMs: 20 * 60_000, disputeMs: 10 * 60_000, voteMs: 20 * 60_000 };
const T0 = 1_000_000_000_000;
const market = (over: Partial<MarketRecord> = {}): MarketRecord => ({
  id: 'm1', vault: 'V', market: 'M', kind: 'friends', question: 'Will it rain today?', creator: 'game:alice', createdAt: T0,
  commitEnd: T0 + 60_000, marketEnd: T0 + 600_000, phase: 'betting', proposed: null, disputeUntil: null, disputedBy: null,
  disputeReason: null, voteUntil: null, outcome: null, price: null, ...over,
});

test('questions must be clear YES/NO and fit on chain', () => {
  assert.equal(cleanQuestion('  Will   it rain? '), 'Will it rain?');
  assert.throws(() => cleanQuestion('Rain'), RuleError);
  assert.throws(() => cleanQuestion('Will it rain today'), /question mark/);
  assert.throws(() => cleanQuestion('Will ' + 'x'.repeat(70) + '?'), /64/);
});

test('stakes, sides and durations are bounded', () => {
  assert.equal(checkStake(5), 5);
  assert.throws(() => checkStake(0.5), /smallest/);
  assert.throws(() => checkStake(101), /largest/);
  assert.doesNotThrow(() => checkSide([{ side: 'yes' }], 'yes'));
  assert.throws(() => checkSide([{ side: 'yes' }], 'no'), /already backed YES/);
  assert.doesNotThrow(() => checkOneCall([]));
  assert.throws(() => checkOneCall([{ side: 'yes', usdc: 5 }]), /already called YES with 5/);
  assert.doesNotThrow(() => checkDurations(60_000, 360_000));
  assert.throws(() => checkDurations(30_000, 360_000), /Staking/);
  assert.throws(() => checkDurations(60_000, 300_000), /6 minutes/);
});

test('time moves a launched market from staking to trading to awaiting a result', () => {
  const m = market();
  assert.equal(timePhase(m, T0), 'betting');
  assert.equal(timePhase(m, T0 + 120_000), 'trading');
  assert.equal(timePhase(m, T0 + 700_000), 'awaiting');
  assert.equal(timePhase(market({ market: null }), T0 + 700_000), 'betting', 'not launched yet');
});

test('only the creator reports, and only after trading ends', () => {
  const m = market();
  assert.throws(() => propose(m, 'game:alice', 'yes', T0 + 120_000, W), /Wait until trading ends/);
  assert.throws(() => propose(m, 'game:bob', 'yes', T0 + 700_000, W), /Only the person/);
  propose(m, 'game:alice', 'yes', T0 + 700_000, W);
  assert.equal(m.phase, 'proposed');
  assert.equal(m.disputeUntil, T0 + 700_000 + W.disputeMs);
});

test('an undisputed report stands once the dispute window closes', () => {
  const m = market();
  propose(m, 'game:alice', 'no', T0 + 700_000, W);
  assert.equal(advance(m, [], T0 + 700_000 + W.disputeMs - 1, W), false);
  assert.equal(advance(m, [], T0 + 700_000 + W.disputeMs, W), true);
  assert.equal(m.phase, 'decided');
  assert.equal(m.outcome, 'no');
});

test('a staker can dispute; then the stakers vote and the majority wins', () => {
  const m = market();
  propose(m, 'game:alice', 'yes', T0 + 700_000, W);
  assert.throws(() => dispute(m, false, 'game:eve', 'wrong', T0 + 701_000, W), /Only people who staked/);
  assert.throws(() => dispute(m, true, 'game:bob', '', T0 + 701_000, W), /why/);
  dispute(m, true, 'game:bob', 'It did not rain', T0 + 701_000, W);
  assert.equal(m.phase, 'voting');
  assert.doesNotThrow(() => checkVote(m, true, T0 + 702_000));
  assert.throws(() => checkVote(m, false, T0 + 702_000), /staked/);
  const votes = [{ who: 'game:bob', choice: 'no' as const }, { who: 'game:carl', choice: 'no' as const }, { who: 'game:alice', choice: 'yes' as const }];
  advance(m, votes, T0 + 701_000 + W.voteMs, W);
  assert.equal(m.outcome, 'no');
});

test('ties and empty votes are VOID; the latest vote per person counts', () => {
  assert.equal(tally([]), 'void');
  assert.equal(tally([{ who: 'a', choice: 'yes' }, { who: 'b', choice: 'no' }]), 'void');
  assert.equal(tally([{ who: 'a', choice: 'yes' }, { who: 'a', choice: 'no' }, { who: 'b', choice: 'no' }]), 'no');
});

test('a creator who never reports hands the decision to a vote', () => {
  const m = market();
  advance(m, [], T0 + 600_000 + W.proposeMs, W);
  assert.equal(m.phase, 'voting');
  assert.throws(() => propose(m, 'game:alice', 'yes', T0 + 600_000 + W.proposeMs + 1, W), /not waiting/);
});

test('price questions settle from the price, with no report', () => {
  const m = market({ kind: 'price', price: { feedId: 'f', symbol: 'SOL', threshold: 80 } });
  assert.throws(() => propose(m, 'game:alice', 'yes', T0 + 700_000, W), /Pyth/);
  advance(m, [], T0 + 700_000, W, null);
  assert.equal(m.phase, 'awaiting', 'waits for a price');
  advance(m, [], T0 + 700_000, W, 81.2);
  assert.equal(m.outcome, 'yes');
  const n = market({ kind: 'price', price: { feedId: 'f', symbol: 'SOL', threshold: 80 } });
  advance(n, [], T0 + 700_000, W, 80);
  assert.equal(n.outcome, 'no', 'exactly the threshold is not above it');
});

test('Pyth price accounts decode, and the wrong feed is refused', () => {
  const data = Buffer.alloc(134);
  let o = 8 + 32;
  data[o] = 1; o += 1; // Full verification
  const feed = 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';
  Buffer.from(feed, 'hex').copy(data, o); o += 32;
  data.writeBigInt64LE(7_230_942_476n, o); o += 8;
  data.writeBigUInt64LE(5_000_000n, o); o += 8;
  data.writeInt32LE(-8, o); o += 4;
  data.writeBigInt64LE(1_796_200_000n, o);
  const p = decodePriceUpdate(data, feed);
  assert.ok(Math.abs(p.price - 72.30942476) < 1e-9);
  assert.equal(p.publishTime, 1_796_200_000);
  assert.throws(() => decodePriceUpdate(data, 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43'), /expected Pyth/);
});

test('only a Pyth update soon after the end settles a price question; a missed one voids it', () => {
  const end = 1_000;
  const at = (publishTime: number) => settleFrom({ price: 81, confidence: 0.1, publishTime }, end);
  assert.equal(at(end - 1), null);
  assert.deepEqual(at(end), { price: 81, confidence: 0.1, publishTime: end });
  assert.notEqual(at(end + SETTLE_WINDOW_SECS), 'missed');
  assert.equal(at(end + SETTLE_WINDOW_SECS + 1), 'missed');
  const m = market({ kind: 'price', price: { feedId: 'f', symbol: 'SOL', threshold: 80 }, phase: 'trading' });
  advance(m, [], T0 + 600_000, W, 'missed');
  assert.equal(m.phase, 'decided');
  assert.equal(m.outcome, 'void');
});
