import {RESORT_CHAIRS} from '@afterlife/shared';

export type ModelKind='chair'|'cushion';
export interface Placement{x:number;y:number;z:number;yaw:number;scale:[number,number,number];tint?:string}

/** Where the modelled chairs stand: on the server's own seats. Plants are in resortPlantPlacements. */
export function resortPlacements(){
 const out:Record<ModelKind,Placement[]>={chair:[],cushion:[]};
 for(const seat of RESORT_CHAIRS){
  if(seat.kind!=='chair'||seat.area==='Lagoon Bar')continue;
  const at={x:seat.x,y:0,z:seat.z,yaw:seat.ry,scale:[1,1,1] as [number,number,number]};
  out.chair.push(at);
  out.cushion.push({...at,tint:seat.area==='Ocean dining'?'#efe7d3':seat.area==='Members lounge'?'#2f6d58':'#357a8a'});
 }
 return out;
}
