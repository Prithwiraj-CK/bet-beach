import { RESORT_URNS, RESORT_PARASOLS } from './resortDecor';
import { RESORT_COLLIDERS, RESORT_CHAIRS } from './resort';
import { buildCollisionWorld } from './physics';
import type { CollisionWorld } from './physics';
import type { Box, Seat } from './world';

/** The resort is the only place in this game. The name is part of the wire protocol. */
export type ZoneId = 'sol-resort';

const box = (minX: number, minZ: number, maxX: number, maxZ: number): Box => ({ minX, minZ, maxX, maxZ });
const resortGeometry = {
  seats: RESORT_CHAIRS as Seat[],
  collision: buildCollisionWorld([...RESORT_COLLIDERS, ...RESORT_URNS.map(p => box(p.x - .35, p.z - .35, p.x + .35, p.z + .35)), ...RESORT_PARASOLS.map(p => box(p.x - .12, p.z - .12, p.x + .12, p.z + .12))]),
};

export function zoneGeometry(_zone: ZoneId): { seats: Seat[]; collision: CollisionWorld } {
  return resortGeometry;
}
