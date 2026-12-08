import assert from 'node:assert/strict';
import test from 'node:test';
import {deskLimits,newResolutionSample,resolutionLimits,sampleResolution} from '../src/game/resolutionBudget';
const low={pixelRatio:.82,clarityPixelRatio:1,minimum:.67};
function run(seconds:number,dt:number,dpr:number,touch=false,sample=newResolutionSample()){
 const changes:number[]=[];
 for(let t=0;t<seconds;t+=dt){const next=sampleResolution(sample,dt,dpr,resolutionLimits(low,touch,2),false);if(next!==undefined){dpr=next;changes.push(dpr);}}
 return {dpr,changes,sample};
}
test('desktop Low earns full CSS resolution after sustained 60 FPS without exceeding the cap',()=>{
 assert.equal(run(5,1/60,.82).dpr,.82);
 const r=run(22,1/60,.82);assert.equal(r.dpr,1);assert.equal(r.changes.length,3);
 assert.deepEqual(r.changes.map(n=>Math.round(n*100)),[89,96,100]);
});
test('Low keeps the original phone cap and device pixel ratio bound',()=>{
 assert.equal(run(25,1/60,.82,true).dpr,.82);
 assert.deepEqual(resolutionLimits(low,false,.75),{ceiling:.75,floor:.67});
 assert.deepEqual(resolutionLimits(low,false,.5),{ceiling:.5,floor:.5});
});
test('slow scenes drop to the existing floor and wait through cooldown before recovery',()=>{
 const r=run(6,1/30,1);assert.equal(r.dpr,.67);assert.equal(r.changes.length,3);
 const recovery=run(3,1/60,r.dpr,false,r.sample);assert.equal(recovery.dpr,.67);
 assert.ok(run(30,1/60,recovery.dpr,false,recovery.sample).dpr>.67);
 // At 50 FPS there is no spare budget for more pixels, even without a severe stall.
 assert.equal(run(25,.02,.82).dpr,.82);
});
test('hidden tabs and long pauses cannot count as evidence for clearer pixels',()=>{
 const s=newResolutionSample(),limits=resolutionLimits(low,false,2);
 for(let n=0;n<6000;n++)assert.equal(sampleResolution(s,1/60,.82,limits,true),undefined);
 assert.equal(s.frames,0);assert.equal(s.good,0);
 run(4,1/60,.82,false,s);sampleResolution(s,1,.82,limits,false);
 assert.equal(s.good,0);assert.equal(s.seconds,0);
});
test('other presets preserve their existing resolution caps and clamp a higher previous preset',()=>{
 for(const p of [{pixelRatio:1.15,minimum:.77},{pixelRatio:1.5,minimum:.85},{pixelRatio:1.75,minimum:.9}]){
  assert.deepEqual(resolutionLimits(p,false,2),{ceiling:p.pixelRatio,floor:p.minimum});
  assert.deepEqual(resolutionLimits(p,true,2),resolutionLimits(p,false,2));
 }
 assert.equal(run(2,1/60,1.75).dpr,1);
});

test('a resolution the machine cannot hold is retried ever more rarely, not every few seconds',()=>{
 const limits=resolutionLimits({pixelRatio:1,clarityPixelRatio:1.5,minimum:.85},false,2),s=newResolutionSample();
 let dpr=1,t=0;const changes:number[]=[];
 // 60 FPS up to 1.2x pixels, 40 FPS above it.
 while(t<300){const dt=dpr>1.2?1/40:1/60;t+=dt;const next=sampleResolution(s,dt,dpr,limits,false);if(next!==undefined){dpr=next;changes.push(t);}}
 assert.ok(changes.length<=16,`${changes.length} canvas resizes in five minutes`);
 assert.ok(changes.filter(at=>at>150).length<=3);
 assert.ok(dpr>1.1&&dpr<=1.2);
 // Choosing another preset forgets the old machine verdict.
 const other=resolutionLimits({pixelRatio:1.75,minimum:.9},false,2);sampleResolution(s,1/60,dpr,other,false);
 assert.equal(s.failed,Infinity);assert.equal(s.hold,0);
});

test('passing stalls cost no pixels, but a machine that is always that slow still gets help',()=>{
 const limits=resolutionLimits({pixelRatio:1.5,clarityPixelRatio:1.5,minimum:1},false,2),s=newResolutionSample();
 // First visits: up to three long frames in a row between smooth ones.
 for(let walk=0;walk<5;walk++){
  for(const dt of [.27,.17,.3])assert.equal(sampleResolution(s,dt,1.5,limits,false,true),undefined);
  for(let n=0;n<45;n++)assert.equal(sampleResolution(s,1/60,1.5,limits,false,true),undefined);
 }
 // Eight frames a second, without a break, is not a passing stall.
 let dpr=1.5;
 for(let n=0;n<80;n++)dpr=sampleResolution(s,.125,dpr,limits,false,true)??dpr;
 assert.equal(dpr,1);
});
test('an open desk caps the world at one pixel per CSS pixel and never raises a lower limit',()=>{
 assert.deepEqual(deskLimits({ceiling:1.5,floor:1}),{ceiling:1,floor:1});
 assert.deepEqual(deskLimits({ceiling:.82,floor:.67}),{ceiling:.82,floor:.67});
 assert.deepEqual(deskLimits({ceiling:1.75,floor:1.25}),{ceiling:1,floor:1});
});
