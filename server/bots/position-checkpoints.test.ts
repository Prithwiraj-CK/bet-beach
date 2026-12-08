import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Anim, randomAppearance, TICK_RATE } from '@afterlife/shared';
import { resortInit, resortLoop } from '../nakama/src/match';

function checkpointFixture() {
  const context = {} as Parameters<typeof resortLoop>[0];
  const logger = { info() {}, warn() {} } as unknown as Parameters<typeof resortLoop>[1];
  const dispatcher = { broadcastMessage() {} } as unknown as Parameters<typeof resortLoop>[3];
  const batches: { userId: string; value: { x: number } }[][] = [];
  const nk = {
    storageWrite(rows: typeof batches[number]) { batches.push(rows); },
    localcachePut() {},
  } as unknown as Parameters<typeof resortLoop>[2];
  const { state } = resortInit(context, logger, nk, {});

  for (const id of [1, 2]) {
    const sessionId = String(id);
    state.players[sessionId] = {
      id, userId: sessionId, sessionId, name: sessionId, zone: 'sol-resort',
      presence: { userId: sessionId, sessionId, username: sessionId, node: 'test' },
      appearance: randomAppearance(), revision: 0, lastLifeTick: -100, lastChatTick: -100, blocks: [],
      x: 28, z: 45, ry: 0, vx: 0, vz: 0, inputs: [], allowance: 1, seq: 0, run: false, crouched: false,
      lastInputTick: -100, lastMoveTick: -100, anim: Anim.Idle, animStart: 0,
      seat: null, jumpStart: null, emote: null, pair: null, link: null, nextCheckpointTick: 1,
    };
    state.ids[id] = sessionId;
  }

  const tick = (value: number) => resortLoop(context, logger, nk, dispatcher, value, state, []);
  return { state, batches, tick };
}

test('scheduled saves write at most one player per tick and skip unchanged positions', () => {
  const { state, batches, tick } = checkpointFixture();
  tick(1);
  assert.deepEqual(batches.map((batch) => batch.map((row) => row.userId)), [['1']]);
  tick(2);
  assert.deepEqual(batches.map((batch) => batch.map((row) => row.userId)), [['1'], ['2']]);

  state.players['2'].x = 29;
  tick(1 + 60 * TICK_RATE);
  assert.equal(batches.length, 2);
  tick(2 + 60 * TICK_RATE);
  assert.deepEqual(batches.map((batch) => batch.map((row) => [row.userId, row.value.x])), [
    [['1', 28]], [['2', 28]], [['2', 29]],
  ]);
});

