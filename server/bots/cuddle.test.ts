import assert from 'node:assert/strict';
import test from 'node:test';
import {Anim,Flag,Op,PAIR_SPECS,TICK_RATE,randomAppearance,resolveCircle,PLAYER_RADIUS,RESORT_LAYOUT_VERSION,zoneGeometry} from '@afterlife/shared';
import {resortInit,resortLoop,resortLeave,resortJoinAttempt} from '../nakama/src/match';

const readPair=(player:{pair:{anim:number;partner:number;until:number}|null})=>player.pair;
function fixture(){
  const ctx={env:{}} as unknown as Parameters<typeof resortInit>[0];
  const logger={info(){},warn(){}} as unknown as Parameters<typeof resortInit>[1];
  const nk={binaryToString:(b:ArrayBuffer)=>new TextDecoder().decode(b),usersGetId:()=>[],storageRead:()=>[],storageWrite:()=>{},localcachePut(){},localcacheGet:()=>null,localcacheDelete(){}} as unknown as Parameters<typeof resortInit>[2];
  const packets:{op:number,data:any,to:any}[]=[];
  const dispatcher={broadcastMessage:(op:number,json:string,to:any)=>packets.push({op,data:JSON.parse(json),to}),matchLabelUpdate(){}} as unknown as Parameters<typeof resortLoop>[3];
  const {state}=resortInit(ctx,logger,nk,{});
  for(const id of [1,2]){const sessionId=String(id);state.ids[id]=sessionId;state.players[sessionId]={
    id,userId:'person'+id,sessionId,name:'Person '+id,zone:'sol-resort',canCuddle:true,
    presence:{userId:'person'+id,username:'person'+id,sessionId,node:'test'},appearance:randomAppearance(),
    x:id===1?0:1,z:45,ry:0,vx:0,vz:0,anim:Anim.Idle,animStart:0,
    revision:0,lastLifeTick:-100,lastChatTick:-100,
    blocks:[],lastInputTick:-100,lastMoveTick:-100,inputs:[],allowance:1,seq:0,run:false,crouched:false,
    seat:null,jumpStart:null,emote:null,pair:null,link:null,nextCheckpointTick:100000,
  };}
  let tick=1;
  const step=(at:number)=>{tick=at;resortLoop(ctx,logger,nk,dispatcher,tick,state,[])};
  const send=(id:number,op:number,data:any)=>resortLoop(ctx,logger,nk,dispatcher,tick++,state,[{opCode:op,sender:state.players[String(id)].presence,data:new TextEncoder().encode(JSON.stringify(data)).buffer}] as any);
  const request=()=>{send(1,Op.Invite,{target:2,kind:'cuddle'});return Number(Object.keys(state.invites)[0]);};
  const accept=()=>{const inviteId=request();assert.ok(inviteId);send(2,Op.InviteReply,{inviteId,accept:true});};
  return {state,ctx,logger,nk,dispatcher,packets,send,step,request,accept,a:state.players['1'],b:state.players['2']};
}
test('cuddling waits for acceptance, synchronizes both players and stays active until stopped',()=>{
 const f=fixture(),inviteId=f.request();assert.equal(f.a.pair,null);assert.equal(f.b.pair,null);
 f.send(1,Op.InviteReply,{inviteId,accept:true});assert.equal(f.a.pair,null); // not the recipient
 f.send(2,Op.InviteReply,{inviteId,accept:true});
 assert.equal(readPair(f.a)?.anim,Anim.Cuddle);assert.equal(readPair(f.b)?.partner,1);assert.equal(readPair(f.a)?.until,0);
 assert.equal(f.a.animStart,f.b.animStart);
 assert.equal(f.a.ry,f.b.ry); // side-by-side, facing the same direction
 assert.ok(Math.abs(Math.hypot(f.a.x-f.b.x,f.a.z-f.b.z)-PAIR_SPECS.cuddle.distance)<.001);
 for(const p of [f.a,f.b])assert.deepEqual(resolveCircle(p.x,p.z,PLAYER_RADIUS,zoneGeometry('sol-resort').collision),{x:p.x,z:p.z});
 f.step(40*TICK_RATE);assert.equal(readPair(f.a)?.anim,Anim.Cuddle);assert.equal(readPair(f.b)?.anim,Anim.Cuddle);
 const snap=f.packets.filter(p=>p.op===Op.Snapshot).at(-1)!.data;
 assert.ok(snap.p.every((p:any)=>p[4]===Anim.Hug&&(p[5]&Flag.Cuddling)&&(p[5]&Flag.Locked)));
});
test('either participant can release or walk away from cuddling',()=>{
 for(const id of [1,2])for(const action of ['release','move']){
  const f=fixture();f.accept();
  if(action==='release')f.send(id,Op.Release,{});else f.send(id,Op.Input,{s:1,x:0,z:1,revision:0});
  assert.equal(f.a.pair,null);assert.equal(f.b.pair,null);
 }
});
test('decline, expiration, blocked players and old clients never start a cuddle',()=>{
 const f=fixture();let inviteId=f.request();f.send(2,Op.InviteReply,{inviteId,accept:false});assert.equal(f.a.pair,null);
 inviteId=f.request();f.step(1000);f.send(2,Op.InviteReply,{inviteId,accept:true});assert.equal(f.a.pair,null);
 f.b.canCuddle=false;f.request();assert.equal(Object.keys(f.state.invites).length,0);
 f.b.canCuddle=true;f.a.blocks=['person2'];f.request();assert.equal(Object.keys(f.state.invites).length,0);
 f.a.blocks=[];f.b.x=50;f.request();assert.equal(Object.keys(f.state.invites).length,0);
 f.send(1,Op.Emote,{emote:'cuddle'});assert.equal(f.a.emote,null);
});
test('disconnect releases the other participant',()=>{
 const f=fixture();f.accept();resortLeave(f.ctx,f.logger,f.nk,f.dispatcher,50,f.state,[f.b.presence]);assert.equal(f.a.pair,null);
});
test('client capability is read from join metadata, not from a cuddle request payload',()=>{
 const f=fixture();
 for(const [sessionId,metadata,expected] of [['new',{pairedActions:'cuddle-v1',resortLayout:RESORT_LAYOUT_VERSION},true],['old',{resortLayout:RESORT_LAYOUT_VERSION},false]] as const){
  const presence={sessionId,userId:sessionId,username:sessionId,node:'test'};
  const result=resortJoinAttempt(f.ctx,f.logger,f.nk,f.dispatcher,1,f.state,presence,metadata);
  assert.equal(result.accept,true);assert.equal(f.state.pending[sessionId].canCuddle,expected);
 }
});
