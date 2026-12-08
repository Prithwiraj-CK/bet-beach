import { PLAYER_RADIUS, inResortPool, resolveCircle, round4, zoneGeometry } from '@afterlife/shared';
import type { Box, ZoneId } from '@afterlife/shared';

type Carrier = {x:number;z:number;ry:number;zone:ZoneId};

/** Search a small clear footprint near the carrier, away from walls and out of the pools. */
export function grabLanding(owner:Carrier, obstacles:readonly Box[],radius=PLAYER_RADIUS+.04) {
  const distance=Math.max(1.55,radius+PLAYER_RADIUS+.2),world=zoneGeometry(owner.zone).collision;
  for(const ring of [distance,distance+.65]) for(const turn of [0,.55,-.55,1.1,-1.1,1.65,-1.65,2.2,-2.2,Math.PI]) {
    const x=owner.x+Math.sin(owner.ry+turn)*ring,z=owner.z+Math.cos(owner.ry+turn)*ring;
    const spot=resolveCircle(x,z,radius,world,obstacles);
    if(Math.hypot(spot.x-x,spot.z-z)>.3 || Math.hypot(spot.x-owner.x,spot.z-owner.z)<radius+PLAYER_RADIUS+.1 || inResortPool(owner.zone,spot.x,spot.z))continue;
    const px=round4(spot.x),pz=round4(spot.z),check=resolveCircle(px,pz,radius,world,obstacles);
    if(Math.hypot(check.x-px,check.z-pz)>.001)continue;
    return {x:px,z:pz,level:0,ry:owner.ry};
  }
}
