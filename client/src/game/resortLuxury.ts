import {RESORT_POOLS,RESORT_TABLES} from '@afterlife/shared';
import type {ResortPart,ResortMaterial,ResortShape} from './resortDesign';

/** Original estate finishes: floor inlays, pool decks, gilded feature walls, roof
 * lanterns, festoon lights, table service and yachts offshore. Nothing here is a
 * collider: floor work is flat, wall work stays on existing walls, the rest is
 * overhead or beyond the shore. */
export function resortLuxury(reduced=false):ResortPart[]{
 const parts:ResortPart[]=[];
 const add=(mat:ResortMaterial,at:ResortPart['at'],size:ResortPart['size'],shape:ResortShape='box',ry=0,rx=0,rz=0)=>parts.push({mat,at,size,shape,ry,rx,rz});
 /** A flat ring lying on the floor; layers sit at least 3 mm apart. */
 const inlay=(mat:ResortMaterial,x:number,y:number,z:number,diameter:number)=>add(mat,[x,y,z],[diameter,diameter,.2],'ring',0,Math.PI/2);
 const frame=(mat:ResortMaterial,x:number,y:number,z:number,w:number,d:number,line=.08)=>{
  for(const s of[-1,1]){add(mat,[x,y,z+s*d/2],[w+line,.004,line]);add(mat,[x+s*w/2,y,z],[line,.004,d-line]);}
 };
 // Compass medallion between the reception pavilion and the lagoon.
 const medallion=(x:number,z:number,r:number)=>{
  add('sand',[x,.005,z],[r*.96,.006,r*.96],'cylinder');
  inlay('gold',x,.012,z,r*2);inlay('gold',x,.016,z,r*1.72);
  const points=reduced?8:16;
  for(let i=0;i<points;i++){
   const a=i*Math.PI*2/points,long=i%2===0,length=r*(long?.68:.44),mid=r*.14+length/2;
   add(long?'green':'gold',[x+Math.sin(a)*mid,long?.013:.017,z+Math.cos(a)*mid],[long?.3:.12,.004,length],'box',a);
  }
  add('sand',[x,.019,z],[r*.17,.006,r*.17],'cylinder');inlay('gold',x,.027,z,r*.42);
 };
 medallion(0,11.5,4.4);
 // The reception carpet gains a woven inner field, borders and its own medallions.
 add('velvet',[0,.032,31],[6.4,.004,20.4]);
 frame('gold',0,.036,31,7.3,21.3,.12);frame('sand',0,.037,31,6.6,20.6,.07);frame('gold',0,.037,31,5.4,19.4,.06);
 for(const z of[24,31,38]){
  const r=z===31?4.4:2.6;
  add('green',[0,.039,z],[r*.34,.004,r*.34],'box',Math.PI/4);inlay('gold',0,.043,z,r);inlay('gold',0,.047,z,r*.72);
  add('gold',[0,.044,z],[r*.14,.004,r*.14],'box',Math.PI/4);
 }
 // Inlaid promenade runners.
 for(const x of[-23.8,23.8]){
  add('green',[x,.004,-28],[.46,.006,68]);
  for(const s of[-1,1])add('gold',[x+s*.38,.006,-28],[.07,.006,68]);
 }
 // Teak sun decks beside the lagoon and in front of the infinity pool. One slab
 // each: narrow gaps between planks sparkle at a distance.
 for(const side of[-1,1]){add('deck',[side*19.5,.004,-9],[7.2,.007,26]);frame('gold',side*19.5,.01,-9,7.2,26);}
 add('deck',[0,.004,-40.8],[36,.007,6.4]);frame('gold',0,.01,-40.8,36,6.4);
 // Flush warm lights around both pools.
 for(const p of RESORT_POOLS){
  const step=reduced?6:3;
  for(let x=p.minX+1.5;x<p.maxX;x+=step)for(const z of[p.minZ-.32,p.maxZ+.32])add('lamp',[x,.016,z],[.09,.008,.09],'sphere');
  for(let z=p.minZ+1.5;z<p.maxZ;z+=step)for(const x of[p.minX-.32,p.maxX+.32])add('lamp',[x,.016,z],[.09,.008,.09],'sphere');
 }
 // The arrival wall becomes a fluted gate with a sunburst crown on its canopy.
 for(const face of[-1,1]){
  const z=(offset:number)=>54.5+face*offset;
  for(let x=-6.2;x<=6.3;x+=reduced?.8:.4)if(Math.abs(x)>3.2)add('gold',[x,2.7,z(.18)],[.07,4.6,.05]);
  for(const x of[-6.72,6.72])add('stone',[x,2.8,z(.2)],[.5,5.6,.12]);
  for(const y of[2.3,4.1])add('gold',[0,y,z(.18)],[5.6,.05,.04]);
  for(const x of[-2.8,2.8])add('gold',[x,3.2,z(.18)],[.05,1.85,.04]);
 }
 const arc=(a:number):[number,number]=>[Math.cos(a)*4.2,5.5+Math.sin(a)*1.9];
 const segments=reduced?10:20;
 for(let i=0;i<segments;i++){
  const[x0,y0]=arc(i*Math.PI/segments),[x1,y1]=arc((i+1)*Math.PI/segments);
  add('gold',[(x0+x1)/2,(y0+y1)/2,54.5],[Math.hypot(x1-x0,y1-y0)+.06,.16,.2],'box',0,0,Math.atan2(y1-y0,x1-x0));
 }
 for(let i=1;i<8;i++){
  const[x,y]=arc(i*Math.PI/8);
  add('gold',[x/2,(5.5+y)/2,54.5],[Math.hypot(x,y-5.5),.07,.09],'box',0,0,Math.atan2(y-5.5,x));
 }
 add('gold',[0,5.62,54.5],[8.6,.2,.3]);add('lamp',[0,5.75,54.5],[.45,.45,.45],'sphere');
 // Roof lanterns give each pavilion a skyline instead of a flat brown plane.
 const roofs:[number,number,number,number][]=[[0,32,51,6.7],[-42,29,25,5.5],[42,29,25,5.5]];
 for(const[x,z,w,h]of roofs){
  const ridge=h+2.76,length=w*.34;
  add('gold',[x,ridge+.04,z],[(w+2.7)*.56,.08,.12]);
  add('glass',[x,ridge+.48,z],[length,.75,2]);for(let dx=-length/2+.8;dx<length/2;dx+=1.4)add('lamp',[x+dx,ridge+.22,z],[.2,.16,.2],'sphere');
  for(let dx=-length/2;dx<=length/2+.01;dx+=length/6)for(const s of[-1,1])add('gold',[x+dx,ridge+.48,z+s],[.07,.8,.07]);
  add('teak',[x,ridge+.94,z],[length+.7,.16,2.7]);add('sand',[x,ridge+1.07,z],[length+.3,.1,2.3]);
  for(const s of[-1,1])add('gold',[x+s*length/2,ridge+1.3,z],[.09,.36,.09],'cylinder');
 }
 // Festoon lights strung between existing palm crowns, well above head height.
 const festoon=(ax:number,az:number,ah:number,bx:number,bz:number,bh:number)=>{
  const count=reduced?12:24;
  const point=(t:number):[number,number,number]=>[ax+(bx-ax)*t,ah+(bh-ah)*t-Math.sin(t*Math.PI)*1.5,az+(bz-az)*t];
  for(let i=0;i<count;i++){
   const[x0,y0,z0]=point(i/count),[x1,y1,z1]=point((i+1)/count),dx=x1-x0,dy=y1-y0,dz=z1-z0,flat=Math.hypot(dx,dz),span=Math.hypot(flat,dy);
   // Local +z runs along the wire: yaw to the span, then pitch to the sag.
   const yaw=Math.atan2(dx,dz),pitch=-Math.atan2(dy,flat);
   const wire=eulerXYZ(pitch,yaw);
   add('green',[(x0+x1)/2,(y0+y1)/2,(z0+z1)/2],[.028,.028,span],'box',wire.ry,wire.rx,wire.rz);
   if(i)add('lamp',[x0,y0-.11,z0],[.06,.085,.06],'sphere');
  }
 };
 const crown=(x:number,z:number)=>6.4+(Math.abs(x+z)%3)*.4-.35;
 for(const x of[-22,22])festoon(x+.45,11,crown(x,11),x+.45,-30,crown(x,-30));
 festoon(-21.55,11,crown(-22,11),22.45,11,crown(22,11));
 // Champagne service on the ocean dining tables.
 for(const table of RESORT_TABLES){
  const x=(table.minX+table.maxX)/2,z=(table.minZ+table.maxZ)/2;
  if(x<30||x>50||z<20||z>38)continue;
  add('gold',[x-.46,.84,z],[.13,.2,.13],'cylinder');add('ink',[x-.46,1.03,z],[.045,.3,.045],'cylinder');add('gold',[x-.46,1.22,z],[.02,.09,.02],'cylinder');
  for(const dz of[-.34,.34]){add('gold',[x+.45,.84,z+dz],[.04,.12,.04],'cylinder');add('gold',[x+.45,.76,z+dz],[.04,.012,.04],'cylinder');}
 }
 // Two moored yachts beyond the shore, visible from the pools and beaches.
 const yacht=(x:number,z:number,ry:number,s:number)=>{
  const part=(mat:ResortMaterial,dx:number,y:number,dz:number,w:number,h:number,d:number,shape:ResortShape='round',rz=0)=>
   add(mat,[x+(dx*Math.cos(ry)+dz*Math.sin(ry))*s,-.86+(y+.86)*s,z+(-dx*Math.sin(ry)+dz*Math.cos(ry))*s],[w*s,h*s,d*s],shape,ry,0,rz);
  part('linen',0,.4,0,24,2.4,6.6);part('linen',14.7,.4,0,1.2,5.4,3.3,'cone',-Math.PI/2);
  part('green',0,-.4,0,24.1,.45,6.7,'box');part('gold',0,1.15,0,24.1,.1,6.72,'box');part('teak',0,1.68,0,23.6,.16,6.3,'box');
  part('linen',-1.5,2.65,0,14,1.8,5.2);part('ink',-1.2,2.75,0,13,.65,5.25);
  part('linen',-3,4.2,0,8.6,1.35,4.2);part('ink',-2.7,4.25,0,7.8,.5,4.25);
  part('teak',-4,5.02,0,6,.16,3.6,'box');part('gold',-4,6.3,0,.12,2.4,.12,'cylinder');part('ink',-4,5.7,0,.45,.45,.45,'sphere');
  for(const dz of[-3.15,3.15])part('gold',2,2.35,dz,19,.06,.06,'box');
 };
 yacht(-34,-136,.18,1.15);yacht(150,-34,1.9,.85);
 return parts;
}

/** Instance rotations use XYZ order; convert a yaw-then-pitch orientation to it. */
export function eulerXYZ(pitch:number,yaw:number){
 const sx=Math.sin(pitch),cx=Math.cos(pitch),sy=Math.sin(yaw),cy=Math.cos(yaw);
 // Matrix Ry(yaw) * Rx(pitch), decomposed as Rx * Ry * Rz.
 const m11=cy,m12=sy*sx,m13=sy*cx,m23=-sx,m33=cy*cx;
 return {rx:Math.atan2(-m23,m33),ry:Math.asin(Math.max(-1,Math.min(1,m13))),rz:Math.atan2(-m12,m11)};
}
