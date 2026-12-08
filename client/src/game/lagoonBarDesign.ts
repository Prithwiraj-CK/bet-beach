import {LAGOON_BAR,RESORT_CHAIRS} from '@afterlife/shared';
export type BarMaterial='wood'|'green'|'brass'|'stone'|'dark'|'light'|'amber'|'bottleGreen'|'bottleBlue'|'label'|'steel'|'ceramic'|'leaf'|'lime'|'glass';
export type BarShape='box'|'cylinder'|'bottle'|'glass'|'seat'|'back'|'top'|'rearTop'|'shade'|'sphere'|'cup'|'handle';
export interface BarPart {shape:BarShape;mat:BarMaterial;at:[number,number,number];size:[number,number,number];rx:number;ry:number;rz:number}
/** Authored from ordinary bar construction/details; no downloaded pub mesh or frame updates. */
export function lagoonBarParts():BarPart[]{
 const out:BarPart[]=[];
 const add=(mat:BarMaterial,at:BarPart['at'],size:BarPart['size'],shape:BarShape='box',rx=0,ry=0,rz=0)=>out.push({mat,at,size,shape,rx,ry,rz});
 // Low, flush deck and coherent pavilion: open front and sides, one unbroken roof.
 add('wood',[0,.013,-29.5],[15.3,.026,10.8]);
 for(const x of[-7.6,7.6])add('brass',[x,.032,-29.5],[.04,.016,10.8]);
 for(const z of[-34.9,-24.1])add('brass',[0,.032,z],[15.2,.016,.04]);
 add('green',[0,1.9,-34.675],[14.8,3.8,.25]);
 add('wood',[0,3.83,-31.3],[15.3,.22,7.4]);
 add('dark',[0,3.705,-31.3],[14.7,.035,6.8]);
 for(const z of[-34.9,-27.7]){add('brass',[0,3.82,z],[15.1,.055,.06]);add('wood',[0,3.56,z],[14.8,.26,.18]);}
 for(const x of[-7.5,7.5])add('brass',[x,3.82,-31.3],[.06,.055,7.2]);
 for(let x=-7;x<=7;x+=.35)add('wood',[x,3.65,-31.3],[.09,.07,6.7]);
 for(const[x,z]of LAGOON_BAR.posts){add('wood',[x,1.9,z],[.34,3.8,.34]);add('brass',[x,.17,z],[.38,.09,.38]);add('brass',[x,3.4,z],[.38,.045,.38]);}
 // Pale waterfall stone over finely fluted emerald/walnut panels.
 add('green',[0,.54,-27.96],[11.9,1.08,1.08]);
 add('stone',[0,1.13,-27.82],[1,1,1],'top');
 for(const x of[-5.95,5.95])add('stone',[x,.56,-27.82],[.14,1.12,1.36]);
 for(let x=-5.75;x<5.8;x+=.18)add('wood',[x,.52,-27.405],[.055,.97,.04]);
 add('brass',[0,.115,-27.38],[11.65,.09,.06]);
 add('light',[0,1.015,-27.385],[11.62,.028,.025]);
 add('brass',[0,.26,-27.19],[.025,11.5,.025],'cylinder',0,0,Math.PI/2);
 for(const x of[-5.6,-2.8,0,2.8,5.6])add('brass',[x,.15,-27.22],[.025,.24,.025],'cylinder');
 // Back counter, three brass-framed display bays and warm shelf strips.
 add('wood',[0,.49,-33.85],[13,.98,1]);add('stone',[0,1.065,-33.84],[1,1,1],'rearTop');
 for(let x=-6.2;x<6.4;x+=1.25){add('green',[x,.51,-33.335],[1.16,.82,.025]);add('brass',[x+.38,.64,-33.31],[.035,.18,.025]);}
 for(const x of[-4.2,0,4.2]){
  add('light',[x,2.25,-34.46],[3.92,2.24,.022]);
  add('green',[x,2.25,-34.425],[3.78,2.12,.018]);
  for(const dx of[-2.02,2.02])add('brass',[x+dx,2.25,-34.1],[.055,2.3,.52]);
  for(const y of[1.18,1.9,2.62,3.34]){add('wood',[x,y,-34.05],[4.04,.065,.62]);add('brass',[x,y+.018,-33.72],[4.04,.045,.035]);if(y<3.3)add('light',[x,y+.075,-34.41],[3.9,.035,.024]);}
  for(let row=0;row<3;row++)for(let col=0;col<7;col++){
   if(x===0&&row===2)continue;
   const bx=x+(col-3)*.5,by=1.24+row*.72,bz=-34.05+(col%2)*.1,scale=.86+((row*7+col)%4)*.08;
   add((['amber','bottleGreen','bottleBlue']as const)[(row+col)%3],[bx,by,bz],[scale,scale,scale],'bottle');
   add('brass',[bx,by+.375*scale,bz],[.029*scale,.04*scale,.029*scale],'cylinder');
   add('label',[bx,by+.14*scale,bz+.077*scale],[.092*scale,.095*scale,.008]);
  }
 }
 // Four pendant pools of light; only High/Ultra adds bounded non-shadow lights.
 for(const x of[-4.5,-1.5,1.5,4.5]){
  add('brass',[x,3.22,-28.2],[.018,.85,.018],'cylinder');
  add('dark',[x,2.81,-28.2],[1,1,1],'shade');
  add('brass',[x,2.702,-28.2],[.33,.028,.33],'cylinder');
  add('light',[x,2.683,-28.2],[.29,.012,.29],'cylinder');
 }
 // Service equipment, fruit, crockery and stemware, grouped by geometry/material.
 add('steel',[-4.85,1.33,-33.78],[.85,.47,.52]);add('dark',[-4.85,1.4,-33.495],[.71,.22,.018]);
 add('brass',[-4.85,1.15,-33.43],[.77,.05,.28]);
 for(const x of[-5.07,-4.65]){add('steel',[x,1.3,-33.36],[.055,.08,.055],'cylinder');add('ceramic',[x,1.12,-33.33],[1,1,1],'cup');}
 for(let i=0;i<8;i++)add('glass',[2.8+i*.35,3.18,-33.9],[1,1,1],'glass',Math.PI);
 for(let i=0;i<6;i++)add('glass',[-1.0+i*.36,1.11,-33.7],[1,1,1],'glass');
 add('brass',[4.9,1.26,-27.9],[.32,.08,.32],'cylinder');
 for(let i=0;i<7;i++)add('lime',[4.72+(i%3)*.17,1.34+Math.floor(i/3)*.055,-27.91+(i%2)*.15],[.08,.075,.08],'sphere');
 for(const x of[-4,-2,0,2]){add('brass',[x,1.229,-27.67],[.125,.006,.125],'cylinder');add('ceramic',[x,1.23,-27.67],[1,1,1],'cup');add('ceramic',[x+.095,1.3,-27.67],[1,1,1],'handle');}
 // Seats are driven by the same coordinates and heights as authoritative seating.
 for(const s of RESORT_CHAIRS.filter(s=>s.area==='Lagoon Bar')){
  add('dark',[s.x,(s.height??LAGOON_BAR.seatHeight)-.08,s.z],[1,1,1],'seat');
  add('dark',[s.x,(s.height??LAGOON_BAR.seatHeight)+.2,s.z+.3],[1,1,1],'back');
  for(const dx of[-.26,.26])for(const dz of[-.24,.24])add('brass',[s.x+dx,.34,s.z+dz],[.025,.66,.025],'cylinder');
  add('brass',[s.x,.26,s.z-.24],[.58,.035,.035]);
 }
 for(const[x,z]of LAGOON_BAR.planters){add('green',[x,.36,z],[.39,.72,.39],'cylinder');add('brass',[x,.7,z],[.4,.045,.4],'cylinder');for(let n=0;n<7;n++){const a=n/7*Math.PI*2;add('leaf',[x+Math.sin(a)*.19,.96+(n%3)*.13,z+Math.cos(a)*.19],[.07,.4,.025],'box',Math.cos(a)*.3,a,Math.sin(a)*.3);}}
 return out;
}
