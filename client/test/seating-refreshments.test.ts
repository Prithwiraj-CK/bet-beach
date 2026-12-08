import test from 'node:test';
import assert from 'node:assert/strict';
import {AnimationMixer,Vector3} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Anim,BENCH_SEAT_HEIGHT,RESORT_CHAIRS,randomAppearance} from '@afterlife/shared';
import {seatedClip} from '../src/game/avatar/seatedClip';
import {seatedOffset,seatedFeet} from '../src/game/avatar/seating';
import {biteWeight,eatingPose,refreshmentDrinkPose,REFRESHMENT_ANCHOR} from '../src/game/avatar/refreshmentPose';
import {clips} from '../src/game/avatar/clips';
import {resortParts} from '../src/game/resortDesign';
import {SOFA_CUSHION} from '../src/game/resortSofa';
// @ts-expect-error Offline source decoder strips textures for numerical skin tests.
import {decodeTarget} from '../../scripts/animations/decode-target.mjs';

test('every resort cushion is at the authoritative seating height in fallback and detailed decor modes',()=>{
 for(const imported of [false,true])for(const s of RESORT_CHAIRS.filter(s=>s.area!=='Lagoon Bar'&&s.kind==='chair')){
  const candidates=resortParts(imported).filter(p=>p.mat==='linen'||p.mat==='green'||p.mat==='velvet');
  const surface=candidates.find(p=>Math.abs(p.at[0]-s.x-(imported&&s.kind==='lounger'?Math.sin(s.ry)*.51:0))<.01&&Math.abs(p.at[2]-s.z-(imported&&s.kind==='lounger'?Math.cos(s.ry)*.51:0))<.01&&Math.abs(p.at[1]+p.size[1]/2-s.height!)<.001);
  assert.ok(surface,s.id+' cushion '+imported);
  assert.ok((s.forward??0)>=.25,'knees clear front edge');
 }
});

test('both halls’ sofa cushions sit at the authoritative seating height',()=>{
 const sofas=RESORT_CHAIRS.filter(s=>s.kind==='sofa');assert.equal(sofas.length,48);
 for(const s of sofas){
  assert.ok(Math.abs(SOFA_CUSHION.y+SOFA_CUSHION.thickness/2-s.height!)<.001,s.id+' cushion');
  assert.ok((s.forward??0)>=.25&&SOFA_CUSHION.forward+SOFA_CUSHION.depth/2<.55,'knees clear front edge');
 }
});

test('real male/female full/low GLBs sit above cushions, hold plates away from faces, and bring only bites/cup rims to the lips',async()=>{
 (globalThis as any).window={location:{search:''}};
 const {createRig}=await import('../src/game/avatar/realisticRig');const all=clips();
 const reports=[];
 for(const asset of ['player-base','player-woman','player-base-low','player-woman-low']){
  const {bytes}=await decodeTarget(new URL('../public/avatars/'+asset+'.glb',import.meta.url).pathname,{withoutTextures:true});
  const loaded=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  for(const height of [.88,1,1.12]){
   const rig=createRig(loaded.scene,{clips:all,hold:{left:all[Anim.Idle],right:all[Anim.Idle]}},{...randomAppearance(()=>.45),body:asset.includes('woman')?'female':'male',height},undefined,true,asset);
   assert.ok(rig.nativeMotion);const mixer=new AnimationMixer(rig.root);
   mixer.clipAction(seatedClip(all[Anim.Sit],rig,BENCH_SEAT_HEIGHT/height+.10)).play();mixer.setTime(.8);
   const seat=RESORT_CHAIRS.find(s=>s.kind==='chair'&&s.area==='Members lounge')!,offset=seatedOffset(seat,BENCH_SEAT_HEIGHT);
   rig.root.position.set(0,offset.y,0);rig.root.updateMatrixWorld(true);
   seatedFeet(rig,seat,0,0);
   for(const side of ['left','right'] as const){const foot=rig.bones[`${side}Foot`].getWorldPosition(new Vector3());assert.ok(Math.abs(foot.y-.065*height)<.035,asset+' planted foot');}
   const hip=rig.bones.hips.getWorldPosition(new Vector3());assert.ok(Math.abs(hip.y-(seat.height!+.10*height))<.002,asset+' pelvis');
   let plateGap=Infinity,biteError=0,rimError=0;
   for(const age of [0,.3,.65,1,1.5,2.1,2.4]){
    eatingPose(rig,biteWeight(age));rig.update?.(0,0);rig.root.updateMatrixWorld(true);
    const head=rig.bones.head.getWorldPosition(new Vector3()),plate=rig.bones.leftHand.localToWorld(new Vector3(...REFRESHMENT_ANCHOR.plate));
    plateGap=Math.min(plateGap,head.distanceTo(plate));assert.ok(head.distanceTo(plate)>.30*height,'plate stays below face');
    if(age===1){const mouth=rig.bones.head.localToWorld(new Vector3(0,.06,.19));const food=rig.bones.rightHand.localToWorld(new Vector3(...REFRESHMENT_ANCHOR.bite));biteError=mouth.distanceTo(food);assert.ok(biteError<.075,asset+' bite '+biteError);}
   }
   for(const tall of [false,true]){
    refreshmentDrinkPose(rig,1,0,tall);rig.root.updateMatrixWorld(true);
    const mouth=rig.bones.head.localToWorld(new Vector3(0,.06,.20)),rim=rig.bones.rightHand.localToWorld(new Vector3(.025,-.085+(tall?.086:.053),.065));
    rimError=Math.max(rimError,mouth.distanceTo(rim));assert.ok(mouth.distanceTo(rim)<.075,asset+' rim');
   }
   reports.push({asset,height,hipY:hip.y,plateGap,biteError,rimError});mixer.stopAllAction();rig.dispose();
  }
 }
 console.log('Native seating/food measurements (metres): '+JSON.stringify(reports));delete (globalThis as any).window;
});

test('bite action has smooth bounded contact and returns before the server expires the last portion',()=>{
 assert.equal(biteWeight(0),0);assert.equal(biteWeight(1),1);assert.equal(biteWeight(2.4),0);
 let previous=0;for(let i=0;i<=240;i++){const weight=biteWeight(i/100);assert.ok(weight>=0&&weight<=1);assert.ok(Math.abs(weight-previous)<.025);previous=weight;}
});
