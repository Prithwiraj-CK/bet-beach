import type { Box } from './world';

const box = (minX: number, minZ: number, maxX: number, maxZ: number): Box => ({ minX, minZ, maxX, maxZ });
/** The arena stands on the open lawn east of the Perps Arena; the plan below is drawn at x 27..55, z -57..7 and moved here. */
const DX = 35, DZ = 3;
const at = (minX: number, minZ: number, maxX: number, maxZ: number): Box => box(minX + DX, minZ + DZ, maxX + DX, maxZ + DZ);

/**
 * Call It Arena: the prediction-markets hall on the east lawn, behind the Perps Arena. Players walk in
 * through the glass front (west wall), stand on YES or NO in front of the big screen, and watch the
 * leaderboard, the live markets and the numbers on the other walls. Solana devnet, test money only.
 */
export const CALL_IT_ARENA = {
  name: 'Call It Arena',
  minX: 27 + DX, maxX: 55 + DX, minZ: -57 + DZ, maxZ: 7 + DZ, cx: 41 + DX, cz: -25 + DZ, height: 7,
  /** Openings in the west wall: the grand entrance and a side door near each end. */
  doors: [{ z: -43 + DZ, half: 2.2 }, { z: -25 + DZ, half: 4.5 }, { z: -7 + DZ, half: 2.2 }],
} as const;

const A = CALL_IT_ARENA;
export const ARENA_BOX: Box = box(A.minX, A.minZ, A.maxX, A.maxZ);

/** Standing on one of these, in front of the main screen, stakes on (or buys) that side of the featured question. */
export const ARENA_PADS = {
  yes: at(41.5, -33.5, 50.5, -26.6),
  no: at(41.5, -23.4, 50.5, -16.5),
} as const;
export type ArenaSide = keyof typeof ARENA_PADS;

/** The screens, each facing into the room. `ry` turns a plane that faces +z. */
export const ARENA_SCREENS = [
  { kind: 'featured', x: A.maxX - 0.3, y: 3.7, z: A.cz, ry: -Math.PI / 2, width: 14, height: 5.6 },
  { kind: 'numbers', x: A.maxX - 0.3, y: 3.4, z: -49 + DZ, ry: -Math.PI / 2, width: 8.4, height: 4.4 },
  { kind: 'round', x: A.maxX - 0.3, y: 3.4, z: -1 + DZ, ry: -Math.PI / 2, width: 8.4, height: 4.4 },
  { kind: 'leaders', x: A.cx, y: 3.6, z: A.minZ + 0.3, ry: 0, width: 13, height: 5.2 },
  { kind: 'markets', x: A.cx, y: 3.6, z: A.maxZ - 0.3, ry: Math.PI, width: 13, height: 5.2 },
] as const;
export type ArenaScreenKind = (typeof ARENA_SCREENS)[number]['kind'];

/** Solid fittings: the stage under the main screen, two "ask" kiosks by the entrance and the corner pillars. */
export const ARENA_STAGE = box(53.4 + DX, -32.5 + DZ, A.maxX - 0.125, -17.5 + DZ);
export const ARENA_KIOSKS = [{ x: 31.5 + DX, z: -36 + DZ }, { x: 31.5 + DX, z: -14 + DZ }].map((k) => ({ ...k, box: box(k.x - 0.6, k.z - 0.6, k.x + 0.6, k.z + 0.6) }));
/**
 * The YES and NO towers, one beside each side of the floor, turned to face the entrance so they
 * frame the big screen without covering it.
 */
export const ARENA_PYLONS = (['yes', 'no'] as const).map((side) => {
  const pad = ARENA_PADS[side], x = pad.maxX - 1.5, z = side === 'yes' ? pad.minZ - 2.3 : pad.maxZ + 2.3;
  return { side, x, z, ry: Math.atan2(32 + DX - x, A.cz - z), width: 2.2, height: 4.8, box: box(x - 1.2, z - 1.3, x + 1.2, z + 1.3) };
});
export const ARENA_PILLARS = [[29, -55], [29, 5], [53, -55], [53, 5]].map(([x, z]) => ({ x: x + DX, z: z + DZ, r: 0.45 }));

/** Walls: north, south and the solid east wall, plus the west glass front broken by the doors. */
export const ARENA_WALLS: Box[] = (() => {
  const walls = [box(A.minX, A.minZ, A.maxX, A.minZ + 0.25), box(A.minX, A.maxZ - 0.25, A.maxX, A.maxZ), box(A.maxX - 0.125, A.minZ, A.maxX + 0.125, A.maxZ)];
  let from: number = A.minZ;
  for (const d of A.doors) { walls.push(box(A.minX - 0.125, from, A.minX + 0.125, d.z - d.half)); from = d.z + d.half; }
  walls.push(box(A.minX - 0.125, from, A.minX + 0.125, A.maxZ));
  return walls;
})();

export const ARENA_SOLIDS: Box[] = [ARENA_STAGE, ...ARENA_PYLONS.map((p) => p.box), ...ARENA_KIOSKS.map((k) => k.box), ...ARENA_PILLARS.map((p) => box(p.x - p.r, p.z - p.r, p.x + p.r, p.z + p.r))];

const inside = (b: Box, x: number, z: number, margin = 0) => x > b.minX - margin && x < b.maxX + margin && z > b.minZ - margin && z < b.maxZ + margin;
export const inArena = (x: number, z: number) => inside(ARENA_BOX, x, z);
/** Which pad a point stands on, if any. */
export const arenaPadAt = (x: number, z: number): ArenaSide | null => (inside(ARENA_PADS.yes, x, z) ? 'yes' : inside(ARENA_PADS.no, x, z) ? 'no' : null);
/** Garden pieces that stood where the arena now is are left out of the island. */
export const clearOfArena = (x: number, z: number) => !inside(ARENA_BOX, x, z, 1.5);
