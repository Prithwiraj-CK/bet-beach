import assert from 'node:assert/strict';
import test from 'node:test';
import {Anim,PAIR_KINDS,PAIR_SPECS,PLAYER_RADIUS,RESORT_BAR,TICK_RATE,resolveCircle,zoneGeometry} from '@afterlife/shared';
import {createResortStaff,releaseStaff,requestStaffInteraction,staffAway,staffSnapshot,stepResortStaff,type StaffContext,type StaffCustomer} from '../nakama/src/resortStaff';
function setup(){
 const p:StaffCustomer={id:4,zone:'sol-resort',x:9.2,z:-23.9,ry:0,vx:0,vz:0,pair:null,anim:Anim.Idle,animStart:0,inputs:[],crouched:false};
 const notes:string[]=[],s=createResortStaff();
 const c:StaffContext={tick:100,world:zoneGeometry('sol-resort').collision,players:[p],servingUntil:0,unavailable:q=>!!q.pair,displaced:false,notice:(_,t)=>notes.push(t)};
 const step=(until:()=>boolean,max=800)=>{for(let i=0;i<max&&!until();i++){c.tick++;stepResortStaff(s,c);const safe=resolveCircle(s.x,s.z,PLAYER_RADIUS,c.world);assert.ok(Math.hypot(safe.x-s.x,safe.z-s.z)<.0004,'every route sample clears real furniture');}assert.ok(until(),'staff must finish the route');};
 return {s,c,p,notes,step};
}
test('all six existing paired actions meet beside the bar and return around its end without crossing furniture',()=>{
 for(const kind of PAIR_KINDS){const f=setup();assert.equal(requestStaffInteraction(f.s,f.c,f.p,kind),true);assert.ok(staffAway(f.s));assert.equal(staffSnapshot(f.s)?.interaction?.stage,'approaching');assert.equal(f.p.pair?.partner,RESORT_BAR.bartenderId,'guide the guest safely and allow X cancellation');
  f.step(()=>f.s.task?.stage==='active');assert.equal((f.p as StaffCustomer).pair?.partner,RESORT_BAR.bartenderId);assert.ok(Math.abs(Math.hypot(f.s.x-f.p.x,f.s.z-f.p.z)-PAIR_SPECS[kind].distance)<.001);assert.ok(f.s.x>6.5);
  if(PAIR_SPECS[kind].duration)f.step(()=>!f.s.task,Math.ceil((PAIR_SPECS[kind].duration+.2)*TICK_RATE));else assert.equal(releaseStaff(f.s,f.c,f.p.id),true);
  assert.equal(f.p.pair,null);f.step(()=>!staffAway(f.s));assert.ok(Math.hypot(f.s.x-RESORT_BAR.home.x,f.s.z-RESORT_BAR.home.z)<.002);
 }
});
test('distant, forged, busy, displaced, blocked and occupied requests cannot start a pair',()=>{
 const f=setup();for(const kind of['constructor','__proto__',null,2])assert.equal(requestStaffInteraction(f.s,f.c,f.p,kind),false);
 f.p.x=30;f.p.z=10;assert.equal(requestStaffInteraction(f.s,f.c,f.p,'hug'),false);f.p.x=9.2;f.p.z=-23.9;
 f.c.servingUntil=1000;assert.equal(requestStaffInteraction(f.s,f.c,f.p,'hug'),false);f.c.servingUntil=0;f.c.displaced=true;assert.equal(requestStaffInteraction(f.s,f.c,f.p,'hug'),false);f.c.displaced=false;
 f.c.unavailable=()=>true;assert.equal(requestStaffInteraction(f.s,f.c,f.p,'hug'),false);f.c.unavailable=()=>false;
 assert.equal(requestStaffInteraction(f.s,f.c,f.p,'hug'),true);assert.equal(requestStaffInteraction(f.s,f.c,f.p,'cuddle'),false,'one guest at a time');
});
test('leaving, a blocked aisle, cancellation and disconnection cannot leave the guest locked',()=>{
 const f=setup();assert.equal(requestStaffInteraction(f.s,f.c,f.p,'cuddle'),true);f.step(()=>f.s.task?.stage==='active');assert.equal(releaseStaff(f.s,f.c,999),false);f.p.zone='elsewhere';f.c.tick++;stepResortStaff(f.s,f.c);assert.equal(f.p.pair,null);f.step(()=>!staffAway(f.s));
 f.p.zone='sol-resort';f.p.x=9.2;f.p.z=-23.9;requestStaffInteraction(f.s,f.c,f.p,'cuddle');f.c.players.push({...f.p,id:9,x:6,z:-29.05});
 f.step(()=>!f.s.task,700);assert.equal(f.p.pair,null);f.c.players.splice(1);f.p.x=12;f.step(()=>!staffAway(f.s));
 const g=setup();requestStaffInteraction(g.s,g.c,g.p,'hug');g.c.players=[];g.c.tick++;stepResortStaff(g.s,g.c);assert.equal(g.s.task,undefined);
});

test('counter guests can start every paired action without finding a hidden side spot',()=>{
 for(const kind of PAIR_KINDS)for(const z of[-26.3,-24.2]){const f=setup();f.p.x=3.5;f.p.z=z;assert.equal(requestStaffInteraction(f.s,f.c,f.p,kind),true);f.step(()=>f.s.task?.stage==='active');assert.ok(f.p.x>7,'guest walks around the counter');assert.equal(releaseStaff(f.s,f.c,f.p.id),true);f.step(()=>!staffAway(f.s));assert.equal(f.p.pair,null);}
});

test('Lotus requires a verified compatible import, synchronizes its roles and releases like other interactions',()=>{
 const f=setup();f.p.x=3.5;f.p.z=-26.3;assert.equal(requestStaffInteraction(f.s,f.c,f.p,'standingLotus'),false);
 f.c.lotus=()=>({id:'standing-lotus-lagoon',label:'Standing Lotus',playerClip:'Male_Standing_Lotus_Loop0',residentClip:'Female_Standing_Lotus_Loop0',status:'verified',placement:{x:0,z:.4,yaw:0}});
 assert.equal(requestStaffInteraction(f.s,f.c,f.p,'standingLotus'),true);f.step(()=>f.s.task?.stage==='active');assert.equal(staffSnapshot(f.s)?.interaction?.importedPair,'standing-lotus-lagoon');assert.ok(Math.abs(f.s.ry-f.p.ry)<.001,'source female role already faces the leader');assert.equal(releaseStaff(f.s,f.c,f.p.id),true);f.step(()=>!staffAway(f.s));assert.equal(f.p.pair,null);
});
test('a cancelled guided walk releases the player before the bartender reaches them',()=>{const f=setup();f.p.x=3.5;f.p.z=-26.3;requestStaffInteraction(f.s,f.c,f.p,'hug');f.c.tick++;stepResortStaff(f.s,f.c);assert.equal(releaseStaff(f.s,f.c,f.p.id),true);assert.equal(f.p.pair,null);f.step(()=>!staffAway(f.s));});
