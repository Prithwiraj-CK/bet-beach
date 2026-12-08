import { Box3, Ray, Vector3 } from 'three';
import {LAGOON_BAR_CAMERA} from '@afterlife/shared';
import { PM_AMM_FITTINGS, RESORT_WALLS, GRAND_SUITE, HALL_CONSOLES, HALL_PILLARS, RESORT_COLUMNS, RESORT_PALMS, RESORT_SHORE, RESORT_PARASOLS, RESORT_PAVILIONS, RESORT_TV_SOLID } from '@afterlife/shared';
import { ARENA_PILLARS, ARENA_PYLONS, ARENA_STAGE, ARENA_KIOSKS, CALL_IT_ARENA } from '@afterlife/shared';
import type { Box } from '@afterlife/shared';

function cameraBox({ minX, maxX, minZ, maxZ }: Box, height: number): Box3 {
  // Leave room for the camera's near plane and facade trim.
  return new Box3(new Vector3(minX, 0, minZ), new Vector3(maxX, height, maxZ)).expandByScalar(0.24);
}

// Camera collision has real heights: seat/table hulls belong to walking physics,
// and must not collapse a seated player's eye-level orbit to 20 cm.
const resort = [
  ...LAGOON_BAR_CAMERA.map(b=>new Box3(new Vector3(b.minX,b.minY,b.minZ),new Vector3(b.maxX,b.maxY,b.maxZ)).expandByScalar(.16)),
  // The grand suite's walls and corner pillars reach its taller roof.
  ...RESORT_WALLS.map(b => cameraBox(b, GRAND_SUITE.height)),
  ...PM_AMM_FITTINGS.map(b => cameraBox(b, 1.05)),
  ...HALL_CONSOLES.map(b => cameraBox(b, 1)),
  ...HALL_PILLARS.map(p => cameraBox({minX:p.x-p.r,maxX:p.x+p.r,minZ:p.z-p.r,maxZ:p.z+p.r}, GRAND_SUITE.height)),
  ...RESORT_SHORE.map(b => cameraBox(b, 1.1)),
  ...RESORT_COLUMNS.map(p => cameraBox({minX:p.x-.24,maxX:p.x+.24,minZ:p.z-.24,maxZ:p.z+.24}, 5.4)),
  ...RESORT_PALMS.map(p => cameraBox({minX:p.x-.3,maxX:p.x+.3,minZ:p.z-.3,maxZ:p.z+.3}, p.height)),
  ...RESORT_PARASOLS.map(p => cameraBox({minX:p.x-.12,maxX:p.x+.12,minZ:p.z-.12,maxZ:p.z+.12}, 3.65)),
  // Pavilion roofs, so looking down from indoors never passes up through the ceiling.
  // The box covers the eaves and the sloped roof above them.
  ...RESORT_PAVILIONS.map(p => new Box3(new Vector3(p.x-p.w/2-1.5, p.h-.4, p.z-p.d/2-1.5), new Vector3(p.x+p.w/2+1.5, p.h+2.9, p.z+p.d/2+1.5))),
  // Reception feature wall, arrival gate and the lounge television.
  cameraBox({minX:-25,maxX:-9,minZ:39.3,maxZ:39.7}, 5.4),
  cameraBox({minX:-7,maxX:7,minZ:54.3,maxZ:54.7}, 5.2),
  cameraBox(RESORT_TV_SOLID, 3.9),
  ...ARENA_PILLARS.map(p => cameraBox({minX:p.x-p.r,maxX:p.x+p.r,minZ:p.z-p.r,maxZ:p.z+p.r}, CALL_IT_ARENA.height)),
  cameraBox(ARENA_STAGE, .9),
  ...ARENA_KIOSKS.map(k => cameraBox(k.box, 1.6)),
  ...ARENA_PYLONS.map(p => cameraBox(p.box, p.height)),
  new Box3(new Vector3(-9.2,5.05,52.8), new Vector3(9.2,5.65,56.2)),
];
const ray = new Ray();
const hit = new Vector3();

export function clipCamera(target: Vector3, position: Vector3): void {
  ray.direction.subVectors(position, target);
  const distance = ray.direction.length();
  if (distance < 1e-6) return;
  ray.origin.copy(target);
  ray.direction.divideScalar(distance);
  let limit = distance;
  for (const wall of resort) {
    if (ray.intersectBox(wall, hit)) limit = Math.min(limit, hit.distanceTo(target));
  }
  if (limit < distance) ray.at(Math.max(0, limit - 0.02), position);
}
