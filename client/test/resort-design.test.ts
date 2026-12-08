import assert from 'node:assert/strict';
import test from 'node:test';
import {lagoonBarParts} from '../src/game/lagoonBarDesign';
import {resortParts} from '../src/game/resortDesign';
import {RESORT_CHAIRS,RESORT_ROOMS,resortStandStep,zoneGeometry,resolveCircle,PLAYER_RADIUS} from '@afterlife/shared';
test('resort geometry uses bounded reusable batches, finite dimensions and the same seating plan as the server',()=>{
 const parts=resortParts(),groups=new Set(parts.map(p=>p.shape+':'+p.mat));assert.ok(parts.length<5000);assert.ok(groups.size<=35);assert.equal(RESORT_ROOMS.length,4);assert.equal(RESORT_CHAIRS.filter(s=>s.area!=='Lagoon Bar').length,87);assert.equal(RESORT_CHAIRS.filter(s=>s.kind==='sofa').length,48);assert.equal(RESORT_CHAIRS.filter(s=>s.area==='Perps Arena').length,24);assert.equal(RESORT_CHAIRS.filter(s=>s.area==='Lagoon Bar').length,6);
 assert.ok(parts.every(p=>[...p.at,...p.size,p.ry,p.rx,p.rz].every(Number.isFinite)&&p.size.every(n=>n>0)));
 const world=zoneGeometry('sol-resort').collision;
 for(const s of RESORT_CHAIRS){assert.ok(s.kind==='sofa'||[...parts,...lagoonBarParts()].some(p=>Math.hypot(p.at[0]-s.x,p.at[2]-s.z)<(s.kind==='lounger'?.5:.01)),'chair rendered '+s.id);const out=resolveCircle(s.x+Math.sin(s.ry)*resortStandStep(s.id),s.z+Math.cos(s.ry)*resortStandStep(s.id),PLAYER_RADIUS,world);assert.ok(Math.hypot(out.x-s.x,out.z-s.z)>=.75,'standing clearance '+s.id);}
});
