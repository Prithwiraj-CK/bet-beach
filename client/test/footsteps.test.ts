import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { AnimationMixer, AnimationClip, QuaternionKeyframeTrack, VectorKeyframeTrack, Vector3 } from 'three';
import { Anim, randomAppearance } from '@afterlife/shared';
import motion from '../src/game/avatar/motionLibrary.json';
import { clips } from '../src/game/avatar/clips';
import { buildRig } from '../src/game/avatar/rig';
import { footContacts } from '../src/game/avatar/footContacts';
import { FootstepClock, footstepSlices, onFootstep, playFootstep } from '../src/audio/footsteps';

function sourceClip(name:'walk'|'run') {
  const source=motion[name];
  return new AnimationClip(name,source.times.at(-1),[
    ...Object.entries(source.rotations).map(([bone,values])=>new QuaternionKeyframeTrack(bone+'.quaternion',source.times,values)),
    new VectorKeyframeTrack('hips.position',source.times,source.positions),
  ]);
}

test('walk/run sound follows actual clip contacts at several playback speeds and frame rates',()=>{
  const rig=buildRig({...randomAppearance(),height:1,build:.5});
  const original=rig.bones.hips.position.clone();
  for(const clip of [sourceClip('walk'),sourceClip('run'),clips()[Anim.Walk],clips()[Anim.Run],clips()[Anim.CrouchWalk]]) {
    const contacts=footContacts(rig,clip);
    assert.equal(contacts.length,2);
    const separation=(contacts[1].phase-contacts[0].phase+1)%1;
    assert.ok(separation>.35&&separation<.65,clip.name+': '+JSON.stringify(contacts));
    assert.ok(rig.bones.hips.position.equals(original),'calibration must not animate the visible rig');
    for(const fps of [30,60,120]) for(const rate of [.6,1,1.35]) {
      const clock=new FootstepClock(), mixer=new AnimationMixer(rig.root),action=mixer.clipAction(clip);
      action.timeScale=rate; action.play();
      let count=0,previous=0;
      clock.update(Anim.Walk,0,contacts,0,1/fps,true);
      for(let frame=1;frame<=fps*10;frame++) {
        mixer.update(1/fps);
        const phase=action.time/clip.duration;
        const feet=clock.update(Anim.Walk,phase,contacts,0,1/fps,true);
        for(const foot of feet) {
          const marker=contacts.find(c=>c.foot===foot)!;
          const delta=(phase-marker.phase+1)%1;
          const error=(delta>.999999 ? 0 : delta)*clip.duration/rate;
          assert.ok(error<=1/fps+1e-6,`${clip.name}: contact delayed ${error}s`);
          count++;
        }
        previous=phase;
      }
      const expected=10*rate/clip.duration*2;
      assert.ok(Math.abs(count-expected)<=2,`${clip.name}: ${count} vs ${expected}`);
      assert.ok(previous>=0&&previous<1);
      mixer.stopAllAction(); mixer.uncacheRoot(rig.root);
    }
  }
  rig.dispose();
});

test('stop, walls, jumping, hidden tabs, teleport and gait changes never produce delayed catch-up steps',()=>{
  const contacts=[{foot:'left' as const,phase:.2},{foot:'right' as const,phase:.7}], clock=new FootstepClock();
  assert.deepEqual(clock.update(1,.1,contacts,0,.016,true),[]);
  assert.deepEqual(clock.update(1,.21,contacts,0,.016,true),['left']);
  assert.deepEqual(clock.update(1,.71,contacts,0,.016,false),[]); // no displacement / non-gait / hidden
  assert.deepEqual(clock.update(1,.72,contacts,0,.016,true),[]);
  assert.deepEqual(clock.update(1,.21,contacts,1,.016,true),[]); // changed zone / teleport
  assert.deepEqual(clock.update(2,.71,contacts,1,.016,true),[]); // walk -> run
  assert.deepEqual(clock.update(2,.21,contacts,1,2,true),[]); // stalled/background frame
  assert.deepEqual(clock.update(2,.25,contacts,1,.016,true),[]);
});

test('audio subscribers stop immediately on teardown, without polling or queued playback',()=>{
  let count=0;
  const stop=onFootstep(()=>count++);
  playFootstep({foot:'left',running:false,crouched:false});
  stop();
  playFootstep({foot:'right',running:true,crouched:false});
  assert.equal(count,1);
});

test('the shipped sound bank trims leading silence from all eight takes without spilling into neighbours',()=>{
  const wav=readFileSync(new URL('../src/audio/samples/steps.wav',import.meta.url));
  assert.equal(wav.toString('ascii',0,4),'RIFF');
  let offset=12, rate=0, data:Buffer|undefined;
  while(offset+8<=wav.length) {
    const name=wav.toString('ascii',offset,offset+4),size=wav.readUInt32LE(offset+4),start=offset+8;
    if(name==='fmt ') {assert.equal(wav.readUInt16LE(start),1);assert.equal(wav.readUInt16LE(start+2),1);assert.equal(wav.readUInt16LE(start+14),16);rate=wav.readUInt32LE(start+4);}
    if(name==='data')data=wav.subarray(start,start+size);
    offset=start+size+(size%2);
  }
  assert.ok(data&&rate);
  const samples=Float32Array.from({length:data.length/2},(_,i)=>data!.readInt16LE(i*2)/32768);
  const slices=footstepSlices(samples,rate);
  slices.forEach((slice,take)=>{
    const start=Math.round(slice.offset*rate),end=Math.round((slice.offset+slice.duration)*rate);
    assert.ok(slice.offset>take*.24+.005,'the existing samples have measurable leading silence');
    assert.ok(Math.abs(end/rate-(take+1)*.24)<1/rate);
    let peak=0;for(let i=start;i<end;i++)peak=Math.max(peak,Math.abs(samples[i]));
    const audible=samples.subarray(start,end).findIndex(v=>Math.abs(v)>=peak*.08)/rate;
    assert.ok(audible<=.0021,`take ${take}: ${audible}s after trim`);
  });
});


test('calibrated contacts occur as the actual animated foot enters its lowest stance window',()=>{
  const rig=buildRig({...randomAppearance(),height:1,build:.5}),point=new Vector3();
  for(const clip of [sourceClip('walk'),sourceClip('run'),clips()[Anim.Walk],clips()[Anim.Run],clips()[Anim.CrouchWalk]]) {
    const contacts=footContacts(rig,clip),mixer=new AnimationMixer(rig.root);
    mixer.clipAction(clip).play();
    const heights={left:[] as number[],right:[] as number[]};
    for(let frame=0;frame<120;frame++) {
      mixer.setTime(frame/120*clip.duration);rig.root.updateMatrixWorld(true);
      for(const side of ['left','right'] as const) heights[side].push(rig.bones[`${side}Foot`].getWorldPosition(point).y);
    }
    for(const contact of contacts) {
      const values=heights[contact.foot],frame=Math.round(contact.phase*120);
      const threshold=Math.min(...values)+(Math.max(...values)-Math.min(...values))*.12;
      assert.ok(values[frame]<=threshold+1e-6,clip.name+' '+contact.foot+' must be landing');
      assert.ok(values[(frame+119)%120]>threshold-1e-6,clip.name+' '+contact.foot+' must enter stance, not lift off');
    }
    mixer.stopAllAction();mixer.uncacheRoot(rig.root);
  }
  rig.dispose();
});
