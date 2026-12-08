import test from 'node:test';
import assert from 'node:assert/strict';
import {PLAYER_RADIUS,RESORT_CHAIRS,RESORT_PLACES,RESORT_PLANTERS,RESORT_BAR,SOL_RESORT,resortStandStep,resolveCircle,zoneGeometry,buildCollisionWorld,RESORT_COLLIDERS,RESORT_URNS,RESORT_PARASOLS} from '@afterlife/shared';
import type {CollisionWorld} from '@afterlife/shared';

const world=zoneGeometry('sol-resort').collision;
const solid=(b:{x:number;z:number},r:number)=>({minX:b.x-r,minZ:b.z-r,maxX:b.x+r,maxZ:b.z+r});
/** The island exactly as it was before the beds were added. */
const before=buildCollisionWorld([...RESORT_COLLIDERS.filter(b=>!RESORT_PLANTERS.includes(b)),...RESORT_URNS.map(p=>solid(p,.35)),...RESORT_PARASOLS.map(p=>solid(p,.12))]);
const freeIn=(w:CollisionWorld,x:number,z:number)=>{const p=resolveCircle(x,z,PLAYER_RADIUS,w);return Math.hypot(p.x-x,p.z-z)<1e-4;};
const free=(x:number,z:number)=>freeIn(world,x,z);

/** Walk a half-metre grid outward from the arrival point. */
function reachable(w:CollisionWorld){
 const step=.5,key=(i:number,k:number)=>i+','+k,start=[Math.round(SOL_RESORT.inside.x/step),Math.round(SOL_RESORT.inside.z/step)];
 const seen=new Set([key(start[0],start[1])]),queue=[start];
 while(queue.length){
  const[i,k]=queue.pop()!;
  for(const[di,dk]of[[1,0],[-1,0],[0,1],[0,-1]]){
   const a=i+di,b=k+dk,x=a*step,z=b*step,id=key(a,b);
   if(seen.has(id)||Math.abs(x)>100||z< -96||z>88||!freeIn(w,x,z)||!freeIn(w,(i+di/2)*step,(k+dk/2)*step))continue;
   seen.add(id);queue.push([a,b]);
  }
 }
 return (x:number,z:number,within=1.2)=>{
  for(let a=Math.floor((x-within)/step);a<=Math.ceil((x+within)/step);a++)for(let b=Math.floor((z-within)/step);b<=Math.ceil((z+within)/step);b++)
   if(seen.has(key(a,b))&&Math.hypot(a*step-x,b*step-z)<=within)return true;
  return false;
 };
}

test('planter beds seal off nothing that could be walked to before',()=>{
 const was=reachable(before),now=reachable(world);
 const goals:[string,number,number,number][]=[
  ...RESORT_PLACES.map(p=>['pin '+p.name,p.x,p.z,2.5] as [string,number,number,number]),
  ...RESORT_CHAIRS.map(c=>{const d=resortStandStep(c.id),o=resolveCircle(c.x+Math.sin(c.ry)*d,c.z+Math.cos(c.ry)*d,PLAYER_RADIUS,world);return['seat '+c.id,o.x,o.z,1.2] as [string,number,number,number];}),
  ['bar meeting',RESORT_BAR.meeting.x,RESORT_BAR.meeting.z,1.2],['bar service',RESORT_BAR.service.x,RESORT_BAR.service.z,1.2],
  ['west beach',-78,22,1.2],['east beach',78,22,1.2],
 ];
 assert.deepEqual(goals.filter(([,x,z,r])=>was(x,z,r)&&!now(x,z,r)).map(g=>g[0]),[]);
 assert.ok(goals.filter(([,x,z,r])=>now(x,z,r)).length>goals.length*.85,'the grid really explores the island');
 // The walkways squeezed between a bed and its neighbours stay passable.
 for(const[x,z]of[[40,-28],[40,-22],[42,8.5],[42,15],[56.3,-20],[-56.3,-20],[14,-29],[-14,-29]])assert.ok(now(x,z),`walkway ${x},${z}`);
});
test('every bed blocks walking, overlaps no seat and leaves the arrival aisle open',()=>{
 for(const b of RESORT_PLANTERS){
  assert.ok(!free((b.minX+b.maxX)/2,(b.minZ+b.maxZ)/2),'bed is solid');
  for(const s of RESORT_CHAIRS)assert.ok(s.x<b.minX-.9||s.x>b.maxX+.9||s.z<b.minZ-.9||s.z>b.maxZ+.9,'seat inside bed '+s.id);
  assert.ok(b.minX>7.5||b.maxX< -7.5,'centre line stays clear');
 }
});

test('every straight walking route that was open stays open', () => {
 // The long routes walked by server/bots/resort.e2e.ts and resort.load.ts.
 const routes=[
  [[-26,48],[-26,27],[-19.1,27]],[[-24,17],[-23,-7],[-34,-7],[-34,1]],
  [[-34,-7],[-23,-7],[-23,-43],[-34,-43],[-34,-35]],[[-34,-43],[-23,-43],[-23,-29],[23,-29],[23,-43],[34,-43],[34,-35]],
  [[34,-43],[23,-43],[23,-7],[34,-7],[34,1]],[[34,-7],[23,-7],[23,8],[0,8],[0,-10]],[[0,8],[23,8],[23,-39],[0,-39],[0,-52]],
  [[8,46],[8,36],[0,36],[0,46],[8,46]],
 ];
 const open=(w:CollisionWorld,a:number[],b:number[])=>{
  const steps=Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/.1);
  for(let n=0;n<=steps;n++)if(!freeIn(w,a[0]+(b[0]-a[0])*n/steps,a[1]+(b[1]-a[1])*n/steps))return false;
  return true;
 };
 const closed:string[]=[];
 for(const route of routes)for(let i=1;i<route.length;i++)if(open(before,route[i-1],route[i])&&!open(world,route[i-1],route[i]))closed.push(`${route[i-1]} -> ${route[i]}`);
 assert.deepEqual(closed,[]);
});
