import {Euler,Quaternion,Vector3} from 'three';
import {LOUNGER_SUPPORT,loungerSupportHeight} from './loungerSupport';
import { RESORT_PARASOLS, RESORT_URNS, RESORT_CHAIRS, RESORT_PALMS, RESORT_COUNTERS, RESORT_POOLS, RESORT_TABLES } from '@afterlife/shared';
import type { Box } from '@afterlife/shared';
import { RESORT_TV_SCREEN } from '@afterlife/shared';
export type ResortMaterial='stone'|'teak'|'green'|'sand'|'gold'|'ink'|'leaf'|'linen'|'blue'|'ceramic'|'glass'|'velvet'|'lamp'|'leafLight'|'coral'|'bloom'|'shingle'|'paving'|'deck'|'tile'|'soffit'|'soil';
export type ResortShape='box'|'round'|'cylinder'|'sphere'|'cone'|'leaf'|'roof'|'drape'|'ring'|'vase'|'bud';
export interface ResortPart{shape:ResortShape;mat:ResortMaterial;at:[number,number,number];size:[number,number,number];ry:number;rz:number;rx:number}
/** `modelled` leaves out palms and chairs that ResortModels draws instead. */
export function resortParts(imported=false,modelled=false):ResortPart[]{
 const out:ResortPart[]=[];
 const add=(mat:ResortMaterial,at:ResortPart['at'],size:ResortPart['size'],shape:ResortShape='box',ry=0,rx=0,rz=0)=>out.push({mat,at,size,shape,ry,rx,rz});
 const slab=(b:Box,mat:ResortMaterial,y:number,h:number)=>add(mat,[(b.minX+b.maxX)/2,y+h/2,(b.minZ+b.maxZ)/2],[b.maxX-b.minX,h,b.maxZ-b.minZ]);
 const post=(x:number,z:number,h=5.4)=>{add('stone',[x,h/2,z],[.4,h,.4],'cylinder');add('gold',[x,.24,z],[.46,.08,.46],'cylinder');};
 const plant=(x:number,z:number,s=1)=>{if(imported&&RESORT_URNS.some(p=>Math.hypot(p.x-x,p.z-z)<.01))return;add('stone',[x,.35,z],[.55,.7,.55],'cylinder');for(let i=0;i<7;i++)add('leaf',[x,.85,z],[s*.35,s*.35,s*.35],'leaf',i*Math.PI*2/7,-.4);};
 const palm=(x:number,z:number,height=6)=>{for(let n=0;n<7;n++){add('teak',[x+n*.065,height*(n+.5)/7,z],[.23*(1-n*.055),height/7+.04,.23*(1-n*.055)],'cylinder',0,0,-.07);add('sand',[x+n*.065,height*(n+.8)/7,z],[.24*(1-n*.055),.05,.24*(1-n*.055)],'cylinder');}for(let n=0;n<11;n++)add('leaf',[x+.45,height,z],[.85,.85,.85],'leaf',n*Math.PI*2/11,(n%3)*.1);};
 const pavilion=(x:number,z:number,w:number,d:number,height:number)=>{
  add('teak',[x,height+.18,z],[w+2.2,.36,d+2.2]);add('sand',[x,height+.4,z],[w+2.7,.12,d+2.7]);
  add('shingle',[x,height+.36,z],[w+2.7,2.4,d+2.7],'roof');
  for(let n=-w/2;n<=w/2;n+=1.15)add('teak',[x+n,height-.2,z],[.12,.24,d]);
  if(!modelled)for(const a of[-1,1])for(const b of[-1,1])post(x+a*(w/2-.5),z+b*(d/2-.5),height);
  add('gold',[x,height-.05,z+d/2],[w,.045,.04]);
 };
 // A continuous walkable island with real holes for both pools, not coplanar water over a floor.
 let floor:Box[]=[{minX:-62,minZ:-66,maxX:62,maxZ:58}];
 for(const p of RESORT_POOLS)floor=floor.flatMap(b=>{const x0=Math.max(b.minX,p.minX),x1=Math.min(b.maxX,p.maxX),z0=Math.max(b.minZ,p.minZ),z1=Math.min(b.maxZ,p.maxZ);if(x0>=x1||z0>=z1)return[b];return[{...b,maxZ:z0},{...b,minZ:z1},{minX:b.minX,maxX:x0,minZ:z0,maxZ:z1},{minX:x1,maxX:b.maxX,minZ:z0,maxZ:z1}].filter(v=>v.maxX-v.minX>.001&&v.maxZ-v.minZ>.001);});
 floor.forEach(b=>slab(b,'paving',-.22,.22));
 for(const b of floor)slab(b,'sand',-1.2,.85);
 for(const p of RESORT_POOLS){slab(p,'tile',-1.35,.15);for(const z of[p.minZ,p.maxZ])add('tile',[(p.minX+p.maxX)/2,-.62,z],[p.maxX-p.minX+.4,1.24,.25]);for(const x of[p.minX,p.maxX])add('tile',[x,-.62,(p.minZ+p.maxZ)/2],[.25,1.24,p.maxZ-p.minZ+.3]);
  for(let x=p.minX+.7;x<p.maxX;x+=1.2)for(const z of[p.minZ+.1,p.maxZ-.1])add('gold',[x,-.25,z],[.2,.08,.06]);}
 pavilion(0,32,51,28,6.7);pavilion(-42,29,25,25,5.5);pavilion(42,29,25,25,5.5);
 // Deliberate rugs, coffered ceilings, reception and continuous window mullions.
 add('green',[0,.015,31],[8,.03,22]);add('green',[-17,2.7,39.5],[16,5.4,.4]);add('velvet',[-42,.018,28],[21,.035,20]);add('velvet',[42,.018,28],[21,.035,20]);
 for(let z=18;z<43;z+=.38)add('teak',[-54.1,2,z],[.14,4,.12]);
 for(let z=18;z<43;z+=2.8){add('glass',[54.15,2.5,z],[.06,4.3,2.7]);add('gold',[54.25,2.5,z],[.05,4.5,.035]);}
 for(const [i,b] of RESORT_COUNTERS.entries()){if(i===1)continue;slab(b,'green',0,1.1);slab({...b,minX:b.minX-.12,maxX:b.maxX+.12,minZ:b.minZ-.12,maxZ:b.maxZ+.12},'stone',1.1,.11);
  const z=b.minZ-.025;for(let x=b.minX+.15;x<b.maxX;x+=.3)add('teak',[x,.53,z],[.075,1.03,.04]);}
 for(const b of imported?[]:RESORT_TABLES){const x=(b.minX+b.maxX)/2,z=(b.minZ+b.maxZ)/2;slab(b,'stone',.62,.1);add('gold',[x,.31,z],[.16,.62,.16],'cylinder');add('ink',[x,.035,z],[.7,.07,.7],'cylinder');}
 // Shared chair coordinates drive both visual placement and authoritative seating.
 for(const seat of RESORT_CHAIRS){if(seat.area==='Lagoon Bar'||seat.kind==='sofa'||modelled&&seat.kind==='chair')continue;const {x,z,ry,kind}=seat;const transform=(dx:number,dz:number)=>[x+dx*Math.cos(ry)+dz*Math.sin(ry),z-dx*Math.sin(ry)+dz*Math.cos(ry)];
  const part=(mat:ResortMaterial,dx:number,y:number,dz:number,w:number,h:number,d:number,shape:ResortShape='round')=>{const[a,b]=transform(dx,dz);add(mat,[a,y,b],[w,h,d],shape,ry);};
  const height=seat.height??.48;
  if(kind==='lounger'){
   const tilt=(mat:ResortMaterial,y:number,z:number,w:number,h:number,d:number,pitch:number)=>{
    part(mat,0,y,z,w,h,d);const p=out.at(-1)!;
    const q=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),ry).multiply(new Quaternion().setFromAxisAngle(new Vector3(1,0,0),pitch));
    const e=new Euler().setFromQuaternion(q);p.rx=e.x;p.ry=e.y;p.rz=e.z;
   };
   for(let i=1;i<LOUNGER_SUPPORT.length;i++){
    const[z0,y0]=LOUNGER_SUPPORT[i-1],[z1,y1]=LOUNGER_SUPPORT[i],pitch=Math.atan2(y0-y1,z1-z0),d=Math.hypot(z1-z0,y1-y0);
    if(!imported)tilt('teak',(y0+y1)/2-.02,(z0+z1)/2,1.02,.065,d+.025,pitch);
    tilt('linen',(y0+y1)/2+.053,(z0+z1)/2,.88,.07,d+.012,pitch);
   }
   tilt('sand',loungerSupportHeight(-.94)+.045,-.94,.64,.09,.32,.612);
  }
  else{const cloth=seat.area==='Ocean dining'?'linen':'velvet';part('teak',0,height-.16,0,1.15,.14,1.03);part(cloth,0,height-.08,0,1.02,.16,.97);part(cloth,0,height+.32,-.44,1.1,.76,.17);for(const dx of[-.55,.55]){part('teak',dx,height+.19,0,.08,.08,1.1);part('gold',dx,(height+.15)/2,.42,.045,height+.15,.045,'cylinder');}}
  if(kind!=='lounger'||!imported)for(const dx of[-.42,.42])for(const dz of[-.37,.37])part('teak',dx,.15,dz,.07,.3,.07,'cylinder');
 }
 // Villa-sized screen and speakers face the existing lounge chairs. No added light/model.
 const tv=RESORT_TV_SCREEN;
 add('ink',[tv.x+.125,tv.y,tv.z],[.22,tv.height+.28,tv.width+.28],'round');
 add('ink',[tv.x+.16,.43,tv.z],[.6,.86,tv.width+.8],'round');
 for(const z of[tv.z-tv.width/2-.65,tv.z+tv.width/2+.65]){
  add('ink',[tv.x+.04,2.3,z],[.22,1.5,.4],'round');
  for(const y of[1.95,2.65])add('ink',[tv.x-.08,y,z],[.05,.34,.34],'sphere');
 }
 // Open-air cabanas, woven parasols and palms framing clear pedestrian routes.
 if(!imported)for(const {x,z} of RESORT_PARASOLS){add('teak',[x,1.7,z],[.07,3.4,.07],'cylinder');add('sand',[x,3.45,z],[2.5,.5,2.5],'cone');for(let n=0;n<8;n++)add('teak',[x,3.25,z],[.045,.045,4.4],'box',n*Math.PI/4);}
 if(!modelled)for(const p of RESORT_PALMS)palm(p.x,p.z,p.height);
 for(const side of[-1,1])for(const z of[20,40]){pavilion(side*75,z,10,14,3.5);}
 for(const x of[-60,60])for(let z=-60;z<53;z+=6){plant(x,z,.65);add('ink',[x,1,z],[.11,2,.11],'cylinder');add('gold',[x,2,z],[.22,.08,.22],'cylinder');}
 // Limestone edge rails keep the ocean promenade legible without enclosing the view.
 for(const x of[-61.5,61.5])add('stone',[x,.04,-4],[.2,.08,123]);
 for(const z of[-65.5,57.5])add('stone',[0,.04,z],[123,.08,.2]);
 add('green',[0,2.6,54.5],[14,5.2,.3]);add('teak',[0,5.35,54.5],[18,.3,3]);
 return out;
}
