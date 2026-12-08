import assert from 'node:assert/strict';
import test from 'node:test';
import {AnimationMixer,Vector3} from 'three';
import {Anim,Flag,randomAppearance} from '@afterlife/shared';
import {clips,ANIM_LOOPS} from '../src/game/avatar/clips';
import {buildRig} from '../src/game/avatar/rig';
import {animOf,local,remotes} from '../src/game/state';

test('the cuddle loop closes smoothly and keeps both feet planted',()=>{
 for(const anim of [Anim.Cuddle,Anim.CuddlePeer]) {
 const clip=clips()[anim];assert.equal(ANIM_LOOPS[anim],true);
 for(const track of clip.tracks){const n=track.getValueSize();for(let i=0;i<n;i++){assert.ok(Number.isFinite(track.values[i]));assert.ok(Math.abs(track.values[i]-track.values[track.values.length-n+i])<1e-5,track.name);}}
 const rig=buildRig({...randomAppearance(),height:1,build:.5});const mixer=new AnimationMixer(rig.root);mixer.clipAction(clip).play();
 const positions=new Map<string,Vector3>();
 for(let t=0;t<=clip.duration;t+=.1){mixer.setTime(t);rig.root.updateMatrixWorld(true);for(const side of ['left','right'] as const){const p=rig.bones[`${side}Foot`].getWorldPosition(new Vector3());if(!positions.has(side))positions.set(side,p);assert.ok(p.distanceTo(positions.get(side)!)<1e-6);}}
 rig.dispose();
 }
});
test('legacy-safe cuddle snapshots select the new animation for local and remote players',()=>{
 const before=local.last;
 try{
  local.last=[1,0,0,0,Anim.Hug,Flag.Locked|Flag.Cuddling|Flag.CuddleInitiator,0,2,10];
  assert.equal(animOf(1,1).anim,Anim.Cuddle);
  remotes.set(2,{id:2,buffer:[],anim:Anim.Hug,animStart:10,flags:Flag.Locked|Flag.Cuddling,partner:1,rx:0,rz:.5,rry:Math.PI,rlevel:0});
  assert.equal(animOf(2,1).anim,Anim.CuddlePeer);
 }finally{local.last=before;remotes.delete(2);}
});
