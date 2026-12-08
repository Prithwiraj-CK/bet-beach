import assert from 'node:assert/strict';
import test from 'node:test';
import {SOL_RESORT,RESORT_ROOMS,RESORT_CHAIRS,RESORT_POOLS,RESORT_LAYOUT_VERSION,Anim,Flag,MAX_HEALTH,Op,PLAYER_RADIUS,SMOKING_DAMAGE,TICK_RATE,inResortPool,randomAppearance,resolveCircle,zoneGeometry} from '@afterlife/shared';
import {resortInit,resortJoinAttempt,resortLoop,resortLeave,resortSignal} from '../nakama/src/match';
function fixture(){
 const ctx={env:{},matchId:'resort-test'} as any,logger={info(){},warn(){}} as any,writes:any[]=[],packets:any[]=[];
 const records=new Map<string,any>();
 const nk={localcachePut(){},localcacheGet:()=>null,localcacheDelete(){},usersGetId:()=>[],storageRead:(keys:any[])=>keys.flatMap(k=>records.has(k.collection+'/'+k.key+'/'+k.userId)?[{...k,value:records.get(k.collection+'/'+k.key+'/'+k.userId),version:'v'}]:[]),storageWrite:(rows:any[])=>{writes.push(...rows);for(const r of rows)records.set(r.collection+'/'+r.key+'/'+r.userId,r.value);},binaryToString:(b:ArrayBuffer)=>new TextDecoder().decode(b)} as any;
 const d={matchLabelUpdate(){},broadcastMessage:(op:number,data:string,recipients:any[])=>packets.push({op,data:JSON.parse(data),recipients})} as any;
 const {state}=resortInit(ctx,logger,nk,{});
 for(let id=1;id<=3;id++){const sid=String(id);state.ids[id]=sid;state.players[sid]={id,userId:'person'+id,sessionId:sid,name:'Person '+id,zone:'sol-resort',presence:{userId:'person'+id,sessionId:sid,username:'person'+id,node:'test'},appearance:randomAppearance(),...SOL_RESORT.inside,revision:0,lastLifeTick:-100,lastChatTick:-100,lastInputTick:-100,lastMoveTick:-100,blocks:[],inputs:[],allowance:1,seq:0,vx:0,vz:0,run:false,crouched:false,seat:null,jumpStart:null,emote:null,pair:null,link:null,anim:Anim.Idle,animStart:0,nextCheckpointTick:100000} as any;}
 let tick=1;const step=()=>resortLoop(ctx,logger,nk,d,tick++,state,[]);
 const send=(id:number,opCode:number,payload:unknown)=>resortLoop(ctx,logger,nk,d,tick++,state,[{opCode,sender:state.players[String(id)].presence,data:new TextEncoder().encode(JSON.stringify(payload)).buffer}] as any);
 return {ctx,logger,nk,d,state,records,writes,packets,send,step,wait:()=>{for(let i=0;i<TICK_RATE+1;i++)step();}};
}
test('two resort visitors use actual shared seats, occupancy and stand-up; swimming is server-confirmed in both pools',()=>{
 const f=fixture();
 const seat=RESORT_CHAIRS[0];for(const id of[1,2])Object.assign(f.state.players[String(id)],{x:seat.x+.8,z:seat.z});
 f.send(1,Op.Seat,{seat:seat.id});f.send(2,Op.Seat,{seat:seat.id});assert.equal(f.state.players['1'].seat,seat.id);assert.equal(f.state.players['2'].seat,null);
 f.send(1,Op.Seat,{seat:null});const a=f.state.players['1'];assert.equal(a.seat,null);assert.ok(Math.hypot(a.x-seat.x,a.z-seat.z)>.6);
 for(const p of RESORT_POOLS){Object.assign(a,{x:(p.minX+p.maxX)/2,z:(p.minZ+p.maxZ)/2});f.step();const snap=f.packets.filter(p=>p.op===Op.Snapshot&&p.data.p.some((row:any[])=>row[0]===1)).at(-1);assert.ok(snap.data.p.find((row:any[])=>row[0]===1)[5]&Flag.Swimming);f.send(1,Op.Seat,{seat:seat.id});assert.equal(a.seat,null);}
 assert.equal(inResortPool('sol-resort',0,49),false);
});
test('chat stays nearby, residents of one instance share a voice room and position persists',()=>{
 const f=fixture();Object.assign(f.state.players['3'],{x:-60,z:-40});f.step();
 const snap=f.packets.find(p=>p.op===Op.Snapshot);assert.ok(snap);assert.deepEqual(snap.data.p.map((p:any[])=>p[0]).sort(),[1,2,3]);
 f.send(1,Op.Chat,{text:'Resort hello'});const heard=f.packets.filter(p=>p.op===Op.Chat).flatMap(p=>p.recipients??[]).map((p:any)=>p.userId);
 assert.ok(heard.includes('person2'));assert.ok(!heard.includes('person3'));
 const room=(id:number)=>JSON.parse(resortSignal(f.ctx,f.logger,f.nk,f.d,100,f.state,JSON.stringify({type:'member',userId:'person'+id})).data).room;
 assert.equal(room(1),room(2));
 resortLeave(f.ctx,f.logger,f.nk,f.d,100,f.state,[f.state.players['1'].presence]);assert.ok(f.writes.some(r=>r.collection==='state'&&r.key==='position'&&r.value.zone==='sol-resort'));
});
test('rooms and pool approaches are reachable from reception without passing through colliders',()=>{
 const world=zoneGeometry('sol-resort').collision,seen=new Set<string>(),queue=[[0,49]];let index=0;
 while(index<queue.length){const[x,z]=queue[index++];for(const[dx,dz]of[[1,0],[-1,0],[0,1],[0,-1]]){const a=x+dx,b=z+dz,key=a+','+b;if(seen.has(key)||a< -109||a>109||b< -103||b>95)continue;const safe=resolveCircle(a,b,PLAYER_RADIUS,world);if(Math.hypot(a-safe.x,b-safe.z)>1e-6)continue;seen.add(key);queue.push([a,b]);}}
 for(const[x,z]of[[-78,22],[78,22],[0,51],[0,-10],[0,-52],[-40,22],[40,29],...RESORT_ROOMS.map(r=>[(r.box.minX+r.box.maxX)/2,(r.box.minZ+r.box.maxZ)/2+8])])assert.ok(seen.has(Math.round(x)+','+Math.round(z)),'Unreachable '+x+','+z);
});

test('joining restores a saved resort position, ignores other saved places and rejects an old layout',()=>{
 const f=fixture(),presence=(id:string)=>({sessionId:id,userId:id,username:id,node:'test'});
 const join=(id:string,metadata:any={resortLayout:RESORT_LAYOUT_VERSION,entry:'sol-resort'})=>resortJoinAttempt(f.ctx,f.logger,f.nk,f.d,1,f.state,presence(id),metadata);
 assert.equal(join('old',{}).accept,false);
 f.records.set('state/position/back',{x:0,z:35,ry:1,zone:'sol-resort'});f.records.set('state/position/away',{x:28,z:-16,ry:1,zone:'somewhere-else'});
 assert.equal(join('back').accept,true);assert.deepEqual([f.state.pending.back.x,f.state.pending.back.z],[0,35]);
 assert.equal(join('away').accept,true);assert.deepEqual([f.state.pending.away.x,f.state.pending.away.z],[SOL_RESORT.inside.x,SOL_RESORT.inside.z]);
 assert.equal(f.state.pending.away.needsCreator,true);
});
test('smoking costs life, and running out returns the player to the entrance with a full bar',()=>{
 const f=fixture(),a=f.state.players['1'];Object.assign(a,{x:0,z:35});for(const id of['2','3'])Object.assign(f.state.players[id],{x:12,z:45});
 f.send(1,Op.Emote,{emote:'smoke'});assert.equal(a.life!.health,MAX_HEALTH-SMOKING_DAMAGE);assert.equal(a.anim,Anim.Smoke);
 f.records.set('state/life/person1',{health:SMOKING_DAMAGE,cash:42});a.emote=null;f.wait();
 f.send(1,Op.Emote,{emote:'smoke'});
 assert.deepEqual(a.life,{health:MAX_HEALTH,cash:42});assert.deepEqual([a.x,a.z],[SOL_RESORT.inside.x,SOL_RESORT.inside.z]);assert.equal(a.emote,null);assert.equal(a.revision,1);
 assert.ok(f.packets.some(p=>p.op===Op.ZoneChanged&&p.data.revision===1));
});
