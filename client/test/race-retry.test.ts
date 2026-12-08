import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inRaceArea } from '@afterlife/shared';
import { afterFailedCheck, RACE_GRACE_MS } from '../src/net/raceRetry';

test('a failed check keeps the race on show and asks again soon', () => {
  assert.deepEqual(afterFailedCheck(1000, true), { keep: true, retryMs: 2000 });
  assert.deepEqual(afterFailedCheck(RACE_GRACE_MS - 1, false), { keep: true, retryMs: 2000 });
});

test('it gives up only after a long silence, or when the race never answered', () => {
  assert.deepEqual(afterFailedCheck(RACE_GRACE_MS, true), { keep: false, retryMs: 10_000 });
  assert.deepEqual(afterFailedCheck(Infinity, false), { keep: false, retryMs: 60_000 });
});

test('the betting panel shows all round the race pool, not only on the terrace', () => {
  for (const [x, z] of [[0, -43], [-17, -52], [17, -52], [0, -58]]) assert.ok(inRaceArea(x, z), `${x},${z}`);
  for (const [x, z] of [[0, -26], [0, -75], [-30, -45], [0, 49], [0, -38], [-21, -52], [21, -52]]) assert.ok(!inRaceArea(x, z), `${x},${z}`);
});
