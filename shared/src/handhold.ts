import { dist2, moveLevel, stepLocomotion, stepToward } from './physics';
import type { CollisionWorld, Locomotion, Vec2 } from './physics';
import { PAIR_SPECS } from './protocol';
import type { Box } from './world';

export function handholdPosition(leader: Vec2 & { ry: number }): Vec2 {
  const distance = PAIR_SPECS.holdhands.distance;
  return { x: leader.x - Math.cos(leader.ry) * distance, z: leader.z + Math.sin(leader.ry) * distance };
}

export function handholdFollower(leader: Vec2 & { ry: number }, follower: Vec2, maxStep: number, world: CollisionWorld, obstacles?: readonly Box[]): Vec2 | undefined {
  const target = handholdPosition(leader);
  const next = stepToward(follower, target, maxStep, world, obstacles);
  if (dist2(next, target) > .002 ** 2 || Math.abs((next.level ?? 0) - (leader.level ?? 0)) > .28) return undefined;
  return { ...target, level: next.level };
}

/** Predicts the same side-by-side walk on the server and on the leader's client. */
export function stepHandhold(leader: Locomotion, dx: number, dz: number, world: CollisionWorld, obstacles?: readonly Box[], follower?: Vec2) {
  const offset = handholdPosition(leader);
  const from = follower ?? { ...offset, level: moveLevel(world, offset.x, offset.z, leader.level) ?? leader.level };
  const next = stepLocomotion(leader, dx, dz, false, world, obstacles);
  const turn = next.ry - leader.ry;
  const shortest = Math.atan2(Math.sin(turn), Math.cos(turn));
  const heading = leader.ry + Math.max(-.27, Math.min(.27, shortest));
  next.ry = Math.atan2(Math.sin(heading), Math.cos(heading));
  const partner = handholdFollower(next, from, .52, world, obstacles);
  if (partner) return { leader: next, follower: partner };

  // If the turn is blocked, keep the formation square to its previous heading.
  next.ry = leader.ry;
  const straight = handholdFollower(next, from, .52, world, obstacles);
  if (straight) return { leader: next, follower: straight };
  return { leader: { ...leader, vx: 0, vz: 0 }, follower: from };
}
