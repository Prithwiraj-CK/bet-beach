import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {RESORT_COLUMNS,RESORT_PAVILIONS} from '@afterlife/shared';
import {columnGeometry,roofTrim,trimGeometries} from '../src/game/resortBuildingGeometry';
import {resortParts} from '../src/game/resortDesign';

const base=new URL('../public/resort/building/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',base),'utf8'));

test('building textures match their hashes and stay small',()=>{
 let full=0;
 for(const[name,entry]of Object.entries(manifest.files) as [string,{file:string;bytes:number;sha256:string;size:number}][]){
  const data=readFileSync(new URL(entry.file,base));
  assert.equal(data.length,entry.bytes,name);assert.equal(createHash('sha256').update(data).digest('hex'),entry.sha256,name);
  assert.ok(entry.size<=(name.endsWith('low')?512:1024));if(name.endsWith('full'))full+=data.length;
 }
 assert.ok(full<1_500_000,String(full));assert.equal(manifest.license,'CC0-1.0');
});

test('turned columns reach their roof and keep walkers out of nothing new',()=>{
 for(const height of new Set(RESORT_PAVILIONS.map(p=>p.h)))for(const segments of[12,36]){
  const geometry=columnGeometry(height,segments),position=geometry.getAttribute('position');
  let top=0;
  for(let i=0;i<position.count;i++){
   const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
   assert.ok(Number.isFinite(x+y+z));top=Math.max(top,y);
   // Posts collide as 0.48 m squares: nothing at walking height may stick out far past them.
   if(y>.45&&y<2)assert.ok(Math.hypot(x,z)<=.25,'shaft '+Math.hypot(x,z).toFixed(3));
   assert.ok(Math.abs(x)<=.4&&Math.abs(z)<=.4);
  }
  assert.ok(Math.abs(top-height)<1e-4,String(top));geometry.dispose();
 }
 assert.ok(RESORT_COLUMNS.length>0);
});

test('the old box posts are gone only where columns replace them',()=>{
 const posts=(parts:ReturnType<typeof resortParts>)=>parts.filter(p=>p.shape==='cylinder'&&p.mat==='stone'&&p.size[0]===.4).length;
 assert.equal(posts(resortParts(true,true)),0);
 assert.ok(posts(resortParts(true,false))>0,'the plain fallback keeps its posts');
});

test('roof edges are finite, sit above head height and stay within a triangle budget',()=>{
 const places=roofTrim(),geometry=trimGeometries();
 let triangles=0;
 for(const[key,list]of Object.entries(places) as [keyof typeof places,typeof places.caps][]){
  const g=geometry[({caps:'cap',tiles:'tile',gutters:'gutter',rafters:'rafter'} as const)[key]];
  triangles+=list.length*g.index!.count/3;
  for(const p of list){assert.ok([...p.at.toArray(),...p.scale.toArray(),...p.turn.toArray()].every(Number.isFinite),key);assert.ok(p.at.y>3,key+' '+p.at.y);}
 }
 assert.ok(triangles<120_000,String(triangles));
 Object.values(geometry).forEach(g=>g.dispose());
});
