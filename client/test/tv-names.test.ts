import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenByTV } from '../src/game/deskCamera';

// A screen on a west wall at x = 0, facing east into the room, drawn between (100,100) and (500,400) in the window.
const screen = { x: 0, z: 0, ry: Math.PI / 2 };
const quad = { valid: true, pts: [[100, 100], [500, 100], [500, 400], [100, 400]] as [number, number][] };
const over = { left: 200, right: 260, top: 200, bottom: 220 };

test('a name behind the TV is not drawn over the terminal', () => {
  assert.equal(hiddenByTV(screen, { x: -4, z: 1 }, over, quad), true);
  assert.equal(hiddenByTV(screen, { x: -4, z: 1 }, { left: 480, right: 540, top: 390, bottom: 410 }, quad), true, 'even partly over it');
});

test('names in front of the TV, or beside it, stay', () => {
  assert.equal(hiddenByTV(screen, { x: 3, z: 1 }, over, quad), false);
  assert.equal(hiddenByTV(screen, { x: -4, z: 1 }, { left: 600, right: 660, top: 200, bottom: 220 }, quad), false);
});
