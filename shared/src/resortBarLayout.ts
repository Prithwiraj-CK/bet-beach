/** Original Lagoon Bar layout, in metres. Geometry, collision and camera use these bounds. */
import type {Box} from './world';
/** Reject stale resort layouts before client prediction meets different server collision. */
export const RESORT_LAYOUT_VERSION='resort-four-tv-v1';
export const LAGOON_BAR={
 counter:{minX:-6.13,maxX:6.13,minZ:-28.64,maxZ:-27.0},
 back:{minX:-6.58,maxX:6.58,minZ:-34.4,maxZ:-33.28},
 wall:{minX:-7.4,maxX:7.4,minZ:-34.8,maxZ:-34.55},
 stoolX:[-5,-3,-1,1,3,5],stoolZ:-25.45,seatHeight:.78,
 roof:{minX:-7.65,maxX:7.65,minZ:-35,maxZ:-27.6},
 posts:[[-7.05,-34.35],[7.05,-34.35],[-7.05,-28.3],[7.05,-28.3]],
 planters:[[-6.9,-25.7],[6.9,-25.7]],
} as const;
export type BarVolume=Box&{minY:number;maxY:number};
export const LAGOON_BAR_VOLUMES:BarVolume[]=[
 {...LAGOON_BAR.counter,minY:0,maxY:1.2},
 {...LAGOON_BAR.back,minY:0,maxY:1.15},
 {...LAGOON_BAR.wall,minY:0,maxY:3.8},
 ...LAGOON_BAR.posts.map(([x,z])=>({minX:x-.17,maxX:x+.17,minZ:z-.17,maxZ:z+.17,minY:0,maxY:3.8})),
 ...LAGOON_BAR.planters.map(([x,z])=>({minX:x-.4,maxX:x+.4,minZ:z-.4,maxZ:z+.4,minY:0,maxY:.88})),
];
export const LAGOON_BAR_SOLIDS:Box[]=LAGOON_BAR_VOLUMES.map(({minY,maxY,...box})=>box);
export const LAGOON_BAR_CAMERA:BarVolume[]=[...LAGOON_BAR_VOLUMES,{...LAGOON_BAR.roof,minY:3.72,maxY:4.02}];
