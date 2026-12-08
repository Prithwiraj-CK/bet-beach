import { RESORT_POOLS } from './resort';
/** Planted urns either side of reception, clear of the entry aisle. */
export const RESORT_URNS=[{x:-18,z:45},{x:18,z:45}];
export const RESORT_PARASOLS=[...[-22,22].flatMap(x=>[-13,-3].map(z=>({x,z}))),...[-37.5,-11.5].map(z=>({x:46,z}))];
export const RESORT_LADDERS=RESORT_POOLS.map(p=>({x:p.minX+.08,z:p.minZ+4,ry:Math.PI/2,y:-.6}));
