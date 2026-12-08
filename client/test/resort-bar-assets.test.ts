import assert from 'node:assert/strict';import test from 'node:test';import {existsSync,readFileSync} from 'node:fs';import {createHash} from 'node:crypto';import {RESORT_BAR_ASSET} from '../src/game/resortBarAsset';import {RESORT_BAR,PLAYER_RADIUS,resolveCircle,zoneGeometry} from '@afterlife/shared';
const path=new URL('../public/resort/licensed/'+RESORT_BAR_ASSET,import.meta.url);
test('permissioned bar keeps one material, shared compressed atlas and two bounded LODs',{skip:!existsSync(path)&&'Prepare the permissioned asset locally; it is deliberately excluded from public Git.'},()=>{
 const b=readFileSync(path),n=b.readUInt32LE(12),g=JSON.parse(b.subarray(20,20+n).toString());assert.ok(b.length<2_500_000);assert.equal(createHash('sha256').update(b).digest('hex').slice(0,12),RESORT_BAR_ASSET.match(/-([a-f0-9]+)\.glb$/)![1]);assert.equal(g.materials.length,1);assert.equal(g.images.length,1);assert.equal(g.images[0].mimeType,'image/webp');assert.ok(!g.materials[0].doubleSided,'preserve the source interior cutaway instead of closing it with opaque reverse faces');
 const counts=g.meshes.map((m:any)=>m.primitives.reduce((n:number,p:any)=>n+g.accessors[p.indices].count/3,0));assert.equal(counts.length,2);assert.ok(counts.every((c:number)=>c>0&&c<18000));assert.ok(Math.max(...counts)>Math.min(...counts)*1.8);for(const mesh of g.meshes)assert.equal(mesh.primitives.length,1);
});
test('bar front service and both pool-side walkways remain clear at actual player radius',()=>{
 const world=zoneGeometry('sol-resort').collision;
 for(const[x,z]of [[0,-24],[RESORT_BAR.service.x,RESORT_BAR.service.z],[-23,-24],[23,-24],[-23,-39],[23,-39],[0,-41.8]]){const p=resolveCircle(x,z,PLAYER_RADIUS,world);assert.ok(Math.hypot(p.x-x,p.z-z)<1e-6,'blocked '+x+','+z);}
});
