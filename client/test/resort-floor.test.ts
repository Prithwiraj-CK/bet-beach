import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const base=new URL('../public/resort/floor/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('manifest.json',base),'utf8'));

test('floor textures match their hashes and every preset stays within its budget',()=>{
 assert.equal(manifest.license,'CC0-1.0');
 const limit={low:{size:512,bytes:150_000},medium:{size:1024,bytes:600_000},high:{size:2048,bytes:1_400_000}} as const;
 for(const set of Object.values(manifest.sets) as {source:string}[])assert.match(set.source,/^https:\/\/polyhaven\.com\/a\//);
 for(const[tier,{size,bytes}]of Object.entries(limit)){
  let total=0;
  for(const set of Object.values(manifest.sets) as {tiers:Record<string,Record<string,{file:string;size:number;bytes:number}>>}[]){
   for(const map of ['albedo','normal','arm']){
    const entry=set.tiers[tier][map],data=readFileSync(new URL(entry.file,base));
    assert.equal(data.length,entry.bytes);assert.equal(data.toString('ascii',8,12),'WEBP');
    assert.ok(entry.file.includes(createHash('sha256').update(data).digest('hex').slice(0,10)),entry.file);
    assert.ok(entry.size<=size);total+=data.length;
   }
  }
  assert.ok(total<bytes,tier+' '+total);
 }
});
