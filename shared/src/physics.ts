import type { Box } from './world';
import { CROUCH_SPEED, PLAYER_RADIUS, RUN_SPEED, TICK_DT, WALK_SPEED } from './constants';

export interface Vec2 {
  x: number;
  z: number;
  level?: number;
}

/** Largest distance moved per collision sub-step; must stay below the thinnest wall. */
const SUBSTEP = 0.1;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Static colliders indexed by a uniform grid, so a query only looks at boxes near the circle.
 * Candidates are always visited in ascending collider index, keeping results identical on every
 * machine (client prediction must match the server exactly).
 */
export interface CollisionWorld {
  boxes: readonly Box[];
  cell: number;
  cells: { [key: number]: number[] };
  surface?: (x: number, z: number, prior: number) => number | undefined;
}

/** Undefined means that the move would leave the current floor or deck. */
export function moveLevel(world: CollisionWorld, x: number, z: number, prior: number | undefined) {
  if (prior === undefined || !world.surface) return prior;
  return world.surface(x, z, prior);
}

function cellKey(cx: number, cz: number): number {
  return (cx + 4096) * 8192 + (cz + 4096);
}

export function buildCollisionWorld(boxes: readonly Box[], cell = 8): CollisionWorld {
  const cells: { [key: number]: number[] } = {};
  for (let i = 0; i < boxes.length; i++) {
    const bx = boxes[i];
    const x0 = Math.floor(bx.minX / cell);
    const x1 = Math.floor(bx.maxX / cell);
    const z0 = Math.floor(bx.minZ / cell);
    const z1 = Math.floor(bx.maxZ / cell);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = cellKey(cx, cz);
        (cells[k] || (cells[k] = [])).push(i);
      }
    }
  }
  return { boxes, cell, cells };
}

/** First wall along a camera ray, in units of its direction vector. */
export function cameraWallDistance(
  world: CollisionWorld, x: number, z: number, dx: number, dz: number, distance: number,
): number {
  const padding = .16;
  const xEnd = x + dx * distance, zEnd = z + dz * distance;
  const minX = Math.floor((Math.min(x, xEnd) - padding) / world.cell);
  const maxX = Math.floor((Math.max(x, xEnd) + padding) / world.cell);
  const minZ = Math.floor((Math.min(z, zEnd) - padding) / world.cell);
  const maxZ = Math.floor((Math.max(z, zEnd) + padding) / world.cell);
  let closest = distance;
  for (let cx = minX; cx <= maxX; cx++) {
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (const id of world.cells[cellKey(cx, cz)] ?? EMPTY) {
        const box = world.boxes[id];
        let enter = 0, exit = closest;
        if (Math.abs(dx) > 1e-6) {
          const a = (box.minX - padding - x) / dx, b = (box.maxX + padding - x) / dx;
          enter = Math.max(enter, Math.min(a, b));
          exit = Math.min(exit, Math.max(a, b));
        } else if (x < box.minX - padding || x > box.maxX + padding) continue;
        if (Math.abs(dz) > 1e-6) {
          const a = (box.minZ - padding - z) / dz, b = (box.maxZ + padding - z) / dz;
          enter = Math.max(enter, Math.min(a, b));
          exit = Math.min(exit, Math.max(a, b));
        } else if (z < box.minZ - padding || z > box.maxZ + padding) continue;
        if (enter <= exit) closest = enter;
      }
    }
  }
  return closest < distance ? Math.max(.20, closest - .08) : distance;
}

const EMPTY: number[] = [];

/** Indices of boxes that might touch a circle at (x, z) after pushes of up to `margin`. */
function candidates(w: CollisionWorld, x: number, z: number, margin: number): number[] {
  const x0 = Math.floor((x - margin) / w.cell);
  const x1 = Math.floor((x + margin) / w.cell);
  const z0 = Math.floor((z - margin) / w.cell);
  const z1 = Math.floor((z + margin) / w.cell);
  if (x0 === x1 && z0 === z1) return w.cells[cellKey(x0, z0)] || EMPTY;
  const out: number[] = [];
  for (let cx = x0; cx <= x1; cx++) {
    for (let cz = z0; cz <= z1; cz++) {
      const list = w.cells[cellKey(cx, cz)];
      if (list) for (let i = 0; i < list.length; i++) out.push(list[i]);
    }
  }
  out.sort((a, b) => a - b);
  let n = 0;
  for (let i = 0; i < out.length; i++) if (i === 0 || out[i] !== out[i - 1]) out[n++] = out[i];
  out.length = n;
  return out;
}

/** Pushes a circle out of nearby static colliders, then any moving colliders. */
export function resolveCircle(x: number, z: number, r: number, world: CollisionWorld, moving: readonly Box[] = []): Vec2 {
  const ids = candidates(world, x, z, r + 0.5);
  const boxes = world.boxes;
  for (let n = 0; n < ids.length + moving.length; n++) {
    const bx = n < ids.length ? boxes[ids[n]] : moving[n - ids.length];
    if (x + r <= bx.minX || x - r >= bx.maxX || z + r <= bx.minZ || z - r >= bx.maxZ) continue;
    const oriented = bx.oriented;
    if (oriented) {
      const { x: ox, z: oz, sin, cos, halfWidth, halfLength } = oriented;
      const dx = x - ox, dz = z - oz;
      const pushed = pushCircle(dx * cos - dz * sin, dx * sin + dz * cos, r, -halfWidth, -halfLength, halfWidth, halfLength);
      if (pushed) {
        x = ox + pushed.x * cos + pushed.z * sin;
        z = oz - pushed.x * sin + pushed.z * cos;
      }
    } else {
      const pushed = pushCircle(x, z, r, bx.minX, bx.minZ, bx.maxX, bx.maxZ);
      if (pushed) ({ x, z } = pushed);
    }
  }
  return { x, z };
}

function pushCircle(x: number, z: number, r: number, minX: number, minZ: number, maxX: number, maxZ: number): Vec2 | undefined {
  const cx = clamp(x, minX, maxX), cz = clamp(z, minZ, maxZ);
  const dx = x - cx, dz = z - cz;
  const d2 = dx * dx + dz * dz;
  if (d2 > 1e-12) {
    if (d2 >= r * r) return;
    const scale = r / Math.sqrt(d2);
    return { x: cx + dx * scale, z: cz + dz * scale };
  }
  const left = x - minX, right = maxX - x, top = z - minZ, bottom = maxZ - z;
  const nearest = Math.min(left, right, top, bottom);
  if (nearest === left) return { x: minX - r, z };
  if (nearest === right) return { x: maxX + r, z };
  if (nearest === top) return { x, z: minZ - r };
  return { x, z: maxZ + r };
}

/**
 * Advances a player by one tick. Identical on server and client so prediction matches authority.
 * `dx, dz` is the desired direction; its length is clamped to 1.
 */
export function stepMovement(pos: Vec2, dx: number, dz: number, run: boolean, world: CollisionWorld, dt = TICK_DT): Vec2 {
  if (!isFinite(dx) || !isFinite(dz)) return { x: pos.x, z: pos.z, ...(pos.level !== undefined && { level: pos.level }) };
  const len = Math.sqrt(dx * dx + dz * dz);
  if (len < 1e-6) return { x: pos.x, z: pos.z, ...(pos.level !== undefined && { level: pos.level }) };
  if (len > 1) {
    dx /= len;
    dz /= len;
  }
  const speed = run ? RUN_SPEED : WALK_SPEED;
  return sweepPlayer(pos, dx * speed * dt, dz * speed * dt, world);
}

export function circleOverlapsBox(x: number, z: number, r: number, box: Box): boolean {
  let dx:number,dz:number;
  if(box.oriented){const b=box.oriented,ox=x-b.x,oz=z-b.z,lx=ox*b.cos-oz*b.sin,lz=ox*b.sin+oz*b.cos;dx=lx-clamp(lx,-b.halfWidth,b.halfWidth);dz=lz-clamp(lz,-b.halfLength,b.halfLength);}
  else {dx=x-clamp(x,box.minX,box.maxX);dz=z-clamp(z,box.minZ,box.maxZ);}
  return dx * dx + dz * dz < (r - 0.0001) ** 2;
}

function sweepPlayer(pos: Vec2, totalX: number, totalZ: number, world: CollisionWorld, moving: readonly Box[] = []): Vec2 {
  const dist = Math.sqrt(totalX * totalX + totalZ * totalZ);
  const steps = Math.max(1, Math.ceil(dist / SUBSTEP));
  const margin = dist + PLAYER_RADIUS;
  const nearby = moving.filter((box) => circleOverlapsBox(pos.x, pos.z, margin, box));
  let x = pos.x;
  let z = pos.z;
  let level = pos.level;
  for (let i = 0; i < steps; i++) {
    let r = resolveCircle(x + totalX / steps, z + totalZ / steps, PLAYER_RADIUS, world, nearby);
    if (nearby.length) {
      // A car can be next to a parked car or a kerb-side prop. Its push must not cross those.
      r = resolveCircle(r.x, r.z, PLAYER_RADIUS, world);
      if (nearby.some((box) => circleOverlapsBox(r.x, r.z, PLAYER_RADIUS, box))) continue;
    }
    const nextLevel = moveLevel(world, r.x, r.z, level);
    if (level !== undefined && nextLevel === undefined) break;
    level = nextLevel;
    x = r.x;
    z = r.z;
  }
  return level === undefined ? { x: round4(x), z: round4(z) } : { x: round4(x), z: round4(z), level };
}

export interface Locomotion extends Vec2 {
  vx: number;
  vz: number;
  ry: number;
}

/** Inertial movement shared by the server and input replay. Heading follows actual travel. */
export function stepLocomotion(
  actor: Locomotion, dx: number, dz: number, run: boolean, world: CollisionWorld, moving?: readonly Box[], slow = false,
): Locomotion {
  const magnitude = Math.sqrt(dx * dx + dz * dz);
  const speed = slow ? CROUCH_SPEED : run ? RUN_SPEED : WALK_SPEED;
  const scale = isFinite(magnitude) ? speed / Math.max(1, magnitude) : 0;
  const aimX = scale ? dx * scale : 0;
  const aimZ = scale ? dz * scale : 0;
  const diffX = aimX - actor.vx;
  const diffZ = aimZ - actor.vz;
  const difference = Math.sqrt(diffX * diffX + diffZ * diffZ);
  const rate = (magnitude < 1e-3 ? 22 : run && !slow ? 25 : 18) * TICK_DT;
  const response = Math.min(1, rate / Math.max(difference, 1e-6));
  const vx = actor.vx + diffX * response;
  const vz = actor.vz + diffZ * response;
  if (vx * vx + vz * vz < 1e-8) {
    return { x: actor.x, z: actor.z, ry: actor.ry, vx: 0, vz: 0, ...(actor.level !== undefined && { level: actor.level }) };
  }

  const pos = sweepPlayer(actor, vx * TICK_DT, vz * TICK_DT, world, moving);
  const movedX = (pos.x - actor.x) / TICK_DT;
  const movedZ = (pos.z - actor.z) / TICK_DT;
  const direction = Math.abs(movedX) + Math.abs(movedZ) > 0.18 ? yawFromDir(movedX, movedZ)
    : magnitude > 1e-3 && isFinite(magnitude) ? yawFromDir(dx, dz) : actor.ry;
  const angle = direction - actor.ry;
  const ry = actor.ry + clamp(Math.atan2(Math.sin(angle), Math.cos(angle)), -0.58, 0.58);
  return {
    ...pos,
    vx: round4(movedX),
    vz: round4(movedZ),
    ry: round4(Math.atan2(Math.sin(ry), Math.cos(ry))),
  };
}

/** Moves toward a target point (used for followers and placement), with collisions. */
export function stepToward(pos: Vec2, target: Vec2, maxStep: number, world: CollisionWorld, moving?: readonly Box[]): Vec2 {
  const dx = target.x - pos.x;
  const dz = target.z - pos.z;
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d < 1e-4) return { x: pos.x, z: pos.z, ...(pos.level !== undefined && { level: pos.level }) };
  const k = Math.min(1, maxStep / d);
  return sweepPlayer(pos, dx * k, dz * k, world, moving);
}

/** Rounded to 0.1 mm so both sides serialise identical numbers. */
export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function yawFromDir(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

export function dist2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}
