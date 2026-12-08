import {RESORT_BAR} from './resortBar';
import {RESORT_PLANTERS} from './resortPlanters';
import {LAGOON_BAR,LAGOON_BAR_SOLIDS} from './resortBarLayout';
import type { Box, Seat } from './world';
import {ARENA_BOX,ARENA_SOLIDS,ARENA_WALLS,CALL_IT_ARENA,clearOfArena} from './arena';
const box=(minX:number,minZ:number,maxX:number,maxZ:number):Box=>({minX,minZ,maxX,maxZ});
export const SOL_RESORT={
 name:'Bet Beach',zone:'sol-resort' as const,
 inside:{x:0,z:49,ry:Math.PI},
 bounds:box(-110,-106,110,98),
};
export const RESORT_POOLS=[box(-15,-23,15,4),box(-18,-59,18,-45)];
/** The Prediction Hall: a 28 x 64 m hall on the west side, opening east onto the pools. The Perps
 * Arena is its mirror image on the east side (x flipped), opening west onto the same pools. */
export const GRAND_SUITE={minX:-55,maxX:-27,minZ:-57,maxZ:7,cx:-41,cz:-25,height:7,
 /** Openings in the east wall: the grand entrance in the middle and a side door near each end. */
 doors:[{z:-43,half:2.2},{z:-25,half:4.5},{z:-7,half:2.2}],
} as const;
/** The east hall's frame: the west hall's, mirrored across x = 0. */
export const PERPS_HALL={minX:-GRAND_SUITE.maxX,maxX:-GRAND_SUITE.minX,minZ:GRAND_SUITE.minZ,maxZ:GRAND_SUITE.maxZ,cx:-GRAND_SUITE.cx,cz:GRAND_SUITE.cz,height:GRAND_SUITE.height,doors:GRAND_SUITE.doors} as const;
/** Mirrors a box from the west hall to the east hall. */
export const mirrorBox=(b:Box):Box=>box(-b.maxX,b.minZ,-b.minX,b.maxZ);
export const PREDICTION_HALL_NAME='Prediction Hall';
export const PERPS_HALL_NAME='Perps Arena';
/** Separate devnet venue north of the infinity pool; its eight-metre entrance faces south. */
export const PM_AMM_HALL={minX:-18,maxX:18,minZ:-90,maxZ:-69,cx:0,cz:-79.5,height:6.5,doorHalf:4} as const;
export const PM_AMM_HALL_NAME='pm-AMM Hall';
export const PM_AMM_WALLS=[box(-18,-90,18,-89.7),box(-18,-90,-17.7,-69),box(17.7,-90,18,-69),box(-18,-69.3,-4,-69),box(4,-69.3,18,-69)];
export const PM_AMM_FITTINGS=[box(-15,-82,-11,-78),box(11,-82,15,-78),box(-6,-89.7,6,-88.9)];
export const inPmAmmHall=(x:number,z:number)=>x>PM_AMM_HALL.minX&&x<PM_AMM_HALL.maxX&&z>PM_AMM_HALL.minZ&&z<PM_AMM_HALL.maxZ;
export const RESORT_ROOMS=[
 {id:'predict',name:PREDICTION_HALL_NAME,product:'Jupiter prediction markets',description:'Big live screens and a desk for Jupiter prediction markets: sports, politics, crypto and 15-minute BTC rounds.',box:box(GRAND_SUITE.minX,GRAND_SUITE.minZ,GRAND_SUITE.maxX,GRAND_SUITE.maxZ),door:{x:-25,z:GRAND_SUITE.cz},color:'#2B1F4A'},
 {id:'perps',name:PERPS_HALL_NAME,product:'Jupiter perpetuals',description:'Live SOL, ETH and BTC prices on big screens and a desk for Jupiter perps: long or short with leverage.',box:box(PERPS_HALL.minX,PERPS_HALL.minZ,PERPS_HALL.maxX,PERPS_HALL.maxZ),door:{x:25,z:PERPS_HALL.cz},color:'#3A1622'},
 {id:'pm-amm',name:PM_AMM_HALL_NAME,product:'pm-AMM · USDC markets',description:'Create friends’ YES/NO questions and trade USDC on pm-AMM. A separate hall beyond the infinity pool; press G inside.',box:box(-18,-90,18,-69),door:{x:0,z:-67},color:'#123D35'},
 {id:'arena',name:CALL_IT_ARENA.name,product:'Call It Arena · pm-AMM rounds',description:'A new SOL up-or-down round every 5 minutes, traded on pm-AMM and decided by Jupiter’s prediction market. Solana devnet, test money only.',box:ARENA_BOX,door:{x:CALL_IT_ARENA.minX-2,z:CALL_IT_ARENA.cz},color:'#0F3B2E'},
];
export const RESORT_PLACES=[
 {name:'Reception pavilion',x:0,z:35},{name:'Members lounge · TV',x:-40,z:22},{name:'Ocean dining',x:40,z:22},
 {name:'Lagoon Bar',...RESORT_BAR.service},{name:'Lagoon pool',x:0,z:8},{name:'Infinity pool',x:0,z:-41},
 ...RESORT_ROOMS.map(room=>({name:room.name,...room.door})),{name:'West beach',x:-78,z:22},{name:'East beach',x:78,z:22},
];
export type ResortChair=Seat&{kind:'chair'|'lounger'|'sofa';area:string};
export const RESORT_CHAIRS:ResortChair[]=[];
function chair(id:string,x:number,z:number,ry:number,area:string,kind:'chair'|'lounger'|'sofa'='chair'){
 RESORT_CHAIRS.push({id:'sol-'+id,x,z,ry,height:.46,forward:kind==='lounger'?-.30:.30,pose:kind==='lounger'?'recline':undefined,kind,area});
}
for(const [i,x]of[-18,-12,12,18].entries())for(const [j,z]of[27,34].entries())chair('lobby-'+i+'-'+j,x,z,x<0?Math.PI/2:-Math.PI/2,'Reception');
for(const x of[-47,-37])for(const z of[20,28,36])chair('lounge-'+x+'-'+z,x,z,Math.PI/2,'Members lounge');
for(const x of[35,45])for(const z of[23,34])for(const side of[-1,1])chair('dining-'+x+'-'+z+'-'+side,x+side*1.6,z,side<0?Math.PI/2:-Math.PI/2,'Ocean dining');
/** Where the four trading TVs hang along each hall's window wall (their centres, along z), 12.5 m apart. */
export const TV_BAY_Z=[-43.75,-31.25,-18.75,-6.25] as const;
/** Sofa seats in the grand suite, grouped so each sofa faces one of the big screens. */
export const SUITE_SOFAS=[
 // One sofa in front of each of the four trading TVs on the west wall.
 ...TV_BAY_Z.map((z,i)=>({id:'tv-'+i,x:-44.6,z:z as number,ry:-Math.PI/2})),
 // North and south screening corners, either side of a clear middle aisle.
 {id:'north-a',x:-43.9,z:-47.6,ry:Math.PI},{id:'north-b',x:-38.1,z:-47.6,ry:Math.PI},
 {id:'south-a',x:-43.9,z:-2.4,ry:0},{id:'south-b',x:-38.1,z:-2.4,ry:0},
].map(s=>({...s,seats:3,spacing:1.15}));
for(const sofa of SUITE_SOFAS)for(let i=0;i<sofa.seats;i++){const d=(i-(sofa.seats-1)/2)*sofa.spacing;
 const x=sofa.x+d*Math.cos(sofa.ry),z=sofa.z-d*Math.sin(sofa.ry);
 chair('suite-'+sofa.id+'-'+i,x,z,sofa.ry,RESORT_ROOMS[0].name,'sofa');
 // The same seat in the mirrored east hall faces the mirrored screen.
 chair('perps-'+sofa.id+'-'+i,-x,z,-sofa.ry,RESORT_ROOMS[1].name,'sofa');}
for(const x of[-21,21])for(const z of[-18,-8,2])chair('pool-'+x+'-'+z,x,z,x<0?Math.PI/2:-Math.PI/2,'Lagoon pool','lounger');
for(const x of[-12,0,12])chair('infinity-'+x,x,-40,Math.PI,'Infinity pool','lounger');
for(const side of[-1,1])for(const z of[16,26,36,46])chair('beach-'+side+'-'+z,side*75,z,side<0?Math.PI/2:-Math.PI/2,'Beach cabana','lounger');
for(const [i,x]of LAGOON_BAR.stoolX.entries())RESORT_CHAIRS.push({id:'sol-bar-'+i,x,z:LAGOON_BAR.stoolZ,ry:Math.PI,height:LAGOON_BAR.seatHeight,forward:.1,kind:'chair',area:'Lagoon Bar'});
const inHall=(x:number,z:number)=>Math.abs(x)>GRAND_SUITE.maxX*-1-1&&Math.abs(x)<-GRAND_SUITE.minX+1&&z>GRAND_SUITE.minZ-1&&z<GRAND_SUITE.maxZ+1;
export const RESORT_PALMS=[...([[-58,48],[58,48],[-58,13],[58,13],[-22,11],[22,11],[-22,-30],[22,-30],[-22,-61],[22,-61],[-58,-63],[58,-63],[-12,-26],[12,-26],[-80,-38],[80,-38],[-78,4],[78,4],[-82,39],[82,39],[-44,74],[44,74],[-40,-86],[40,-86],[35,-54],[52,-29],[52,-20],[37,4],[50,-54],[50,4]]).filter(([x,z])=>!inHall(x,z)).map(([x,z])=>({x,z,height:6.4+(Math.abs(x+z)%3)*.4})).filter(p=>clearOfArena(p.x,p.z))];
export const RESORT_SHORE:Box[]=Array.from({length:40},(_,i)=>{const a=i/40*Math.PI*2,b=(i+1)/40*Math.PI*2,x0=108*Math.cos(a),z0=-4+98*Math.sin(a),x1=108*Math.cos(b),z1=-4+98*Math.sin(b),dx=x1-x0,dz=z1-z0,length=Math.hypot(dx,dz),sin=dx/length,cos=dz/length,x=(x0+x1)/2,z=(z0+z1)/2,hx=Math.abs(cos)*1.3+Math.abs(sin)*length/2,hz=Math.abs(sin)*1.3+Math.abs(cos)*length/2;return {minX:x-hx,maxX:x+hx,minZ:z-hz,maxZ:z+hz,oriented:{x,z,sin,cos,halfWidth:1.3,halfLength:length/2}};});
export const RESORT_TABLES=[
 ...[-15,15].flatMap(x=>[27,34].map(z=>box(x-.7,z-.7,x+.7,z+.7))),
 ...[23,34].flatMap(z=>[35,45].map(x=>box(x-.8,z-.9,x+.8,z+.9))),
 ...[22,32].map(z=>box(-42.4,z-.8,-41,z+.8)),
 // Round coffee tables in front of the TV sofas, in both halls.
 ...TV_BAY_Z.flatMap(z=>[box(-48,z-.75,-46.5,z+.75),box(46.5,z-.75,48,z+.75)]),
];
export function resortStandStep(id:string){return RESORT_CHAIRS.find(s=>s.id===id)?.kind==='lounger'?1.8:1.05;}
export const RESORT_COUNTERS=[box(-24,40,-10,42),LAGOON_BAR.counter,box(51,18,53,40)];
export const RESORT_WALLS:Box[]=[];
{const g=GRAND_SUITE;
 RESORT_WALLS.push(box(g.minX,g.minZ,g.maxX,g.minZ+.25),box(g.minX,g.maxZ-.25,g.maxX,g.maxZ),box(g.minX-.125,g.minZ,g.minX+.125,g.maxZ));
 // East wall, broken by the three doorways.
 let from:number=g.minZ;
 for(const d of g.doors){RESORT_WALLS.push(box(g.maxX-.125,from,g.maxX+.125,d.z-d.half));from=d.z+d.half;}
 RESORT_WALLS.push(box(g.maxX-.125,from,g.maxX+.125,g.maxZ));
 // The Perps Arena's walls: the same, mirrored.
 RESORT_WALLS.push(...RESORT_WALLS.map(mirrorBox));
}
RESORT_WALLS.push(...PM_AMM_WALLS,...ARENA_WALLS);
/** Solid fittings in the grand suite: screen consoles, window planters and the corner pillars. */
export const SUITE_CONSOLES=[...TV_BAY_Z.map(z=>box(-54.8,z-4,-54,z+4)),box(-46,-56.75,-36,-56.1),box(-46,6.1,-36,6.75)];
export const SUITE_PLANTERS=[box(-54.8,-53.8,-53.9,-50),box(-54.8,0,-53.9,3.8)];
export const SUITE_PILLARS=[[-53,-55],[-53,5],[-29,-55],[-29,5]].map(([x,z])=>({x,z,r:.45}));
/** Solid fittings in both halls, for collisions: the west hall's, plus the same mirrored. */
export const HALL_CONSOLES=[...SUITE_CONSOLES,...SUITE_CONSOLES.map(mirrorBox)];
export const HALL_PLANTERS=[...SUITE_PLANTERS,...SUITE_PLANTERS.map(mirrorBox)];
export const HALL_PILLARS=[...SUITE_PILLARS,...SUITE_PILLARS.map(p=>({...p,x:-p.x}))];
/** Roofed areas. `flat` marks the modern suite roof, drawn by its own component. */
export const RESORT_PAVILIONS:{x:number;z:number;w:number;d:number;h:number;flat?:boolean}[]=[{x:0,z:-79.5,w:36,d:21,h:6.5,flat:true},...[-1,1].flatMap(side=>[20,40].map(z=>({x:side*75,z,w:10,d:14,h:3.5}))),{x:0,z:32,w:51,d:28,h:6.7},{x:-42,z:29,w:25,d:25,h:5.5},{x:42,z:29,w:25,d:25,h:5.5},{x:GRAND_SUITE.cx,z:GRAND_SUITE.cz,w:28,d:64,h:GRAND_SUITE.height,flat:true},{x:PERPS_HALL.cx,z:PERPS_HALL.cz,w:28,d:64,h:PERPS_HALL.height,flat:true},{x:CALL_IT_ARENA.cx,z:CALL_IT_ARENA.cz,w:CALL_IT_ARENA.maxX-CALL_IT_ARENA.minX,d:CALL_IT_ARENA.maxZ-CALL_IT_ARENA.minZ,h:CALL_IT_ARENA.height,flat:true}];
export const RESORT_COLUMNS=RESORT_PAVILIONS.filter(p=>!p.flat).flatMap(p=>[-1,1].flatMap(a=>[-1,1].map(b=>({x:p.x+a*(p.w/2-.5),z:p.z+b*(p.d/2-.5)}))));
/** Original custom bar solids; the retired imported-pub hulls are not used. */
export const RESORT_BAR_SOLIDS=LAGOON_BAR_SOLIDS;
export const RESORT_TV_SOLID=box(-30.1,24.4,-29.15,31.6);
export const RESORT_COLLIDERS=[...PM_AMM_FITTINGS,...ARENA_SOLIDS,...RESORT_PLANTERS,RESORT_TV_SOLID,...RESORT_BAR_SOLIDS,...RESORT_SHORE,...RESORT_PALMS.map(p=>box(p.x-.3,p.z-.3,p.x+.3,p.z+.3)),box(-25,39.3,-9,39.7),...RESORT_WALLS,...RESORT_TABLES,...RESORT_COUNTERS,...HALL_CONSOLES,...HALL_PLANTERS,...HALL_PILLARS.map(p=>box(p.x-p.r,p.z-p.r,p.x+p.r,p.z+p.r)),box(-7,54.3,7,54.7),...RESORT_COLUMNS.map(p=>box(p.x-.24,p.z-.24,p.x+.24,p.z+.24)),
 ...RESORT_CHAIRS.map(s=>{const w=s.area==='Lagoon Bar'?.36:.54,d=s.kind==='lounger'?1.3:s.area==='Lagoon Bar'?.36:.54,sin=Math.sin(s.ry),cos=Math.cos(s.ry),hx=Math.abs(cos)*w+Math.abs(sin)*d,hz=Math.abs(sin)*w+Math.abs(cos)*d;return {minX:s.x-hx,maxX:s.x+hx,minZ:s.z-hz,maxZ:s.z+hz,oriented:{x:s.x,z:s.z,sin,cos,halfWidth:w,halfLength:d}};}),
];
export function resortArea(x:number,z:number){
 if(Math.abs(x)<10&&z> -37&&z< -24)return 'Lagoon Bar';
 for(const room of RESORT_ROOMS)if(x>room.box.minX&&x<room.box.maxX&&z>room.box.minZ&&z<room.box.maxZ)return room.name;
 if(Math.abs(x)>62||z< -66||z>58)return 'Beach promenade';
 return z>18?x< -28?'Members lounge':x>28?'Ocean dining':'Reception pavilion':z< -33?'Infinity terrace':'Lagoon courtyard';
}
/** Players inside either pool swim. */
export function inResortPool(_zone: string, x: number, z: number): boolean {
 return RESORT_POOLS.some(p=>x>p.minX&&x<p.maxX&&z>p.minZ&&z<p.maxZ);
}
