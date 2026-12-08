import {GRAND_SUITE,RESORT_PALMS,RESORT_PLANTERS,RESORT_ROOMS,CALL_IT_ARENA} from '@afterlife/shared';

export type Plant='royal'|'date'|'shrub'|'cover';
export type PlantTier='low'|'medium'|'high';
export interface PlantPlace{plant:Plant;variant:number;x:number;y:number;z:number;yaw:number;scale:number}
/** Height of the soil surface in a raised planting bed. */
const SOIL=.43;
/** Height of the royal palm model, from build-resort-plants.py. */
export const ROYAL_HEIGHT=16.97;

/** Where every real plant stands. Anything a player could reach is inside a solid:
 * palm trunks, villa walls or a raised bed. */
export function plantPlacements(tier:PlantTier):PlantPlace[]{
 const out:PlantPlace[]=[];
 let seed=313;const random=()=>(seed=(Math.imul(seed,1664525)+1013904223)|0,(seed>>>0)/4294967296);
 const add=(plant:Plant,x:number,y:number,z:number,scale:number,variant=0)=>out.push({plant,variant,x,y,z,scale,yaw:random()*Math.PI*2});
 const spread=tier==='low'?1.6:tier==='medium'?1.2:1;
 for(const palm of RESORT_PALMS)add('royal',palm.x,0,palm.z,(palm.height+4.2)/ROYAL_HEIGHT);
 for(const room of RESORT_ROOMS){
  const b=room.box,west=b.maxX<0,doors=room.id==='arena'?CALL_IT_ARENA.doors:GRAND_SUITE.doors;
  const back=west?b.minX:b.maxX,front=west?b.maxX:b.minX,outward=west?-1:1;
  for(const[wall,side]of[[back,outward],[front,-outward]]as const)for(let z=b.minZ+.8;z<b.maxZ-.5;z+=.38*spread){
   if(wall===front&&doors.some(d=>Math.abs(z-d.z)<d.half+.7))continue;
   add('cover',wall+side*.14,0,z,1.7+random()*.5,Math.floor(random()*2));
  }
 }
 for(const b of RESORT_PLANTERS){
  const w=b.maxX-b.minX,d=b.maxZ-b.minZ,along=w>=d,length=along?w:d,width=along?d:w;
  const at=(u:number,v:number):[number,number]=>along?[b.minX+u,b.minZ+v]:[b.minX+v,b.minZ+u];
  const jitter=(amount:number)=>(random()-.5)*amount;
  // The centre line: date palms, with young ones between them, where the bed is wide;
  // tall shrubs where it is narrow.
  if(width>=3){
   for(let u=1.7,n=0;u<length-1.4;u+=1.8,n++){const[x,z]=at(u+jitter(.3),width/2+jitter(.2));
    if(n%2)add('date',x,SOIL-.12,z,.42+random()*.1);else add('date',x,SOIL,z,.82+random()*.14);}
  }else for(let u=.9;u<length-.7;u+=1.05*spread){const[x,z]=at(u+jitter(.2),width/2+jitter(.1));add('shrub',x,SOIL-.08,z,.55+random()*.1,Math.floor(random()*2));}
  // A mid layer of shrubs on both sides, then low plants over the rest of the soil.
  if(width>=2.2)for(const v of [.7,width-.7])for(let u=.7+random()*.3;u<length-.65;u+=.8*spread){
   const[x,z]=at(u,v+jitter(.1));add('shrub',x,SOIL-.1,z,.46+random()*.16,Math.floor(random()*2));
  }
  for(let v=.24,row=0;v<=width-.23;v+=Math.max(.4,(width-.48)/Math.max(1,Math.round((width-.48)/(.46*spread)))),row++)
   for(let u=.25+(row%2)*.2;u<length-.22;u+=.4*spread){
    const[x,z]=at(u+jitter(.1),v+jitter(.06));add('cover',x,SOIL-.05,z,1.2+random()*.8,Math.floor(random()*2));
   }
 }
 return out;
}
