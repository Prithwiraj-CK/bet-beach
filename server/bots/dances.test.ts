import assert from 'node:assert/strict';
import test from 'node:test';
import { Anim, Flag, Op, SOL_RESORT, randomAppearance, validateAppearance } from '@afterlife/shared';
import { resortInit, resortLoop } from '../nakama/src/match';

function fixture() {
  const context = { env: {} } as unknown as Parameters<typeof resortLoop>[0];
  const logger = { info() {}, warn() {} } as unknown as Parameters<typeof resortLoop>[1];
  const packets: { op: number; payload: any }[] = [];
  const dispatcher = { broadcastMessage(op: number, json: string) { packets.push({ op, payload: JSON.parse(json) }); } } as unknown as Parameters<typeof resortLoop>[3];
  const nk = { binaryToString: (data: ArrayBuffer) => new TextDecoder().decode(data), localcachePut() {}, localcacheGet: () => null, localcacheDelete() {}, storageRead: () => [] } as unknown as Parameters<typeof resortLoop>[2];
  const { state } = resortInit(context, logger, nk, {});
  const sessionId = 'fixture';
  state.players[sessionId] = {
    id: 1, userId: 'dancer', sessionId, name: 'dancer', zone: 'sol-resort',
    presence: { userId: 'dancer', sessionId, username: 'dancer', node: 'test' },
    appearance: randomAppearance(), revision: 0, lastLifeTick: -100, lastChatTick: -100, blocks: [],
    ...SOL_RESORT.inside, vx: 0, vz: 0, inputs: [], allowance: 1, seq: 0, run: false, crouched: false,
    lastInputTick: -100, lastMoveTick: -100, anim: Anim.Idle, animStart: 0,
    seat: null, jumpStart: null, emote: null, pair: null, link: null, nextCheckpointTick: 100000,
  };
  state.ids[1] = sessionId;
  const player = state.players[sessionId];
  const tick = (at: number, op: number, payload: unknown = {}) => resortLoop(context, logger, nk, dispatcher, at, state,
    [{ opCode: op, sender: player.presence, data: new TextEncoder().encode(JSON.stringify(payload)).buffer }] as Parameters<typeof resortLoop>[6]);
  return { state, player, packets, tick };
}

test('Riya persists as an optional female character without changing old appearances', () => {
  const original = randomAppearance();
  assert.deepEqual(validateAppearance(original), original);
  const riya = { ...original, body: 'female', character: 'riya' };
  assert.deepEqual(validateAppearance(riya), riya);
  assert.equal(validateAppearance({ ...riya, body: 'male' }), null);
  assert.equal(validateAppearance({ ...riya, character: '../../secret' }), null);
});
test('looping dances replicate with legacy-safe flags, toggle and cancel on X or movement', () => {
  for (const [emote, anim, flag] of [['twerk', Anim.Twerk, Flag.Twerk], ['barDance', Anim.BarDance, Flag.BarDance]] as const) {
    const { player, tick, packets } = fixture();
    tick(1, Op.Emote, { emote });
    assert.equal(player.anim, anim);
    const snap = packets.find((p) => p.op === Op.Snapshot)!.payload.p[0];
    assert.equal(snap[4], Anim.Dance);
    assert.ok(snap[5] & flag);
    tick(2, Op.Emote, { emote }); assert.equal(player.emote, null);
    tick(3, Op.Emote, { emote }); tick(4, Op.Release); assert.equal(player.emote, null);
    tick(5, Op.Emote, { emote }); tick(6, Op.Input, { s: 1, x: 1, z: 0, r: 0, revision: 0 });
    assert.equal(player.emote, null); assert.equal(player.anim, Anim.Walk);
  }
});
test('retired pole dance requests are rejected', () => {
  const { player, tick } = fixture();
  tick(1, Op.Emote, { emote: 'poleDance' }); assert.equal(player.emote, null);
  assert.equal(player.anim, Anim.Idle);
});
