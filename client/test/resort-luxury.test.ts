import test from 'node:test';
import assert from 'node:assert/strict';
import {Euler,Matrix4,Vector3} from 'three';
import {RESORT_COLLIDERS,RESORT_POOLS} from '@afterlife/shared';
import {resortLuxury} from '../src/game/resortLuxury';
import {resortGarden} from '../src/game/resortGarden';
import {resortParts} from '../src/game/resortDesign';
import {resortHospitality} from '../src/game/resortHospitality';
import {resortAccents} from '../src/game/resortAccents';
import type {ResortPart} from '../src/game/resortDesign';

/** World-space bounds of one placed instance, using each shape's local extent. */
function bounds(p:ResortPart){
 // [centre, half extent] of each shape before scaling.
 const [mid,half]=p.shape==='cylinder'||p.shape==='cone'?[[0,0,0],[1,.5,1]]:p.shape==='sphere'||p.shape==='bud'?[[0,0,0],[1,1,1]]:p.shape==='ring'?[[0,0,0],[.518,.518,.018]]:p.shape==='leaf'?[[0,-.95,2.7],[1.3,.95,2.7]]:[[0,0,0],[.5,.5,.5]];
 const turn=new Matrix4().makeRotationFromEuler(new Euler(p.rx,p.ry,p.rz)),min=new Vector3(1e9,1e9,1e9),max=min.clone().negate();
 for(const a of[-1,1])for(const b of[-1,1])for(const c of[-1,1]){
  const v=new Vector3((mid[0]+a*half[0])*p.size[0],(mid[1]+b*half[1])*p.size[1],(mid[2]+c*half[2])*p.size[2]).applyMatrix4(turn).add(new Vector3(...p.at));min.min(v);max.max(v);
 }
 return {min,max};
}

for(const reduced of[false,true])test(`estate detail is finite, batched and never a walk-through obstacle (reduced: ${reduced})`,()=>{
 const parts=[...resortLuxury(reduced),...resortGarden(reduced)];
 assert.ok(parts.length<(reduced?1500:2200),String(parts.length));
 assert.ok(parts.every(p=>[...p.at,...p.size,p.rx,p.ry,p.rz].every(Number.isFinite)&&p.size.every(n=>n>0)));
 const all=[...resortParts(true),...resortAccents(reduced?'low':'high'),...resortHospitality(reduced),...parts];
 assert.ok(new Set(all.map(p=>p.shape+':'+p.mat)).size<=52);
 for(const p of parts){
  const {min,max}=bounds(p),where=`${p.shape}:${p.mat} at ${p.at.map(n=>n.toFixed(2))}`;
  // Flat floor work may be walked over, but must not span open water. A ring only
  // occupies its band, so its bounding square is not a meaningful test.
  if(max.y<.1){
   if(p.shape!=='ring')for(const pool of RESORT_POOLS)assert.ok(max.x<=pool.minX+.001||min.x>=pool.maxX-.001||max.z<=pool.minZ+.001||min.z>=pool.maxZ-.001,'bridges water: '+where);
   continue;
  }
  // Anything at body height inside the walkable island stays on an existing solid.
  if(min.y>2.4||max.x< -62||min.x>62||max.z< -66||min.z>58)continue;
  assert.ok(RESORT_COLLIDERS.some(b=>min.x>=b.minX-.35&&max.x<=b.maxX+.35&&min.z>=b.minZ-.35&&max.z<=b.maxZ+.35),'walk-through: '+where);
 }
});

test('modelled chairs keep every low point inside an existing solid',async()=>{
 const models=await import('../src/game/resortModelGeometry');
 const {resortPlacements}=await import('../src/game/resortPlacements');
 for(const reduced of[false,true]){
  const geometry={chair:models.chairFrame(),cushion:models.chairCushions(reduced)};
  let triangles=0;
  for(const[kind,places]of Object.entries(resortPlacements())){
   const position=geometry[kind as keyof typeof geometry].getAttribute('position'),index=geometry[kind as keyof typeof geometry].index;
   assert.ok(Array.from(position.array).every(Number.isFinite),kind);
   triangles+=places.length*(index?index.count:position.count)/3;
   for(const p of places){
    const turn=new Matrix4().makeRotationY(p.yaw),min=new Vector3(1e9,1e9,1e9),max=min.clone().negate(),v=new Vector3();
    for(let i=0;i<position.count;i++){
     v.fromBufferAttribute(position,i).multiply(new Vector3(...p.scale)).applyMatrix4(turn).add(new Vector3(p.x,p.y,p.z));
     if(v.y<2.4){min.min(v);max.max(v);}
    }
    if(max.x<min.x||max.x< -62||min.x>62||max.z< -66||min.z>58)continue;
    assert.ok(RESORT_COLLIDERS.some(b=>min.x>=b.minX-.35&&max.x<=b.maxX+.35&&min.z>=b.minZ-.35&&max.z<=b.maxZ+.35),`walk-through ${kind} at ${p.x},${p.z}: x ${min.x.toFixed(2)}..${max.x.toFixed(2)} z ${min.z.toFixed(2)}..${max.z.toFixed(2)}`);
   }
  }
  assert.ok(triangles<(reduced?170_000:480_000),`${triangles} triangles`);
  console.log(`models ${reduced?'low':'full'}: ${Math.round(triangles)} triangles`);
  Object.values(geometry).forEach(g=>g.dispose());
 }
});

test('scanned planting stays inside solids and keeps a bounded budget',async()=>{
 const {floraPlacements}=await import('../src/game/resortFloraPlacements');
 const {readFileSync}=await import('node:fs');
 const manifest=JSON.parse(readFileSync(new URL('../public/resort/real/manifest.json',import.meta.url),'utf8'));
 let triangles=0;
 for(const p of floraPlacements()){
  const meshes=Object.values(manifest.models[p.model].meshes) as {min:number[];max:number[];triangles:number}[];
  // Pots and lanterns are drawn from all their parts; plants from one variant.
  const used=p.model==='pot'||p.model==='lantern'?meshes:[meshes[p.variant%meshes.length]];
  for(const m of used){
   triangles+=m.triangles;
   const turn=new Matrix4().makeRotationY(p.yaw),min=new Vector3(1e9,1e9,1e9),max=min.clone().negate();
   for(const x of[m.min[0],m.max[0]])for(const z of[m.min[2],m.max[2]]){
    const v=new Vector3(x*p.scale[0],0,z*p.scale[2]).applyMatrix4(turn).add(new Vector3(p.x,0,p.z));min.min(v);max.max(v);
   }
   // Lantern doors and handles are authored offset from the body; check the body.
   if(p.model==='lantern'&&m!==meshes[0])continue;
   assert.ok(RESORT_COLLIDERS.some(b=>min.x>=b.minX-.35&&max.x<=b.maxX+.35&&min.z>=b.minZ-.35&&max.z<=b.maxZ+.35),`walk-through ${p.model} at ${p.x},${p.z}: x ${min.x.toFixed(2)}..${max.x.toFixed(2)} z ${min.z.toFixed(2)}..${max.z.toFixed(2)}`);
  }
 }
 console.log(`flora: ${floraPlacements().length} plants, ${Math.round(triangles)} triangles before distance culling`);
 assert.ok(triangles<780_000,String(triangles));
});
