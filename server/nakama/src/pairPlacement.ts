import { PLAYER_RADIUS, resolveCircle, round4, stepToward } from '@afterlife/shared';
import type { CollisionWorld, Vec2 } from '@afterlife/shared';

const offsets = [0, 1, -1, 2, -2, 3, -3, 4].map((n) => ({
  x: Math.cos(n * Math.PI / 4),
  z: Math.sin(n * Math.PI / 4),
}));
const turns = offsets.slice(0, 5);
const EPSILON = 0.0003;

function fits(from: Vec2, to: Vec2, world: CollisionWorld): boolean {
  const clear = resolveCircle(to.x, to.z, PLAYER_RADIUS + EPSILON, world);
  if (Math.abs(clear.x - to.x) > EPSILON / 2 || Math.abs(clear.z - to.z) > EPSILON / 2) return false;

  const dx = from.x - to.x;
  const dz = from.z - to.z;
  const travel = Math.sqrt(dx * dx + dz * dz);
  if (travel > 3) return false;
  const reached = stepToward(from, to, travel, world);
  return Math.abs(reached.x - to.x) <= EPSILON && Math.abs(reached.z - to.z) <= EPSILON;
}

/** Find the nearest sampled centre where both players can reach a pose with the intended spacing. */
export function findPairPose(a: Vec2, b: Vec2, yaw: number, gap: number, world: CollisionWorld) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.sqrt(dx * dx + dz * dz);
  const axisX = length < 0.05 ? Math.sin(yaw) : dx / length;
  const axisZ = length < 0.05 ? Math.cos(yaw) : dz / length;
  const mx = (a.x + b.x) / 2;
  const mz = (a.z + b.z) / 2;
  const half = gap / 2;

  for (let shift = 0; shift <= 1.5; shift += 0.25) {
    for (const offset of (shift === 0 ? offsets.slice(0, 1) : offsets)) {
      const x = mx + offset.x * shift;
      const z = mz + offset.z * shift;
      for (const turn of turns) {
        const fx = axisX * turn.x - axisZ * turn.z;
        const fz = axisX * turn.z + axisZ * turn.x;
        const first = { x: round4(x - fx * half), z: round4(z - fz * half) };
        const second = { x: round4(x + fx * half), z: round4(z + fz * half) };
        if (fits(a, first, world) && fits(b, second, world)) {
          return { first, second, dx: second.x - first.x, dz: second.z - first.z };
        }
      }
    }
  }
  return null;
}
