import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import * as T from 'three';
import {loadResortSurfaces} from '../src/game/resortSurfaces';
import type {ResortMaterial} from '../src/game/resortDesign';
import {resortParts} from '../src/game/resortDesign';
import {resortAccents} from '../src/game/resortAccents';

test('architectural trim stays in existing batches and keeps the Low structural budget unchanged',()=>{
 const before=resortParts(true),batches=new Set(before.map(p=>p.shape+':'+p.mat));
 assert.equal(resortAccents('low').length,0);
 for(const tier of ['medium','high','ultra'] as const){
  const additions=resortAccents(tier);assert.ok(additions.length>0&&additions.length<250);
  for(const p of additions){assert.ok(batches.has(p.shape+':'+p.mat),'extra material batch');assert.ok([...p.at,...p.size].every(Number.isFinite));assert.ok(p.size.every(n=>n>0));}
 }
});

test('resort finishes keep their CC0 source record and bounded transfer/mip allocation',()=>{
 const root=new URL('../public/resort/surfaces/',import.meta.url);
 const m=JSON.parse(readFileSync(new URL('manifest.json',root),'utf8'));
 assert.equal(m.source.license,'CC0-1.0');
 let bytes=0,gpu=0;
 for(const a of m.assets){
  const b=readFileSync(new URL(a.file,root));assert.equal(b.toString('ascii',8,12),'WEBP');
  assert.equal(b.length,a.bytes);assert.equal(createHash('sha256').update(b).digest('hex'),a.sha256);
  assert.ok(a.width<=512&&a.height<=512);bytes+=b.length;gpu+=a.width*a.height*4*4/3;
 }
 assert.equal(m.assets.length,8);assert.equal(m.totalBytes,bytes);assert.ok(bytes<40_000);assert.ok(gpu<6*1024**2);
});

const keys:ResortMaterial[]=['stone','teak','green','sand','gold','ink','leaf','linen','blue','ceramic','glass','velvet','lamp'];
const makeBase=()=>Object.fromEntries(keys.map(k=>[k,new T.MeshStandardMaterial()])) as Record<ResortMaterial,T.MeshStandardMaterial>;
test('Low avoids all normal/surface downloads; full finishes own and dispose only their loaded resources',async t=>{
 const paths:string[]=[],disposed:T.Texture[]=[];
 t.mock.method(T.TextureLoader.prototype,'loadAsync',async(path:string)=>{
  paths.push(path);const texture=new T.Texture();texture.addEventListener('dispose',()=>disposed.push(texture));return texture;
 });
 const base=makeBase();let baseDisposed=0;for(const m of Object.values(base))m.addEventListener('dispose',()=>baseDisposed++);
 const low=await loadResortSurfaces(base,false,'/');
 assert.equal(paths.length,4);assert.ok(paths.every(p=>p.endsWith('albedo.webp')));assert.equal(low.materials.stone.normalMap,null);
 assert.equal(low.materials.stone.map!.colorSpace,T.SRGBColorSpace);low.dispose();assert.equal(disposed.length,4);assert.equal(baseDisposed,0);
 paths.length=0;
 const full=await loadResortSurfaces(base,true,'/');
 assert.equal(paths.length,11);assert.ok(full.materials.stone.normalMap);assert.equal(full.materials.stone.normalMap.colorSpace,T.NoColorSpace);
 full.dispose();assert.equal(disposed.length,15);assert.equal(new Set(disposed).size,15);assert.equal(baseDisposed,0);
 Object.values(base).forEach(m=>m.dispose());
});
test('a failed surface download releases successful uploads and preserves fallback materials',async t=>{
 let disposed=0;
 t.mock.method(T.TextureLoader.prototype,'loadAsync',async(path:string)=>{
  if(path.includes('linen-albedo'))throw Error('offline');
  const texture=new T.Texture();texture.addEventListener('dispose',()=>disposed++);return texture;
 });
 const base=makeBase();await assert.rejects(loadResortSurfaces(base,false,'/'),/original finishes retained/);
 assert.equal(disposed,3);assert.ok(Object.values(base).every(m=>m.map===null));Object.values(base).forEach(m=>m.dispose());
});
