import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {RESORT_COLLIDERS} from '@afterlife/shared';
import {plantPlacements} from '../src/game/resortPlantPlacements';

const base=new URL('../public/resort/plants/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',base),'utf8'));

/** Vertex positions of every mesh in one plant file. */
function meshes(file:string){
 const data=readFileSync(new URL(file,base)),length=data.readUInt32LE(12);
 const gltf=JSON.parse(data.subarray(20,20+length).toString()),binary=data.subarray(28+length);
 const out=new Map<string,Float32Array>();
 for(const mesh of gltf.meshes){
  const a=gltf.accessors[mesh.primitives[0].attributes.POSITION],view=gltf.bufferViews[a.bufferView];
  const values=new Float32Array(a.count*3);
  for(let i=0;i<values.length;i++)values[i]=binary.readFloatLE(view.byteOffset+i*4);
  out.set(mesh.name,values);
 }
 return out;
}

test('plant files keep their credit and match their hashes',()=>{
 let bytes=0;
 for(const[name,plant]of Object.entries(manifest.plants) as [string,{file:string;sha256:string;bytes:number;license:string;author:string;source:string}][]){
  const data=readFileSync(new URL(plant.file,base));bytes+=data.length;
  assert.equal(createHash('sha256').update(data).digest('hex'),plant.sha256,name);assert.equal(data.length,plant.bytes);
  assert.match(plant.license,/^(CC BY 4\.0|CC0 1\.0)$/);assert.ok(plant.author&&plant.source.startsWith('https://'));
  if(plant.license==='CC BY 4.0')assert.match(readFileSync(new URL('../../ASSETS.md',import.meta.url),'utf8'),new RegExp(plant.source.replace(/[/.]/g,'\\$&')));
 }
 assert.ok(bytes<2_000_000,String(bytes));
});

test('every low part of a plant stays inside an existing solid',()=>{
 const files=new Map(Object.entries(manifest.plants).map(([name,p])=>[name,meshes((p as {file:string}).file)]));
 for(const tier of ['low','medium','high'] as const){
  let triangles=0;
  for(const p of plantPlacements(tier)){
   // Low draws only date palms in detail.
   const version=tier==='low'&&p.plant!=='date'?'far':'near';
   const names=p.plant==='royal'||p.plant==='date'?['foliage','trunk']:['ab'[p.variant]];
   const min=[1e9,1e9],max=[-1e9,-1e9],cos=Math.cos(p.yaw),sin=Math.sin(p.yaw);
   for(const name of names){
    const stats=manifest.plants[p.plant].meshes[`${version}_${name}`];if(!stats)continue;
    triangles+=stats.triangles;
    const v=files.get(p.plant)!.get(`${version}_${name}`)!;
    for(let i=0;i<v.length;i+=3){
     if(p.y+v[i+1]*p.scale>2.4)continue;
     const x=p.x+(v[i]*cos+v[i+2]*sin)*p.scale,z=p.z+(v[i+2]*cos-v[i]*sin)*p.scale;
     min[0]=Math.min(min[0],x);min[1]=Math.min(min[1],z);max[0]=Math.max(max[0],x);max[1]=Math.max(max[1],z);
    }
   }
   if(max[0]<min[0]||max[0]<-62||min[0]>62||max[1]<-66||min[1]>58)continue;
   assert.ok(RESORT_COLLIDERS.some(b=>min[0]>=b.minX-.35&&max[0]<=b.maxX+.35&&min[1]>=b.minZ-.35&&max[1]<=b.maxZ+.35),
    `walk-through ${tier} ${p.plant} at ${p.x.toFixed(1)},${p.z.toFixed(1)}: x ${min[0].toFixed(2)}..${max[0].toFixed(2)} z ${min[1].toFixed(2)}..${max[1].toFixed(2)}`);
  }
  console.log(`plants ${tier}: ${plantPlacements(tier).length} placed, ${triangles} triangles if all drew at once`);
 }
});
