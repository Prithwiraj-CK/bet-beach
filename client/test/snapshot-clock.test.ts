import assert from 'node:assert/strict';
import { test } from 'node:test';
import { snapshotClock } from '../src/game/snapshotClock';

/** Snapshot spacing on the drawing timeline for a given list of arrival times, one server tick apart. */
const spacing = (arrivals: number[]) => {
  const stamp = snapshotClock(), times = arrivals.map((at, tick) => stamp(tick, at));
  return times.slice(1).map((t, i) => t - times[i]);
};

test('uneven arrivals are drawn at close to the server tick spacing', () => {
  const arrivals = Array.from({ length: 200 }, (_, k) => 1000 + k * 50 + (k % 2 ? 30 : 0));
  for (const gap of spacing(arrivals).slice(20)) assert.ok(Math.abs(gap - 50) < 4, `gap ${gap}`);
});

test('a burst after a stall never runs the timeline backwards or far ahead', () => {
  const stamp = snapshotClock();
  let previous = -Infinity;
  const arrivals = [0, 50, 100, 600, 600, 600, 600, 600, 600, 600, 600, 600, 600, 650, 700];
  arrivals.forEach((at, tick) => {
    const t = stamp(tick, at);
    assert.ok(t >= previous, 'never backwards');
    assert.ok(t <= at + 50, 'never far ahead of arrival');
    previous = t;
  });
});

test('it follows a lasting delay, a long gap and a new match', () => {
  const stamp = snapshotClock();
  for (let tick = 0; tick < 20; tick++) stamp(tick, tick * 50);
  let at = 0, t = 0;
  for (let tick = 20; tick < 100; tick++) t = stamp(tick, at = tick * 50 + 120);
  assert.ok(Math.abs(t - at) < 2, 'settles onto the later arrivals');
  assert.equal(stamp(100, at + 5000), at + 5000);
  assert.equal(stamp(7, at + 5050), at + 5050);
});
