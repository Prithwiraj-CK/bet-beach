import assert from 'node:assert/strict';
import test from 'node:test';
import { guardSocialChannel, rpcSocialState, socialAllowed } from '../nakama/src/social';

function fixture() {
  const ids=Array.from({length:8},(_,i)=>'member-'+i);
  let reads=0,blocked=false;
  const nk={
    storageRead:()=>[{value:{type:3,target:'group',users:[],title:'Eight members'}}],
    groupUsersList:()=>({groupUsers:ids.map(userId=>({state:2,user:{userId,username:userId,displayName:userId}}))}),
    friendsList:(userId:string)=>{reads++;return{friends:ids.filter(id=>id!==userId).map(peer=>({user:{userId:peer},state:blocked&&userId===ids[1]&&peer===ids[0]?3:0}))};},
  } as unknown as nkruntime.Nakama;
  return {nk,ids,get reads(){return reads;},reset(){reads=0;},block(){blocked=true;}};
}
test('the same eight-member block check reads each relationship list once per operation',()=>{
  const f=fixture();
  for(let i=0;i<f.ids.length;i++)for(let j=i+1;j<f.ids.length;j++)socialAllowed(f.nk,f.ids[i],f.ids[j]);
  const independentReads=f.reads;f.reset();
  const result=guardSocialChannel(f.nk,f.ids[0],'channel',true);
  assert.deepEqual(result.list.map(p=>p.id),f.ids);
  assert.equal(independentReads,56);assert.equal(f.reads,8);
});
test('relationship reuse never crosses an operation or conceals a new block',()=>{
  const f=fixture();guardSocialChannel(f.nk,f.ids[0],'channel',true);f.block();
  assert.throws(()=>guardSocialChannel(f.nk,f.ids[0],'channel',true),/unavailable/);
  assert.ok(f.reads>8,'the next operation loads current relationships');
});
test('a twenty-friend presence refresh reads one native relationship list',()=>{
  let reads=0;
  const nk={
    storageRead:()=>[],storageWrite:()=>[],storageList:()=>({objects:[]}),
    friendsList:()=>{reads++;return{friends:Array.from({length:20},(_,i)=>({state:0,user:{userId:'peer-'+i,username:'peer'+i}}))};},
    localcacheGet:(key:string)=>key.includes(':location:')?JSON.stringify({matchId:'match',zone:'sol-resort'}):'match',
    matchGet:()=>({}),
  } as unknown as nkruntime.Nakama;
  const state=JSON.parse(rpcSocialState({userId:'viewer'} as nkruntime.Context,{} as nkruntime.Logger,nk));
  assert.equal(reads,1);assert.equal(state.people.length,20);
  assert.ok(state.people.every((p:{location?:unknown})=>p.location));
});
