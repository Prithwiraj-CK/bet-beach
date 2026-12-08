import test from 'node:test';
import assert from 'node:assert/strict';
import {AnimationClip,Euler,Quaternion,QuaternionKeyframeTrack} from 'three';
import {amplifyClip} from '../src/game/avatar/resortGait';

const swing=(angle:number)=>new Quaternion().setFromEuler(new Euler(angle,0,0)).toArray();
test('amplifying a gait widens the listed joints about their average and leaves others alone',()=>{
 const times=[0,.5,1];
 const clip=new AnimationClip('walk',1,[new QuaternionKeyframeTrack('leftUpperLeg.quaternion',times,[...swing(.1),...swing(.5),...swing(.3)]),new QuaternionKeyframeTrack('head.quaternion',times,[...swing(.1),...swing(.5),...swing(.3)])]);
 const out=amplifyClip(clip,{leftUpperLeg:1.5});
 const angle=(track:number,key:number)=>2*Math.atan2(out.tracks[track].values[key*4],out.tracks[track].values[key*4+3]);
 assert.ok(Math.abs(angle(0,0)-0)<.002,String(angle(0,0)));assert.ok(Math.abs(angle(0,1)-.6)<.002);assert.ok(Math.abs(angle(0,2)-.3)<.002);
 assert.ok(Math.abs(angle(1,1)-.5)<.002);assert.equal(out.duration,1);
 assert.ok(Math.abs(clip.tracks[0].values[4]-swing(.5)[0])<1e-6,'source clip unchanged');
});
