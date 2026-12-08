import {GRAND_SUITE,RESORT_COLUMNS,RESORT_PALMS,RESORT_PLANTERS,RESORT_ROOMS} from '@afterlife/shared';

export type FloraModel='fern'|'anthurium'|'calathea'|'pot'|'lantern';
export interface Flora{model:FloraModel;variant:number;x:number;y:number;z:number;yaw:number;scale:[number,number,number]}

/** Scanned planting against villa walls, palm trunks, door jambs and posts; every
 * footprint stays inside a solid the player already cannot enter. */
export function floraPlacements():Flora[]{
 const out:Flora[]=[];
 // The scans are life-size house plants, so they are stretched to garden scale:
 // [depth, height, length] with depth kept inside the solid behind them.
 const add=(model:FloraModel,variant:number,x:number,y:number,z:number,yaw:number,scale:[number,number,number])=>out.push({model,variant,x,y,z,yaw,scale});
 for(const palm of RESORT_PALMS){
  // Broad leaves around the trunks beside the pools; compact ones elsewhere.
  if(Math.abs(palm.x)<=22&&palm.z>-35)add('anthurium',1,palm.x,.02,palm.z,0,[.98,2.6,.98]);
  else add('calathea',0,palm.x,.02,palm.z,0,[1.5,2.4,1.5]);
 }
 for(const[i,room]of RESORT_ROOMS.entries()){
  if(room.id==='pm-amm'||room.id==='arena')continue; // pm-AMM has a south entrance; Call It Arena keeps its own planting budget-free.
  const b=room.box,west=b.maxX<0,doors=GRAND_SUITE.doors;
  const back=west?b.minX:b.maxX,front=west?b.maxX:b.minX,outward=west?-1:1;
  for(const[wall,side]of[[back,outward],[front,-outward]]as const)for(let z=b.minZ+1.5,n=i;z<b.maxZ-1;z+=3.1,n++){
   if(wall===front&&doors.some(d=>Math.abs(z-d.z)<d.half+1.4))continue;
   if(n%2)add('fern',n%2+(n%4>1?1:0),wall+side*.25,.01,z,0,[.4,2.3,1.45]);
   else add('calathea',0,wall+side*.25,.01,z,0,[.62,2.5,1.5]);
  }
  for(const d of doors)for(const s of[-1,1])add('pot',0,front-outward*.2,.02,d.z+s*(d.half+.55),0,[2.2,2.9,2.2]);
 }
 // Scanned ferns and calatheas spill along the planter edges.
 for(const[i,b]of RESORT_PLANTERS.entries()){
  const along=b.maxX-b.minX>=b.maxZ-b.minZ,length=along?b.maxX-b.minX:b.maxZ-b.minZ;
  for(let u=1.2,n=i;u<length-.9;u+=4.6,n++){
   const side=n%2?.5:-.5;
   const x=along?b.minX+u:(side>0?b.maxX-.5:b.minX+.5),z=along?(side>0?b.maxZ-.5:b.minZ+.5):b.minZ+u;
   if(n%3)add('fern',n%2,x,.42,z,0,[.95,1.5,.95]);else add('calathea',0,x,.42,z,0,[1.2,1.8,1.2]);
  }
 }
 for(const c of RESORT_COLUMNS){
  // Lanterns at the outer feet of the three public pavilions.
  if(c.z<15||c.z>48||Math.abs(c.x)>56)continue;
  add('lantern',0,c.x+(c.x<0?.37:-.37),.02,c.z,0,[1.3,1.5,1.3]);
 }
 return out;
}
