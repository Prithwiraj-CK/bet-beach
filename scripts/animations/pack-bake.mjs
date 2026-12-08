// Encode genuine Unity samples as animation-only glTF 2.0. Never reads .anim
// muscle values as Euler angles. A missing/invalid bake is a hard error.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

export function packBake(bake, targetBytes) {
  if (createHash('sha256').update(targetBytes).digest('hex') !== bake.targetSha256) throw Error('Target avatar changed; rebake required');
  if (!bake.unityVersion || !bake.clipSha256 || !(bake.duration>0) || !(bake.sampleRate>0) || !bake.frames?.length) throw Error('Missing real Unity samples/provenance');
  const frames=bake.frames, times=frames.map(f=>f.time), rest=frames[0].nodes;
  if (times[0]!==0 || Math.abs(times.at(-1)-bake.duration)>1e-6 || times.some((t,i)=>!Number.isFinite(t)||(i>0&&t<=times[i-1]))) throw Error('Invalid sample times');
  if (frames.length!==Math.round(bake.duration*bake.sampleRate)+1) throw Error('Missing source-rate samples');
  const names=new Set();
  for (let i=0;i<rest.length;i++) {
    const n=rest[i];
    if (!n.name || names.has(n.name) || n.parent>=rest.length || n.parent===i || n.parent< -1) throw Error('Invalid node hierarchy');
    names.add(n.name);
    const ancestors=new Set([i]); let p=n.parent;
    while(p>=0){if(ancestors.has(p))throw Error('Cyclic hierarchy');ancestors.add(p);p=rest[p].parent;}
  }
  const chunks=[], views=[], accessors=[];
  let length=0;
  function floats(values, type, width) {
    if (!values.every(Number.isFinite) || values.length%width) throw Error('Non-finite or incomplete track');
    const buffer=Buffer.alloc(values.length*4); values.forEach((v,i)=>buffer.writeFloatLE(v,i*4));
    const view=views.length; views.push({buffer:0,byteOffset:length,byteLength:buffer.length}); chunks.push(buffer);length+=buffer.length;
    const a={bufferView:view,componentType:5126,count:values.length/width,type};
    if(type==='SCALAR'){a.min=[Math.min(...values)];a.max=[Math.max(...values)];}
    accessors.push(a);return accessors.length-1;
  }
  const input=floats(times,'SCALAR',1), channels=[],samplers=[];
  const reflectPos=a=>[-a[0],a[1],a[2]];
  const reflectRot=a=>[a[0],-a[1],-a[2],a[3]];
  const nodes=rest.map((n,i)=>({name:n.name,translation:reflectPos(n.position),rotation:reflectRot(n.rotation),scale:n.scale,
    children:rest.flatMap((r,j)=>r.parent===i?[j]:[])}));
  for(let node=0;node<rest.length;node++) {
    for(const [field,path,type,width,convert] of [
      ['position','translation','VEC3',3,reflectPos], ['rotation','rotation','VEC4',4,reflectRot], ['scale','scale','VEC3',3,a=>a],
    ]) {
      let previous;
      const values=frames.flatMap(f=>{
        const n=f.nodes[node];
        if (!n || n.name!==rest[node].name || n.parent!==rest[node].parent || n[field]?.length!==width) throw Error('Bake topology changed between frames');
        let value=convert(n[field]);
        if(field==='rotation'){
          const norm=Math.hypot(...value);if(Math.abs(norm-1)>.002)throw Error('Non-unit quaternion');
          value=value.map(x=>x/norm);
          if(previous&&previous.reduce((sum,x,i)=>sum+x*value[i],0)<0)value=value.map(x=>-x);
          previous=value;
        }
        return value;
      });
      samplers.push({input,output:floats(values,type,width),interpolation:'LINEAR'});
      channels.push({sampler:samplers.length-1,target:{node,path}});
    }
  }
  const bin=Buffer.concat(chunks);
  const doc={asset:{version:'2.0',generator:'AFTERLIFE Unity humanoid bake'},scene:0,scenes:[{nodes:rest.flatMap((n,i)=>n.parent<0?[i]:[])}],nodes,
    buffers:[{byteLength:bin.length}],bufferViews:views,accessors,
    animations:[{name:bake.clipName,samplers,channels,extras:{target:bake.target,targetSha256:bake.targetSha256,sourceSha256:bake.clipSha256,unityVersion:bake.unityVersion,
      sampleRate:bake.sampleRate,duration:bake.duration,status:'baked-unverified'}}]};
  const json=Buffer.from(JSON.stringify(doc));const padded=Buffer.alloc(Math.ceil(json.length/4)*4,0x20);json.copy(padded);
  const output=Buffer.alloc(12+8+padded.length+8+bin.length);
  output.writeUInt32LE(0x46546c67,0);output.writeUInt32LE(2,4);output.writeUInt32LE(output.length,8);
  output.writeUInt32LE(padded.length,12);output.writeUInt32LE(0x4e4f534a,16);padded.copy(output,20);
  const offset=20+padded.length;output.writeUInt32LE(bin.length,offset);output.writeUInt32LE(0x004e4942,offset+4);bin.copy(output,offset+8);
  return output;
}

if(process.argv[1]&&resolve(process.argv[1])===import.meta.filename){
  const [source,target,out]=process.argv.slice(2);
  if(!source||!target||!out)throw Error('Usage: node scripts/animations/pack-bake.mjs UNITY_BAKE_JSON ORIGINAL_TARGET_GLB OUTPUT_GLB');
  const bake=JSON.parse(readFileSync(source,'utf8'));
  const manifest=JSON.parse(readFileSync('client/public/animations/manifest.json','utf8'));
  const spec=manifest.clips.find(c=>c.name===bake.clipName);
  if(!spec || spec.sourceSha256!==bake.clipSha256 || Math.abs(spec.duration-bake.duration)>1e-6 || spec.sampleRate!==bake.sampleRate)throw Error('Bake does not match inspected original clip');
  writeFileSync(out,packBake(bake,readFileSync(target)));
  console.log('Wrote animation-only GLB. This is baked-unverified until actual-rig playback and visual review pass.');
}
