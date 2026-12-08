import {RESORT_CHAIRS,GRAND_SUITE,PERPS_HALL,RESORT_TABLES} from '@afterlife/shared';
import {loungerSupportHeight} from './loungerSupport';
import type {ResortPart,ResortMaterial,ResortShape} from './resortDesign';

/** The small things that make the island look occupied; planting is in resortPlacements. Everything at
 * body height sits inside an existing solid's footprint; nothing adds a collider. */
export function resortGarden(reduced=false):ResortPart[]{
 const parts:ResortPart[]=[];
 const add=(mat:ResortMaterial,at:ResortPart['at'],size:ResortPart['size'],shape:ResortShape='box',ry=0,rx=0,rz=0)=>parts.push({mat,at,size,shape,ry,rx,rz});
 // Brass wall lanterns between each hall's three doorways.
 for(const dz of[-14,-9,9,14])for(const side of[1,-1]){
  const z=GRAND_SUITE.cz+dz,x=side>0?GRAND_SUITE.maxX+.18:PERPS_HALL.minX-.18;
  add('gold',[x,2.75,z],[.1,.34,.18]);add('lamp',[x+side*.04,2.7,z],[.09,.13,.09],'sphere');
 }
 // Pool skimmer left leaning by the grand suite.
 add('gold',[-26.74,1.15,3.9],[.022,2.3,.022],'cylinder',0,.16);
 add('gold',[-26.72,2.32,4.1],[.46,.46,.9],'ring',Math.PI/2);
 add('linen',[-26.73,2.3,4.1],[.03,.17,.17],'sphere');
 // Towels left on loungers.
 for(const[i,seat]of RESORT_CHAIRS.filter(s=>s.kind==='lounger').entries()){
  if(i%3===2)continue;
  const dz=i%2?.72:-.55,x=seat.x+Math.sin(seat.ry)*dz,z=seat.z+Math.cos(seat.ry)*dz;
  add(i%3?'coral':'blue',[x,loungerSupportHeight(dz)+.115,z],[.64,.05,.34],'round',seat.ry);
  add('linen',[x,loungerSupportHeight(dz)+.145,z],[.65,.012,.06],'box',seat.ry);
 }
 // Rolled towels at reception.
 for(const x of[-23.1,-10.9])for(const[dx,dy]of[[-.2,0],[0,0],[.2,0],[-.1,.17],[.1,.17]]as const)
  add('linen',[x+dx,1.31+dy,41],[.09,.5,.09],'cylinder',0,Math.PI/2);
 // Half-finished drinks on lounge, lobby and suite tables.
 for(const[i,table]of RESORT_TABLES.entries()){
  const x=(table.minX+table.maxX)/2,z=(table.minZ+table.maxZ)/2;
  if(x>30&&x<50&&z>20&&z<38)continue;
  const dx=i%2?.38:-.38;
  add(i%3?'coral':'bloom',[x+dx,.815,z+.2],[.045,.13,.045],'cylinder');
  add('linen',[x+dx+.02,.93,z+.2],[.006,.12,.006],'cylinder',0,0,-.28);
  if(i%2)add('leafLight',[x-dx,.77,z-.22],[.1,.035,.1],'bud');
 }
 // Surfboards against the beach cabana posts and towels on the sand.
 for(const[i,[side,z]]of([[-1,20],[-1,40],[1,20],[1,40]]as const).entries()){
  const x=side*75-side*4.5;
  add((['coral','blue','leafLight','bloom']as const)[i],[x+side*.3,1.05,z+6.5],[.04,1.05,.23],'sphere',0,0,side*.09);
  add('linen',[x+side*.345,1.05,z+6.5],[.012,.8,.035],'sphere',0,0,side*.09);
  for(const dz of[-3.2,3.4]){
   add(dz<0?'coral':'blue',[side*66.5,-.022,z+dz],[2.1,.012,1.05]);
   add('linen',[side*66.5,-.014,z+dz],[2.1,.004,.14]);
  }
 }
 return parts;
}
