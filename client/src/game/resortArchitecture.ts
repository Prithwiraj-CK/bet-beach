import {RESORT_PAVILIONS,RESORT_PLANTERS,RESORT_POOLS} from '@afterlife/shared';
import type {ResortPart,ResortMaterial,ResortShape} from './resortDesign';

/** Joinery and trim that belong to the existing buildings: timber ceilings, cove
 * light, column bases, door and window frames and pool coping. */
export function resortArchitecture(reduced=false):ResortPart[]{
 const parts:ResortPart[]=[];
 const add=(mat:ResortMaterial,at:ResortPart['at'],size:ResortPart['size'],shape:ResortShape='box',ry=0,rx=0,rz=0)=>parts.push({mat,at,size,shape,ry,rx,rz});
 for(const{x,z,w,d,h,flat}of RESORT_PAVILIONS){
  if(flat)continue;
  add('soffit',[x,h-.014,z],[w+2.1,.024,d+2.1]);
  for(const s of[-1,1]){
   add('lamp',[x,h-.05,z+s*(d/2+.86)],[w+1.6,.03,.07]);add('lamp',[x+s*(w/2+.86),h-.05,z],[.07,.03,d+1.6]);
   add('ink',[x,h+.02,z+s*(d/2+1.37)],[w+2.82,.16,.05]);add('ink',[x+s*(w/2+1.37),h+.02,z],[.05,.16,d+2.82]);
   // Deep edge beams carry the eaves between the posts.
   add('teak',[x,h-.2,z+s*(d/2-.5)],[w-.9,.3,.22]);add('teak',[x+s*(w/2-.5),h-.2,z],[.22,.3,d-.9]);
  }
  if(!reduced)for(let n=-d/2+2;n<d/2-1;n+=2.2)add('teak',[x,h-.07,z+n],[w-1,.1,.12]);
 }
 // Raised stone planters with a timber rim around dark soil.
 for(const b of RESORT_PLANTERS){
  const x=(b.minX+b.maxX)/2,z=(b.minZ+b.maxZ)/2,w=b.maxX-b.minX,d=b.maxZ-b.minZ;
  add('stone',[x,.2,z],[w,.4,d]);add('soil',[x,.41,z],[w-.24,.04,d-.24]);
  for(const s of[-1,1]){add('teak',[x,.43,z+s*(d/2-.08)],[w+.06,.09,.18]);add('teak',[x+s*(w/2-.08),.43,z],[.18,.09,d-.3]);add('gold',[x,.07,z+s*(d/2+.012)],[w,.035,.02]);add('gold',[x+s*(w/2+.012),.07,z],[.02,.035,d]);}
 }
 for(const p of RESORT_POOLS){
  const x=(p.minX+p.maxX)/2,z=(p.minZ+p.maxZ)/2,w=p.maxX-p.minX,d=p.maxZ-p.minZ;
  // A honed coping stone with a shadow line just above the waterline.
  for(const s of[-1,1]){
   add('paving',[x,.012,z+s*(d/2+.17)],[w+.78,.07,.4],'round');add('paving',[x+s*(w/2+.17),.012,z],[.4,.07,d-.06],'round');
   add('ink',[x,-.075,z+s*(d/2-.012)],[w,.07,.024]);add('ink',[x+s*(w/2-.012),-.075,z],[.024,.07,d]);
  }
  // Entry steps in one corner, below the surface.
  for(let k=0;k<4;k++)add('tile',[p.minX+1.3,-.34-k*.26,p.maxZ-.35-k*.34],[2.4,.18,.34]);
 }
 return parts;
}
