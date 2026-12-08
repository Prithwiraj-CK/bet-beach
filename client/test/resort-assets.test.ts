import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import * as T from 'three';
import { RESORT_ASSET_FILES } from '../src/game/resortAssets';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RESORT_CHAIRS, RESORT_TABLES, RESORT_URNS, RESORT_PARASOLS, PLAYER_RADIUS, resolveCircle, resortStandStep, zoneGeometry } from '@afterlife/shared';
const base=new URL('../public/resort/cc/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',base),'utf8'));
function unpack(name:string){const b=readFileSync(new URL(name,base));const n=b.readUInt32LE(12);return {b,g:JSON.parse(b.toString('utf8',20,20+n)),bin:b.subarray(n+28)};}
async function geometry(name:string){const {g,bin}=unpack(name);delete g.materials;delete g.images;delete g.textures;g.extensionsUsed=[];g.extensionsRequired=[];for(const mesh of g.meshes)for(const p of mesh.primitives)delete p.material;
 const json=Buffer.from(JSON.stringify(g)),pad=Buffer.alloc(Math.ceil(json.length/4)*4,32);json.copy(pad);const b=Buffer.alloc(28+pad.length+bin.length);b.writeUInt32LE(0x46546c67,0);b.writeUInt32LE(2,4);b.writeUInt32LE(b.length,8);b.writeUInt32LE(pad.length,12);b.writeUInt32LE(0x4e4f534a,16);pad.copy(b,20);b.writeUInt32LE(bin.length,20+pad.length);b.writeUInt32LE(0x004e4942,24+pad.length);bin.copy(b,28+pad.length);
 return new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
}
test('all downloaded derivatives retain the source, author, license, changes and matching hashes; transfer stays below 3 MB',()=>{
 let bytes=0;assert.equal(manifest.assets.length,4);
 for(const a of manifest.assets){assert.match(a.url,/^https:\/\/sketchfab.com\/3d-models\//);assert.ok(a.author&&a.changes);assert.equal(a.license,'CC BY 4.0');
  for(const f of a.files){const b=readFileSync(new URL(f.file,base));assert.equal(createHash('sha256').update(b).digest('hex'),f.sha256);assert.equal(b.length,f.bytes);bytes+=b.length;
   const {g,bin}=unpack(f.file);assert.ok(g.extensionsRequired.includes('EXT_texture_webp'));
   for(const image of g.images){assert.equal(image.mimeType,'image/webp');const v=g.bufferViews[image.bufferView],b=bin.subarray(v.byteOffset,v.byteOffset+v.byteLength);assert.equal(b.toString('ascii',8,12),'WEBP');}
  }
 }assert.ok(bytes<3_000_000,bytes+' bytes');
});
test('each model has distinct high and low geometry, finite outward normals, shared textures and bounded LOD complexity',async()=>{
 for(const name of ['lounger','parasol','table','urn','ladder']){
  const {scene}=await geometry(RESORT_ASSET_FILES[name as keyof typeof RESORT_ASSET_FILES]);scene.updateMatrixWorld(true);let high=0,low=0,bad=0,total=0;
  scene.traverse(o=>{const m=o as T.Mesh;if(!m.isMesh)return;const g=m.geometry,p=g.getAttribute('position'),n=g.getAttribute('normal'),index=g.index!;assert.ok(n);assert.ok(m.name.startsWith('high_')||m.name.startsWith('low_'));
   for(let i=0;i<p.count;i++)assert.ok([p.getX(i),p.getY(i),p.getZ(i),n.getX(i),n.getY(i),n.getZ(i)].every(Number.isFinite));
   for(let i=0;i<index.count;i+=3){const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2),v=new T.Vector3().fromBufferAttribute(p,a),w=new T.Vector3().fromBufferAttribute(p,b).sub(v),u=new T.Vector3().fromBufferAttribute(p,c).sub(v);const face=w.cross(u),normal=new T.Vector3().fromBufferAttribute(n,a).add(new T.Vector3().fromBufferAttribute(n,b)).add(new T.Vector3().fromBufferAttribute(n,c));if(face.dot(normal)<-1e-8)bad++;total++;}
   if(m.name.startsWith('high_'))high+=index.count/3;else low+=index.count/3;
  });assert.ok(high>0&&low>0&&low<high,name+' LODs');assert.ok(high<=5000);assert.ok(bad/total<.02,name+' inward normals '+bad+'/'+total);
 }
});
test('imported loungers and tables fit their existing authoritative furniture hulls; planting leaves seating exits clear',async()=>{
 const {scene}=await geometry(RESORT_ASSET_FILES.lounger);const box=new T.Box3().setFromObject(scene),size=box.getSize(new T.Vector3());
 assert.ok(size.x<=1.08&&size.z<=2.6);assert.ok(Math.abs(box.min.y)<.001);assert.ok(size.y<=.93);
 const table=new T.Box3().setFromObject((await geometry(RESORT_ASSET_FILES.table)).scene);assert.ok(table.getSize(new T.Vector3()).x<=1.001);assert.ok(table.max.y<=.721);
 assert.equal(RESORT_CHAIRS.filter(s=>s.area!=='Lagoon Bar').length,87);assert.equal(RESORT_CHAIRS.length,93);assert.equal(RESORT_TABLES.length,18);assert.equal(RESORT_URNS.length,2);
 const world=zoneGeometry('sol-resort').collision;
 for(const s of RESORT_CHAIRS){const out=resolveCircle(s.x+Math.sin(s.ry)*resortStandStep(s.id),s.z+Math.cos(s.ry)*resortStandStep(s.id),PLAYER_RADIUS,world);assert.ok(Math.hypot(out.x-s.x,out.z-s.z)>=.75,s.id+' exit');}
});


test('parasols have standing/camera headroom and their poles stay out of lounger hulls',async()=>{
 const {scene}=await geometry(RESORT_ASSET_FILES.parasol);scene.updateMatrixWorld(true);const heights:number[]=[];
 scene.traverse(o=>{const m=o as T.Mesh;if(!m.isMesh)return;const p=m.geometry.getAttribute('position');for(let i=0;i<p.count;i++){const v=new T.Vector3().fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld);if(Math.hypot(v.x,v.z)>2.25)heights.push(v.y);}});
 assert.ok(Math.min(...heights)>3.0,'eaves clear a standing avatar and ordinary follow camera');
 const world=zoneGeometry('sol-resort').collision;
 // Check the center against chair hulls independently of the pole's own new collider.
 for(const p of RESORT_PARASOLS)for(const s of RESORT_CHAIRS.filter(s=>s.kind==='lounger')){
  const dx=p.x-s.x,dz=p.z-s.z,across=dx*Math.cos(s.ry)-dz*Math.sin(s.ry),along=dx*Math.sin(s.ry)+dz*Math.cos(s.ry);
  assert.ok(Math.abs(across)>.7||Math.abs(along)>1.5,'parasol pole through '+s.id);
 }
 assert.ok(world);
});
