import test from 'node:test';
import assert from 'node:assert/strict';
import { sortClosed } from '../src/ui/desk/format';

test('closed trades sort by newest, biggest profit and biggest loss', () => {
  const rows = [{ at: 1, pnlUsd: 5 }, { at: 3, pnlUsd: -2 }, { at: 2, pnlUsd: 9 }];
  assert.deepEqual(sortClosed(rows, 'recent').map((r) => r.at), [3, 2, 1]);
  assert.deepEqual(sortClosed(rows, 'profit').map((r) => r.pnlUsd), [9, 5, -2]);
  assert.deepEqual(sortClosed(rows, 'loss').map((r) => r.pnlUsd), [-2, 5, 9]);
});
