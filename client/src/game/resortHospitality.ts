import {RESORT_CHAIRS,RESORT_POOLS,RESORT_TABLES} from '@afterlife/shared';
import type {ResortPart,ResortMaterial,ResortShape} from './resortDesign';

/** Original fictional hospitality detailing. All furniture stays on its existing
 * seat/table footprint; floor inlays are cosmetic, not new movement obstacles. */
export function resortHospitality(reduced=false,modelled=false):ResortPart[]{
 const parts:ResortPart[]=[];
 const add=(mat:ResortMaterial,at:ResortPart['at'],size:ResortPart['size'],shape:ResortShape='box',ry=0,rx=0,rz=0)=>parts.push({mat,at,size,shape,ry,rx,rz});
 const border=(x:number,z:number,w:number,d:number,y=.045)=>{
  for(const s of[-1,1]){
   add('sand',[x,y,z+s*d/2],[w,.008,.055]);
   add('sand',[x+s*w/2,y,z],[.055,.008,d]);
  }
 };
 // Deep emerald woven carpets, double stitched edges, limestone pool coping.
 for(const x of[-42,42]){border(x,28,20.6,19.6);border(x,28,20.1,19.1);}
 for(const pool of RESORT_POOLS){
  const x=(pool.minX+pool.maxX)/2,z=(pool.minZ+pool.maxZ)/2,w=pool.maxX-pool.minX,d=pool.maxZ-pool.minZ;
  border(x,z,w+1.1,d+1.1,.012);
  for(const s of[-1,1])add('teak',[x+s*(w/2+.43),.007,z],[.10,.012,d+.4]);
 }
 // Furniture piping and buttoned backrests. The contact
 // surface remains the authoritative seat, and nothing fills the leg space.
 for(const seat of modelled?[]:RESORT_CHAIRS.filter(s=>s.kind==='chair'&&s.area!=='Lagoon Bar')){
  const {x,z,ry}=seat,h=seat.height??.48;
  const part=(mat:ResortMaterial,dx:number,y:number,dz:number,w:number,h:number,d:number,shape:ResortShape='round')=>
   add(mat,[x+dx*Math.cos(ry)+dz*Math.sin(ry),y,z-dx*Math.sin(ry)+dz*Math.cos(ry)],[w,h,d],shape,ry);
  part('sand',0,h-.155,0,1.04,.022,.99);
  for(const dx of[-.44,.44])part('sand',dx,h+.32,-.345,.012,.63,.012,'cylinder');
  if(!reduced)for(const dx of[-.28,0,.28]){part('sand',dx,h+.43,-.344,.035,.018,.035,'cylinder');parts.at(-1)!.rx=Math.PI/2;}
 }
 // Real imported table tops end at .732m, including their placement offset.
 for(const table of RESORT_TABLES){
  const x=(table.minX+table.maxX)/2,z=(table.minZ+table.maxZ)/2;
  add('gold',[x,.747,z],[.43,.018,.43],'cylinder');
  add('ceramic',[x,.969,z],[.72,1,.72],'vase');
  for(let k=0;k<3;k++){
   const a=k*Math.PI*2/5;
   add('leaf',[x+Math.sin(a)*.10,1.24,z+Math.cos(a)*.10],[.14,.22,.14],'leaf',a,-.3);
  }
  if(!reduced){add('linen',[x+.28,.749,z+.1],[.22,.018,.32],'round');add('gold',[x+.43,.76,z+.1],[.016,.014,.3]);}
 }
 // Sculptural brass pendants with visible warm diffusers; no additional lights,
 // reflection captures, video, downloads or per-frame animation.
 const chandelier=(x:number,z:number,y:number,diameter:number,ceiling:number)=>{
  add('gold',[x,(y+ceiling)/2,z],[.025,ceiling-y,.025],'cylinder');
  for(const[dy,scale]of [[0,1],[.3,.72]] as const){
   add('gold',[x,y+dy,z],[diameter*scale,diameter*scale,diameter*scale],'ring',0,Math.PI/2);
   for(let k=0;k<(reduced?4:8);k++){
    const a=k*Math.PI*2/(reduced?4:8),r=diameter*scale*.43;
    add('lamp',[x+Math.cos(a)*r,y+dy-.1,z+Math.sin(a)*r],[.06,.095,.06],'sphere');
   }
  }
 };
 chandelier(0,30,4.8,3.3,6.5);chandelier(-42,28,3.8,2.5,5.3);
 for(const x of[35,45])chandelier(x,28,3.8,1.9,5.3);
 // Reception joinery fitted to the existing solid feature wall.
 for(let x=-24.5;x<-9.5;x+=reduced?.8:.4)if(x< -23||x> -11)add('teak',[x,2.7,39.735],[.07,4.9,.06]);
 for(const y of[.28,5.12])add('gold',[-17,y,39.79],[15.2,.04,.045]);
 // Detail the existing perimeter planters, without creating new walk-through pots.
 for(const x of[-60,60])for(let z=-60;z<53;z+=6){
  add('gold',[x,.65,z],[1.1,1.1,1.1],'ring',0,Math.PI/2);
 }
 return parts;
}
