import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Anim, Flag, buildCollisionWorld, handholdPosition } from '@afterlife/shared';
import { alignLocalHandhold, local, remotes, resetWorldState, sampleRemotePoses } from '../src/game/state';

test('each player sees their partner on the same frame through a delayed turn', () => {
  resetWorldState();
  const world = buildCollisionWorld([]);
  local.last = [1, 0, 0, 0, Anim.Walk, Flag.HoldLeader, 0, 2, 0];
  Object.assign(local, { rx: 1.2, rz: 2, rry: .36 });
  const peer = { id: 2, buffer: [{ t: 100, x: -.68, z: 0, ry: 0, level: 0 }, { t: 150, x: -.68, z: .16, ry: 0, level: 0 }],
    anim: Anim.Walk, animStart: 0, flags: Flag.HoldFollower, partner: 1, rx: 0, rz: 0, rry: 0, rlevel: 0 };
  remotes.set(peer.id, peer);
  sampleRemotePoses(225);
  assert.equal(peer.rz, .08);
  alignLocalHandhold(world);
  const follower = handholdPosition({ x: local.rx, z: local.rz, ry: local.rry });
  assert.deepEqual([peer.rx, peer.rz, peer.rry], [follower.x, follower.z, local.rry]);
  local.last = [1, 0, 0, 0, Anim.Walk, 0, 0, -1, 0];
  sampleRemotePoses(226);
  assert.ok(Math.hypot(peer.rx - follower.x, peer.rz - follower.z) < .001, 'release does not jump back to the delayed pose');
  sampleRemotePoses(380);
  assert.deepEqual([peer.rx, peer.rz], [-.68, .16]);

  local.last = [1, 0, 0, 0, Anim.Walk, Flag.HoldFollower | Flag.Locked, 0, 2, 0];
  peer.flags = Flag.HoldLeader;
  sampleRemotePoses(225);
  alignLocalHandhold(world);
  const delayed = handholdPosition({ x: peer.rx, z: peer.rz, ry: peer.rry });
  assert.deepEqual([local.rx, local.rz, local.rry], [delayed.x, delayed.z, peer.rry]);
  resetWorldState();
});
