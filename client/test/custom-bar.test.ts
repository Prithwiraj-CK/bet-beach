import assert from 'node:assert/strict';import test from 'node:test';
import {LAGOON_BAR,RESORT_CHAIRS,RESORT_BAR,zoneGeometry,resolveCircle,PLAYER_RADIUS,residentsIn} from '@afterlife/shared';
import {lagoonBarParts} from '../src/game/lagoonBarDesign';import {barGeometries} from '../src/game/lagoonBarGeometry';
test('custom bar uses bounded static batches and actual low/high geometry budgets',()=>{
 const parts=lagoonBarParts();assert.ok(parts.length<500);assert.ok(new Set(parts.map(p=>p.shape+':'+p.mat)).size<=28);
 assert.ok(parts.every(p=>[...p.at,...p.size,p.rx,p.ry,p.rz].every(Number.isFinite)&&p.size.every(n=>n>0)));
 for(const low of[true,false]){const geometry=barGeometries(low);let triangles=0;for(const p of parts){const g=geometry[p.shape];triangles+=(g.index?.count??g.attributes.position.count)/3;const pos=g.getAttribute('position');for(let i=0;i<pos.count;i++)assert.ok([pos.getX(i),pos.getY(i),pos.getZ(i)].every(Number.isFinite));}assert.ok(triangles<(low?18000:38000),String(triangles));Object.values(geometry).forEach(g=>g.dispose());}
});
test('service route, staff and six real stool exits clear the new counter and furniture',()=>{
 const collision=zoneGeometry('sol-resort').collision;const clear=(x:number,z:number)=>{const p=resolveCircle(x,z,PLAYER_RADIUS,collision);assert.ok(Math.hypot(x-p.x,z-p.z)<1e-6,'blocked '+x+','+z);};
 for(const[x,z]of[[23,-24],[4,-24],[4,-26.3],[RESORT_BAR.service.x,RESORT_BAR.service.z],[-8,-30],[8,-30],[0,-38]])clear(x,z);
 for(const p of residentsIn('sol-resort'))clear(p.x,p.z);
 const seats=RESORT_CHAIRS.filter(s=>s.area==='Lagoon Bar');assert.equal(seats.length,6);assert.deepEqual(seats.map(s=>s.x),[...LAGOON_BAR.stoolX]);
 for(const s of seats){assert.equal(s.height,.78);clear(s.x,s.z-1.05);assert.ok(lagoonBarParts().some(p=>p.shape==='seat'&&p.at[0]===s.x&&p.at[2]===s.z));}
 const through=resolveCircle(0,-27.7,PLAYER_RADIUS,collision);assert.ok(Math.hypot(through.x,through.z+27.7)>.3,'counter must block walking');
});
