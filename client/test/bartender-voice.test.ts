import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {BAR_VOICES} from '@afterlife/shared';
test('every server-approved bartender line matches an attributed, hashed static audio asset',()=>{
 const root=new URL('../src/audio/residents/lagoon/',import.meta.url),manifest=JSON.parse(readFileSync(new URL('manifest.json',root),'utf8'));
 assert.equal(manifest.synthetic,true);assert.equal(manifest.provider,'ElevenLabs');assert.equal(manifest.lines.length,8);
 assert.deepEqual(manifest.lines.map((r:{id:string})=>r.id).sort(),Object.keys(BAR_VOICES).sort());
 for(const line of manifest.lines){assert.equal(line.text,BAR_VOICES[line.id as keyof typeof BAR_VOICES]);const bytes=readFileSync(new URL(line.file,root));assert.ok(bytes.length>10000&&bytes.length<100000);assert.equal(createHash('sha256').update(bytes).digest('hex'),line.sha256);}
});
