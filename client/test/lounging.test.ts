import test from 'node:test';import assert from 'node:assert/strict';
import * as T from 'three';import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Anim,BENCH_SEAT_HEIGHT,RESORT_CHAIRS,randomAppearance} from '@afterlife/shared';
import {loungerClip,reclinedFeet} from '../src/game/avatar/lounging';
import {resortParts} from '../src/game/resortDesign';
import {loungerSupportHeight} from '../src/game/loungerSupport';
import {seatedOffset} from '../src/game/avatar/seating';import {buildRig} from '../src/game/avatar/rig';import {clips} from '../src/game/avatar/clips';
// @ts-expect-error Offline decoder strips textures while retaining real skinned geometry.
import {decodeTarget} from '../../scripts/animations/decode-target.mjs';

test('all seventeen resort chaises recline; chairs and bar stools retain ordinary seats',()=>{
 const beds=RESORT_CHAIRS.filter(s=>s.kind==='lounger');assert.equal(beds.length,17);
 for(const s of beds){assert.equal(s.pose,'recline');assert.equal(s.forward,-.3);}
 assert.ok(RESORT_CHAIRS.filter(s=>s.kind==='chair').every(s=>!s.pose));
});

test('male/female low/full and fallback rigs recline with supported heels and recover upright without residual lean',async()=>{
 (globalThis as any).window={location:{search:''}};const {createRig}=await import('../src/game/avatar/realisticRig');const all=clips(),results=[];
 for(const asset of['fallback','player-base','player-woman','player-base-low','player-woman-low']){
  let source:T.Group|undefined;
  if(asset!=='fallback'){const{bytes}=await decodeTarget(new URL('../public/avatars/'+asset+'.glb',import.meta.url).pathname,{withoutTextures:true});source=(await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'')).scene;}
  for(const height of[.88,1,1.12])for(const ry of[0,Math.PI/2,-Math.PI/2,Math.PI]){
   const a={...randomAppearance(()=>.45),body:asset.includes('woman')?'female' as const:'male' as const,height};
   const rig=source?createRig(source,{clips:all,hold:{left:all[Anim.Idle],right:all[Anim.Idle]}},a,undefined,true,asset):buildRig(a);
   const seat={...RESORT_CHAIRS.find(s=>s.kind==='lounger')!,x:3,z:5,ry},offset=seatedOffset(seat,BENCH_SEAT_HEIGHT);
   rig.root.position.set(seat.x+offset.x,offset.y,seat.z+offset.z);rig.root.rotation.y=ry;
   const mixer=new T.AnimationMixer(rig.root),recline=mixer.clipAction(loungerClip(rig));recline.play();mixer.setTime(.8);rig.root.updateMatrixWorld(true);reclinedFeet(rig,seat,ry,0);rig.update?.(0,0);rig.root.updateMatrixWorld(true);
   const hip=rig.bones.hips.getWorldPosition(new T.Vector3()),head=rig.bones.head.getWorldPosition(new T.Vector3()),along=(v:T.Vector3)=>(v.x-seat.x)*Math.sin(ry)+(v.z-seat.z)*Math.cos(ry);
   assert.ok(Math.abs(hip.y-(seat.height!+.1*height))<.003,asset+' pelvis');assert.ok(along(head)<along(hip)-.3*height,asset+' reclined torso');
   for(const side of['left','right']as const){const knee=rig.bones[`${side}LowerLeg`].getWorldPosition(new T.Vector3()),foot=rig.bones[`${side}Foot`].getWorldPosition(new T.Vector3()),support=loungerSupportHeight(along(foot));assert.ok(Math.abs(foot.y-support-.075*height)<.012,asset+' heel support');assert.ok(along(foot)>along(hip)+.55*height,asset+' extended legs');assert.ok(knee.y>loungerSupportHeight(along(knee))+.04*height,asset+' knees clear cushion');}
   let skinGap=Infinity,footVertices=0;
   rig.root.traverse(o=>{const m=o as T.SkinnedMesh;if(!m.isSkinnedMesh)return;const si=m.geometry.getAttribute('skinIndex'),sw=m.geometry.getAttribute('skinWeight'),feet=new Set(m.skeleton.bones.flatMap((b,i)=>/foot/i.test(b.name)?[i]:[]));const v=new T.Vector3();for(let i=0;i<si.count;i++){let w=0;for(let j=0;j<4;j++)if(feet.has(si.getComponent(i,j)))w+=sw.getComponent(i,j);if(w<.5)continue;m.getVertexPosition(i,v).applyMatrix4(m.matrixWorld);skinGap=Math.min(skinGap,v.y-loungerSupportHeight(along(v)));footVertices++;}});
   if(source){assert.ok(footVertices>0);assert.ok(skinGap>-.025*height&&skinGap<.055*height,asset+' skinned heel clearance '+skinGap);}
   results.push({asset,height,ry,hipY:hip.y,headY:head.y,skinGap:source?skinGap:null});
   // Same action transition as production: the old reclining tracks must relinquish all joints.
   const idle=mixer.clipAction(all[Anim.Idle]);idle.reset().play().crossFadeFrom(recline,.2,false);for(let i=0;i<15;i++)mixer.update(1/30);
   assert.ok(rig.bones.hips.quaternion.angleTo(new T.Quaternion())<.001,asset+' stand-up restores pelvis');
   mixer.stopAllAction();rig.dispose();
  }
 }
 console.log(JSON.stringify({rigCases:results.length,supported:true,standingRecovery:true}));delete (globalThis as any).window;
});

test('padding follows the full chaise and its pillow is at the raised head end for every yaw',()=>{for(const imported of[false,true])for(const seat of RESORT_CHAIRS.filter(s=>s.pose==='recline')){const parts=resortParts(imported).filter(p=>Math.hypot(p.at[0]-seat.x,p.at[2]-seat.z)<1.5),pads=parts.filter(p=>p.mat==='linen');assert.equal(pads.length,4);const along=(p:typeof pads[number])=>(p.at[0]-seat.x)*Math.sin(seat.ry)+(p.at[2]-seat.z)*Math.cos(seat.ry);assert.ok(pads.some(p=>along(p)<-.8)&&pads.some(p=>along(p)>.7));const pillow=parts.find(p=>p.mat==='sand')!;assert.ok(along(pillow)<-.8,'pillow behind the head');for(const p of pads){const q=new T.Quaternion().setFromEuler(new T.Euler(p.rx,p.ry,p.rz)),direction=new T.Vector3(0,0,1).applyQuaternion(q);assert.ok(direction.x*Math.sin(seat.ry)+direction.z*Math.cos(seat.ry)>.75,'cushions follow seat yaw');}}});
