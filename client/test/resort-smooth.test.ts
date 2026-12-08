import test from 'node:test';
import assert from 'node:assert/strict';
import {resortCurtain} from '../src/game/resortCurtain';
import {resortParts} from '../src/game/resortDesign';
import {resortHospitality} from '../src/game/resortHospitality';
import {resortAccents} from '../src/game/resortAccents';
import {isWeakGpu,profileFor} from '../src/game/graphicsProfiles';
import {resolutionLimits,newResolutionSample,sampleResolution} from '../src/game/resolutionBudget';
import {RESORT_POOLS,RESORT_TABLES} from '@afterlife/shared';

test('High resort keeps 1.5x clarity with headroom, moving or standing',()=>{
 const full=profileFor('high'),resort=profileFor('high',true);
 assert.equal(full.pixelRatio,1.5);assert.equal(resort.pixelRatio,1.5);assert.equal(resort.clarityPixelRatio,1.5);
 assert.equal(resort.avatarDetail,full.avatarDetail);assert.equal(resort.detail,true);
 const sample=newResolutionSample();let dpr=resort.pixelRatio,changes=0;
 for(let n=0;n<60*5;n++){const next=sampleResolution(sample,1/60,dpr,resolutionLimits(resort,false,2),false);if(next!==undefined){dpr=next;changes++;}}
 assert.equal(dpr,1.5);assert.equal(changes,0);
 for(let n=0;n<60*60;n++){const next=sampleResolution(sample,1/60,dpr,resolutionLimits(resort,false,2),false,true);if(next!==undefined){dpr=next;changes++;}}
 assert.equal(changes,0,'never resized while moving');
 for(let n=0;n<60*60;n++){const next=sampleResolution(sample,1/60,dpr,resolutionLimits(resort,false,2),false);if(next!==undefined){dpr=next;changes++;}}
 assert.equal(dpr,1.5);assert.equal(changes,0,'no canvas reallocation after arriving');assert.equal(resort.shadowHz,0,'High has no real-time shadow pass');
 // A slow scene may still step down while moving.
 let slow=dpr;for(let n=0;n<200;n++){const next=sampleResolution(sample,1/30,slow,resolutionLimits(resort,false,2),false,true);if(next!==undefined)slow=next;}
 assert.ok(slow<dpr);
 assert.equal(profileFor('medium',true).pixelRatio,1);
 assert.equal(resolutionLimits(profileFor('ultra',true),false,2).ceiling,1.75);
});
test('the villa curtains went with the villas; the curtain shape stays light',()=>{
 const parts=resortParts(true),panels=parts.filter(p=>p.shape==='drape'),g=resortCurtain();
 assert.equal(panels.length,0);assert.ok(g.index!.count/3*8<4000);
 for(const p of panels){assert.equal(p.size[0],23);assert.equal(p.size[1],3.8);assert.equal(p.size[2],.13);}
 for(const name of ['position','normal','uv'])assert.ok(Array.from(g.getAttribute(name).array).every(Number.isFinite));
 const pos=g.getAttribute('position');for(let i=0;i<pos.count;i++)assert.ok(Math.abs(pos.getX(i))<=.5&&Math.abs(pos.getZ(i))<=.5);
 g.dispose();
});
test('hospitality details have a bounded batch budget, clear pool openings and sit on real table tops',()=>{
 for(const reduced of[true,false]){
  const details=resortHospitality(reduced),all=[...resortParts(true),...details,...resortAccents(reduced?'low':'high')];
  assert.ok(details.length<=720);assert.ok(new Set(all.map(p=>p.shape+':'+p.mat)).size<=35);
  assert.ok(all.every(p=>[...p.at,...p.size,p.rx,p.ry,p.rz].every(Number.isFinite)&&p.size.every(n=>n>0)));
  for(const p of details.filter(p=>p.at[1]<.1))for(const b of RESORT_POOLS){
   assert.ok(p.at[0]+p.size[0]/2<=b.minX||p.at[0]-p.size[0]/2>=b.maxX||p.at[2]+p.size[2]/2<=b.minZ||p.at[2]-p.size[2]/2>=b.maxZ,'inlays cannot bridge water');
  }
  const vases=details.filter(p=>p.shape==='vase');assert.equal(vases.length,RESORT_TABLES.length);
  for(const vase of vases){assert.ok(Math.abs(vase.at[1]-.215-.754)<.001);assert.ok(RESORT_TABLES.some(b=>Math.abs((b.minX+b.maxX)/2-vase.at[0])<.001&&Math.abs((b.minZ+b.maxZ)/2-vase.at[2])<.001));}
 }
});

test('weak graphics chips are recognised and given a lighter Low',()=>{
 for(const name of ['ANGLE (NVIDIA, NVIDIA GeForce GT 730 (0x00001287) Direct3D11 vs_5_0 ps_5_0, D3D11)','NVIDIA GeForce GT 710/PCIe/SSE2','ANGLE (NVIDIA, NVIDIA GeForce 210 Direct3D11)','ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11)','ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)','ANGLE (AMD, AMD Radeon HD 6450 Direct3D11)','ANGLE (AMD, AMD Radeon(TM) R5 Graphics Direct3D11)','Google SwiftShader'])
  assert.ok(isWeakGpu(name),name);
 for(const name of ['ANGLE (NVIDIA, NVIDIA GeForce GTX 750 Ti Direct3D11)','ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 Direct3D11)','ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)','ANGLE (NVIDIA, NVIDIA GeForce GT 1030 Direct3D11)','ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)','ANGLE (AMD, AMD Radeon RX 580 Direct3D11)','ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)',''])
  assert.ok(!isWeakGpu(name),name);
 const weak=profileFor('low',true,true),normal=profileFor('low',true);
 assert.ok(weak.pixelRatio<normal.pixelRatio&&weak.minimum<normal.minimum);
 assert.equal(profileFor('high',true,true).pixelRatio,profileFor('high',true).pixelRatio,'a chosen preset stays as chosen');
});
