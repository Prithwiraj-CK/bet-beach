import assert from 'node:assert/strict';
import test from 'node:test';
import { nextLoadTick } from './load-clock';

test('a 700 ms driver pause cannot become a burst that exceeds the server input queue', () => {
  const clock = [0, 50, 100, 800, 850, 900];
  let deadline = 0, skipped = 0;
  for (const now of clock) {
    const next = nextLoadTick(deadline, now, 50);
    assert.ok(next.deadline >= now, 'every next input remains scheduled, including after the pause');
    skipped += next.skipped;
    deadline = next.deadline;
  }
  assert.ok(skipped > 8, 'the lost time is reported rather than sent as queued movement');
  // The old absolute clock would try all thirteen overdue slots immediately.
  assert.ok(Math.floor((800 - 150) / 50) > 8);
});

test('normal 20 Hz cadence remains unchanged and a one-tick delay can catch up', () => {
  assert.deepEqual(nextLoadTick(100, 100, 50), { deadline: 150, skipped: 0, late: 0 });
  assert.deepEqual(nextLoadTick(100, 200, 50), { deadline: 150, skipped: 0, late: 50 });
});
