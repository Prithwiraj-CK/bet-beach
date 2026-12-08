/**
 * The pool race: two computer swimmers race in the far pool, and players bet on the winner through a
 * pm-AMM market. This file holds what the game and the markets service both need to agree on; how a
 * race is run (and its secret seed) lives only in the markets service.
 */

/** Two lengths of the far pool: out to the far end and back, finishing where they started. */
export const POOL_RACE = {
  startX: -16,
  turnX: 16,
  length: 32,
  distance: 64,
  /** Lane centres: lane A is the one nearer the terrace. */
  lanes: [-49.2, -54.8] as const,
  /** Where spectators watch from. */
  watch: { x: 0, z: -43.5 },
  /** Behind the pool's far corner, turned to the terrace, so it leaves the pm-AMM Hall entrance clear. */
  board: { x: -13, y: 3.4, z: -61.8, ry: 0.62, width: 9, height: 3.05 },
  /** Standing at the race pool, along its rim, shows the betting panel. Kept tight so it is not on screen all round the terrace. */
  area: { minX: -18, maxX: 18, minZ: -59, maxZ: -41.5 },
} as const;

export interface RaceSwimmer {
  id: string;
  name: string;
  colour: string;
  /** Public form, 1 to 10. The odds are worked out from these. */
  speed: number;
  stamina: number;
  kick: number;
}

export const RACE_SWIMMERS: readonly RaceSwimmer[] = [
  { id: 'coral', name: 'Coral', colour: '#ff6b5e', speed: 8, stamina: 6, kick: 5 },
  { id: 'finn', name: 'Finn', colour: '#35c7ff', speed: 7, stamina: 8, kick: 5 },
  { id: 'marina', name: 'Marina', colour: '#ffd24a', speed: 6, stamina: 7, kick: 9 },
  { id: 'reef', name: 'Reef', colour: '#7dff9b', speed: 9, stamina: 4, kick: 6 },
];

export const raceSwimmer = (id: string) => RACE_SWIMMERS.find((s) => s.id === id) ?? RACE_SWIMMERS[0];

/** Where a swimmer is after `metres` of the race, and which way they face (+x out, -x back). */
export function lanePoint(lane: 0 | 1, metres: number): { x: number; z: number; heading: number } {
  const m = Math.max(0, Math.min(POOL_RACE.distance, metres));
  const out = m <= POOL_RACE.length;
  return {
    x: out ? POOL_RACE.startX + m : POOL_RACE.turnX - (m - POOL_RACE.length),
    z: POOL_RACE.lanes[lane],
    heading: out ? Math.PI / 2 : -Math.PI / 2,
  };
}

export const inRaceArea = (x: number, z: number) =>
  x > POOL_RACE.area.minX && x < POOL_RACE.area.maxX && z > POOL_RACE.area.minZ && z < POOL_RACE.area.maxZ;

/** Positions are reported this often, in milliseconds of race time. */
export const RACE_SAMPLE_MS = 500;
