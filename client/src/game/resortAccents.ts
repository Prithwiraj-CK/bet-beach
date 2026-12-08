import type {Quality} from './graphics';
import type {ResortPart,ResortMaterial} from './resortDesign';

/** Original finish details, batched with the existing architecture. No collision,
 * seat, door or route changes. Low retains the same structural model. */
export function resortAccents(quality:Quality):ResortPart[]{
 if(quality==='low')return [];
 const parts:ResortPart[]=[];
 const add=(mat:ResortMaterial,at:ResortPart['at'],size:ResortPart['size'])=>parts.push({mat,at,size,shape:'box',rx:0,ry:0,rz:0});
 const pavilions:[[number,number,number,number,number],...[number,number,number,number,number][]]=[
  [0,32,51,28,6.7],[-42,29,25,25,5.5],[42,29,25,25,5.5],
 ];
 for(const[x,z,w,d,h]of pavilions){
  // Layered fascia, corner capitals and gold eave reveals catch directional light.
  for(const side of[-1,1]){
   add('green',[x,h-.05,z+side*(d/2+1.09)],[w+2.18,.10,.035]);
   add('gold',[x,h+.26,z+side*(d/2+1.12)],[w+2.24,.045,.045]);
   add('gold',[x+side*(w/2+1.12),h+.26,z],[.045,.045,d+2.24]);
  }
  for(const a of[-1,1])for(const b of[-1,1]){
   add('teak',[x+a*(w/2-.5),h-.30,z+b*(d/2-.5)],[.6,.25,.6]);
   add('gold',[x+a*(w/2-.5),.32,z+b*(d/2-.5)],[.48,.035,.48]);
  }
 }
 return parts;
}
