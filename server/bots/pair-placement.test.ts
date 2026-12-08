import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCollisionWorld, PAIR_SPECS, PLAYER_RADIUS, RESORT_CHAIRS, resolveCircle, zoneGeometry } from '@afterlife/shared';
import { findPairPose } from '../nakama/src/pairPlacement';

const gap = PAIR_SPECS.hug.distance;

test('an open hug keeps its midpoint and facing', () => {
  const pose = findPairPose({ x: 0, z: 0 }, { x: 2, z: 0 }, 0, gap, buildCollisionWorld([]));
  assert.deepEqual(pose?.first, { x: 0.78, z: 0 });
  assert.deepEqual(pose?.second, { x: 1.22, z: 0 });
});

test('a resort chair does not compress the hug or overlap either standing footprint', () => {
  const world = zoneGeometry('sol-resort').collision, chair = RESORT_CHAIRS[0];
  const pose = findPairPose({ x: chair.x + 1, z: chair.z }, { x: chair.x, z: chair.z - 1.6 }, 0, gap, world);
  assert.ok(pose);
  assert.ok(Math.abs(Math.hypot(pose.dx, pose.dz) - gap) < 0.001);
  for (const p of [pose.first, pose.second]) {
    assert.deepEqual(resolveCircle(p.x, p.z, PLAYER_RADIUS, world), p);
  }
});

test('players cannot snap through a solid wall to pair up', () => {
  const world = buildCollisionWorld([{ minX: -0.25, maxX: 0.25, minZ: -10, maxZ: 10 }]);
  assert.equal(findPairPose({ x: -1, z: 0 }, { x: 1, z: 0 }, 0, gap, world), null);
});
