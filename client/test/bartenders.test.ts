import assert from 'node:assert/strict';import test from 'node:test';import {readFileSync,statSync} from 'node:fs';
import {residentsIn,RESORT_BAR,Anim,resolveCircle,zoneGeometry,PLAYER_RADIUS} from '@afterlife/shared';import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';import {AnimationMixer,SkinnedMesh,Vector3,LoopOnce} from 'three';
import {clips} from '../src/game/avatar/clips';import {BONES} from '../src/game/avatar/rig';
// @ts-expect-error CPU-only source decoder is an ESM authoring helper.
import {decodeTarget} from '../../scripts/animations/decode-target.mjs';

test('only the Lagoon bartender remains, with the original bounded skinned high/low asset',()=>{
 const people=residentsIn('sol-resort');assert.ok(people.some(p=>p.id===RESORT_BAR.bartenderId));
 const staff=people.filter(p=>p.rigAsset);assert.equal(staff.length,1);assert.equal(people.length,1);assert.equal(staff[0].rigAsset,'bartender-woman');assert.equal(new Set(people.map(p=>p.id)).size,people.length);
 for(const p of staff)for(const low of[false,true]){
  const resolved=resolveCircle(p.x,p.z,PLAYER_RADIUS,zoneGeometry('sol-resort').collision);assert.ok(Math.hypot(p.x-resolved.x,p.z-resolved.z)<1e-6,'staff must clear the actual furniture');assert.equal(p.uniform,'bartender');assert.ok(Math.hypot(p.x-RESORT_BAR.service.x,p.z-RESORT_BAR.service.z)<6);
  const path=new URL('../public/avatars/'+p.rigAsset+(low?'-low':'')+'.glb',import.meta.url);assert.ok(statSync(path).size<1_600_000);
  const b=readFileSync(path),n=b.readUInt32LE(12),g=JSON.parse(b.subarray(20,20+n).toString());
  assert.equal(g.skins.length,1);for(const bone of BONES)assert.ok(g.nodes.some((n:any)=>n.name===bone));
  const triangles=g.meshes.reduce((n:number,m:any)=>n+m.primitives.reduce((v:number,p:any)=>v+g.accessors[p.indices].count/3,0),0);assert.ok(triangles<=(low?10010:20010));assert.equal(g.materials.length,1);
 }
});

test('actual fitted bodies remain finite and at human scale through production idle and serving poses',async()=>{
 (globalThis as any).window={location:{search:''}};const {createRig}=await import('../src/game/avatar/realisticRig');const library=clips();
 for(const p of residentsIn('sol-resort').filter(p=>p.rigAsset))for(const low of[false,true]){
  const path=new URL('../public/avatars/'+p.rigAsset+(low?'-low':'')+'.glb',import.meta.url).pathname;
  const {bytes}=await decodeTarget(path,{withoutTextures:true});const gltf=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  const rig=createRig(gltf.scene,{clips:library,hold:{left:library[Anim.Idle],right:library[Anim.Idle]}},p.appearance,undefined,false,p.rigAsset!);assert.ok(rig.update,'must use the supplied skinned model');
  const skins:SkinnedMesh[]=[];rig.root.traverse(o=>{if(o instanceof SkinnedMesh)skins.push(o);});assert.ok(skins.length);
  const mixer=new AnimationMixer(rig.root);let movement=0,previous:number[]|undefined;
  for(const anim of[Anim.Idle,Anim.ServeDrink]){
   mixer.stopAllAction();mixer.clipAction(library[anim]).play();
   for(let frame=0;frame<45;frame++){
    mixer.setTime(frame/15);rig.update!(1/15,0);rig.root.updateMatrixWorld(true);const points:number[]=[];
    for(const skin of skins){skin.skeleton.update();const a=skin.geometry.getAttribute('position');for(let i=0;i<a.count;i+=Math.max(1,Math.floor(a.count/200))){const v=skin.getVertexPosition(i,new Vector3()).applyMatrix4(skin.matrixWorld);assert.ok(v.toArray().every(Number.isFinite));assert.ok(Math.abs(v.x)<1.2&&Math.abs(v.z)<1.2&&v.y>-.12&&v.y<2.1,`${p.rigAsset}: ${anim} escaped human bounds ${v.toArray()}`);points.push(...v.toArray());}}
    if(previous)movement=Math.max(movement,...points.map((x,i)=>Math.abs(x-previous![i])));previous=points;
   }
  }
  assert.ok(movement>.005,'serving must deform the real body');rig.dispose();
 }
});

test('serving IK keeps the real high/low wrists above the counter and returns smoothly',async()=>{
 const {applyBartenderPose,bartenderHands}=await import('../src/game/avatar/bartenderPose');
 (globalThis as any).window={location:{search:''}};const {createRig}=await import('../src/game/avatar/realisticRig');const library=clips(),p=residentsIn('sol-resort')[0];
 for(const low of[false,true]){
  const path=new URL('../public/avatars/'+p.rigAsset+(low?'-low':'')+'.glb',import.meta.url).pathname;
  const {bytes}=await decodeTarget(path,{withoutTextures:true}),gltf=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  const rig=createRig(gltf.scene,{clips:library,hold:{left:library[Anim.Idle],right:library[Anim.Idle]}},p.appearance,undefined,false,p.rigAsset!);
  const mixer=new AnimationMixer(rig.root);const action=mixer.clipAction(library[Anim.ServeDrink]);action.setLoop(LoopOnce,1);action.clampWhenFinished=true;action.play();let previous:Vector3|undefined,maxStep=0,maxFrame=0,minHeight=10;
  for(let frame=0;frame<=180;frame++){
   const t=frame/60;mixer.setTime(t);applyBartenderPose(rig,t);rig.update?.(1/60,0);rig.root.updateMatrixWorld(true);
   const hand=rig.bones.rightHand.getWorldPosition(new Vector3());assert.ok(hand.toArray().every(Number.isFinite));
   if(previous&&hand.distanceTo(previous)>maxStep){maxStep=hand.distanceTo(previous);maxFrame=frame;}previous=hand.clone();
   if(t>.6&&t<2.6){minHeight=Math.min(minHeight,hand.y);assert.ok(hand.y>1.18,'serving wrist above counter');assert.ok(hand.z<.65,'no stretched reach across the deep counter');}
   assert.ok(Math.abs(bartenderHands(t).tilt)<=1);
  }
  assert.ok(maxStep<.08,`wrist jumped ${maxStep}m at frame ${maxFrame} in one 60Hz step`);assert.ok(minHeight<1.5);rig.dispose();
 }
});
