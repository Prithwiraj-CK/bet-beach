import {CALL_LIMIT,CALL_RING_MS,CALL_LEASE_MS} from '@afterlife/shared';
import type {CallParticipant,CallView,CallHistory,CallToken,CallPerson} from '@afterlife/shared';
import {socialAllowed,areSocialFriends} from './social';
import {callKey,callRead,callPreferences,releaseCallSlot} from './callStore';
import {manageCallRoom,mediaConfig,signMediaToken} from './callMedia';

export interface CallMember extends CallParticipant { lastSeen:number; invitedBy:string; leftAt?:number }
export interface PhoneCallState { id:string; ownerId:string; createdAt:number; startedAt:number; activated:boolean; endedAt:number; reason:string; members:Record<string,CallMember>; epoch:number; room:string; roomMade:boolean; retired:string[]; lastPersist:number; receipts:Record<string,string> }
const live=(m:CallMember)=>m.status==='joined'||m.status==='ringing';
const person=(m:CallMember):CallPerson=>({id:m.id,name:m.name,username:m.username});
export function checkCallInvite(nk:nkruntime.Nakama,actor:string,target:string,others:string[]=[]){
 const graph:Record<string,nkruntime.Friend[]>={};
 for(const peer of [actor,...others].filter((id,i,all)=>all.indexOf(id)===i)){
  socialAllowed(nk,peer,target,graph);
  if(!areSocialFriends(nk,peer,target,graph))throw Error('Everyone must be accepted friends to share a call.');
  if(peer!==actor&&callPreferences(nk,peer).incoming==='nobody')throw Error('A participant is not accepting new callers.');
 }
 if(callPreferences(nk,target).incoming==='nobody')throw Error('This friend is not accepting calls.');
}
function checkBlocks(nk:nkruntime.Nakama,state:PhoneCallState){
 const list=Object.values(state.members).filter(live),graph:Record<string,nkruntime.Friend[]>={};
 for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++)socialAllowed(nk,list[i].id,list[j].id,graph);
}
function note(nk:nkruntime.Nakama,state:PhoneCallState,event:string,targets=Object.values(state.members).filter(live).map(m=>m.id)){
 if(targets.length)nk.notificationsSend(targets.map(userId=>({userId,subject:event==='ringing'?'Incoming call':'Call updated',content:{callId:state.id,event,from:state.members[state.ownerId].name},code:113,senderId:state.ownerId,persistent:false})));
}
function cleanup(ctx:nkruntime.Context,nk:nkruntime.Nakama,state:PhoneCallState){
 state.retired=state.retired.filter(room=>{try{manageCallRoom(ctx,nk,'DeleteRoom',room);return false;}catch(_e){return true;}});
}
function persist(nk:nkruntime.Nakama,state:PhoneCallState){
 if(!state.activated)return;
 const owner=person(state.members[state.ownerId]),participants=Object.values(state.members).map(person),now=Date.now();
 const writes=Object.values(state.members).map(member=>{
  let outcome:CallHistory['outcome']='active';
  if(member.status==='missed')outcome='missed';else if(member.status==='declined')outcome='declined';
  else if(member.status==='left'||state.endedAt)outcome=state.startedAt?'ended':'cancelled';
  const value={id:state.id,owner,participants,createdAt:state.createdAt,startedAt:state.startedAt,endedAt:member.leftAt||state.endedAt||0,incoming:member.id!==state.ownerId,outcome,unread:false,reason:state.reason,heartbeat:now};
  return{...callKey('call_history',state.id,member.id),value,permissionRead:0 as const,permissionWrite:0 as const};
 });
 nk.storageWrite(writes);state.lastPersist=now;
}
function end(ctx:nkruntime.Context,nk:nkruntime.Nakama,state:PhoneCallState,reason:string){
 if(state.endedAt)return;
 state.endedAt=Date.now();state.reason=reason;
 note(nk,state,'ended');
 for(const m of Object.values(state.members))releaseCallSlot(nk,m.id,state.id);
 if(state.roomMade&&!state.retired.includes(state.room))state.retired.push(state.room);
 state.roomMade=false;persist(nk,state);cleanup(ctx,nk,state);
}
function rotate(ctx:nkruntime.Context,nk:nkruntime.Nakama,state:PhoneCallState){
 if(state.roomMade)state.retired.push(state.room);
 state.epoch++;state.room='private-call-'+nk.uuidv4();state.roomMade=false;
 note(nk,state,'rotated');cleanup(ctx,nk,state);
}
function expire(ctx:nkruntime.Context,nk:nkruntime.Nakama,state:PhoneCallState){
 if(state.endedAt){cleanup(ctx,nk,state);return;}
 const now=Date.now();let changed=false,left=false;
 for(const m of Object.values(state.members)){
  if(m.status==='ringing'&&now-m.invitedAt>=CALL_RING_MS){
   m.status='missed';m.leftAt=now;releaseCallSlot(nk,m.id,state.id);changed=true;
   nk.notificationSend(m.id,'Missed call',{callId:state.id,from:state.members[state.ownerId].name},114,state.ownerId,true);
  }else if(m.status==='joined'&&now-m.lastSeen>CALL_LEASE_MS){m.status='left';m.leftAt=now;releaseCallSlot(nk,m.id,state.id);changed=left=true;}
 }
 const alive=Object.values(state.members).filter(live),joined=alive.filter(m=>m.status==='joined');
 if(!joined.length||alive.length<2){end(ctx,nk,state,state.startedAt?'Call ended':'No answer');return;}
 if(left)rotate(ctx,nk,state);else if(changed)note(nk,state,'updated');
 if(changed)persist(nk,state);
}
function view(state:PhoneCallState,actor:string):CallView|null {
 const self=state.members[actor];if(!self||!live(self)||state.endedAt)return null;
 return{id:state.id,epoch:state.epoch,ownerId:state.ownerId,createdAt:state.createdAt,startedAt:state.startedAt,selfStatus:self.status as 'joined'|'ringing',participants:Object.values(state.members).filter(live).map(({lastSeen,invitedBy,leftAt,...m})=>m),ringUntil:self.status==='ringing'?self.invitedAt+CALL_RING_MS:state.createdAt+CALL_RING_MS,serverNow:Date.now(),mediaBlocked:state.retired.length>0};
}
export function phoneCallInit(ctx:nkruntime.Context,_log:nkruntime.Logger,nk:nkruntime.Nakama,params:Record<string,any>){
 const ids=[params.owner,...params.targets] as string[];
 const users=nk.usersGetId(ids);if(users.length!==ids.length)throw Error('A participant is unavailable.');
 const now=Date.now(),members:Record<string,CallMember>={};
 for(const u of users)members[u.userId]={id:u.userId,name:u.displayName||u.username,username:u.username,status:u.userId===params.owner?'joined':'ringing',invitedAt:now,lastSeen:now,invitedBy:params.owner};
 const state:PhoneCallState={id:ctx.matchId||'',ownerId:params.owner,createdAt:now,startedAt:0,activated:false,endedAt:0,reason:'',members,epoch:1,room:'private-call-'+nk.uuidv4(),roomMade:false,retired:[],lastPersist:0,receipts:{}};
 return{state,tickRate:1,label:JSON.stringify({kind:'phone_call'})};
}
export function phoneCallJoinAttempt(_ctx:nkruntime.Context,_log:nkruntime.Logger,_nk:nkruntime.Nakama,_d:nkruntime.MatchDispatcher,_t:number,state:PhoneCallState){return{state,accept:false,rejectMessage:'Use the private phone call controls.'};}
export function phoneCallJoin(_c:nkruntime.Context,_l:nkruntime.Logger,_n:nkruntime.Nakama,_d:nkruntime.MatchDispatcher,_t:number,state:PhoneCallState){return{state};}
export function phoneCallLeave(_c:nkruntime.Context,_l:nkruntime.Logger,_n:nkruntime.Nakama,_d:nkruntime.MatchDispatcher,_t:number,state:PhoneCallState){return{state};}
export function phoneCallLoop(ctx:nkruntime.Context,_l:nkruntime.Logger,nk:nkruntime.Nakama,_d:nkruntime.MatchDispatcher,tick:number,state:PhoneCallState){
 if(!state.activated)return tick>10?null:{state};
 expire(ctx,nk,state);if(state.endedAt&&Date.now()-state.endedAt>3000&&!state.retired.length)return null;
 if(!state.endedAt&&Date.now()-state.lastPersist>10000)persist(nk,state);
 return{state};
}
export function phoneCallTerminate(ctx:nkruntime.Context,_l:nkruntime.Logger,nk:nkruntime.Nakama,_d:nkruntime.MatchDispatcher,_t:number,state:PhoneCallState){end(ctx,nk,state,'Server restarted');return{state};}
function handleCallSignal(ctx:nkruntime.Context,_log:nkruntime.Logger,nk:nkruntime.Nakama,_d:nkruntime.MatchDispatcher,_tick:number,state:PhoneCallState,data:string){
 const request=JSON.parse(data),actor=String(request.actor||''),self=state.members[actor],action=String(request.action||'');
 if(!self)throw Error('You are not a participant in this call.');
 if(action==='start'){
  if(actor!==state.ownerId)throw Error('Only the caller can start this call.');
  if(!state.activated&&!state.endedAt){
   state.id=String(request.callId);
   try{for(const m of Object.values(state.members).filter(m=>m.id!==actor))checkCallInvite(nk,actor,m.id,Object.keys(state.members).filter(id=>id!==actor&&id!==m.id));}
   catch(e){end(ctx,nk,state,'Call unavailable');throw e;}
   state.activated=true;persist(nk,state);note(nk,state,'ringing',Object.keys(state.members).filter(id=>id!==actor));
  }
  return{state,data:JSON.stringify(view(state,actor))};
 }
 if(!state.activated)throw Error('Call is being created. Try again.');
 expire(ctx,nk,state);
 if(action==='state'){
  if(self.status==='joined'&&!state.endedAt&&request.heartbeat!==false)self.lastSeen=Date.now();
  return{state,data:JSON.stringify(view(state,actor))};
 }
 if(action==='revalidate'){
  try{checkBlocks(nk,state);}catch(_e){end(ctx,nk,state,'Participants can no longer share this call.');}
  return{state,data:'null'};
 }
 if(!live(self)||state.endedAt)throw Error('This call has ended for you.');
 try{checkBlocks(nk,state);}catch(_e){end(ctx,nk,state,'Participants can no longer share this call.');throw Error('This call is unavailable.');}
 self.lastSeen=Date.now();
 if(action==='accept'){
  if(self.status!=='ringing')throw Error('There is no incoming call to accept.');
  checkCallInvite(nk,self.invitedBy,actor,Object.values(state.members).filter(m=>live(m)&&m.id!==actor&&m.id!==self.invitedBy).map(m=>m.id));
  self.status='joined';self.joinedAt=Date.now();state.startedAt ||= Date.now();note(nk,state,'updated');persist(nk,state);
 }else if(action==='decline'||action==='leave'){
  if(action==='decline'&&self.status!=='ringing')throw Error('Only an incoming invitation can be declined.');
  const hadMedia=self.status==='joined'&&!!state.startedAt;
  self.status=action==='decline'?'declined':'left';self.leftAt=Date.now();releaseCallSlot(nk,actor,state.id);
  const remaining=Object.values(state.members).filter(live);
  if(remaining.length<2||!remaining.some(m=>m.status==='joined'))end(ctx,nk,state,action==='decline'?'Call declined':state.startedAt?'Call ended':'Call cancelled');
  else{if(hadMedia)rotate(ctx,nk,state);else note(nk,state,'updated');persist(nk,state);}
 }else if(action==='add'){
  if(self.status!=='joined'||!state.startedAt)throw Error('Connect the call before adding someone.');
  const target=String(request.target),nonce=String(request.nonce),signature='add:'+target;
  if(state.receipts[nonce]){if(state.receipts[nonce]!==signature)throw Error('This request was already used.');return{state,data:JSON.stringify(view(state,actor))};}
  const existing=state.members[target];
  if(existing&&live(existing))return{state,data:JSON.stringify(view(state,actor))};
  if(Object.values(state.members).filter(live).length>=CALL_LIMIT)throw Error('Calls are limited to eight people.');
  if(Object.keys(state.members).length>=32&&!existing)throw Error('Start a new call before inviting more people.');
  const peers=Object.values(state.members).filter(live).map(m=>m.id);
  checkCallInvite(nk,actor,target,peers.filter(id=>id!==actor));
  const user=nk.usersGetId([target])[0];if(!user)throw Error('This friend is unavailable.');
  const slot=callRead(nk,'call_current','active',target);
  if(slot?.value.callId&&nk.matchGet(String(slot.value.callId)))throw Error('This friend is already in another call.');
  const index=callRead(nk,'call_private','index',target),ids=Array.isArray(index?.value.ids)?index.value.ids:[];
  nk.storageWrite([
   {...callKey('call_current','active',target),value:{callId:state.id},version:slot?.version||'*',permissionRead:0,permissionWrite:0},
   {...callKey('call_private','index',target),value:{ids:[state.id,...ids.filter((id:string)=>id!==state.id)].slice(0,50)},version:index?.version||'*',permissionRead:0,permissionWrite:0},
  ]);
  state.members[target]={id:target,name:user.displayName||user.username,username:user.username,status:'ringing',invitedAt:Date.now(),lastSeen:Date.now(),invitedBy:actor};
  if(Object.keys(state.receipts).length>=128)delete state.receipts[Object.keys(state.receipts)[0]];
  state.receipts[nonce]=signature;persist(nk,state);note(nk,state,'ringing',[target]);note(nk,state,'updated',peers);
 }else if(action==='token'){
  if(self.status!=='joined'||!state.startedAt)throw Error('Accept this call before joining its audio.');
  if(request.epoch!==state.epoch)throw Error('The private room changed. Retry the call connection.');
  cleanup(ctx,nk,state);if(state.retired.length)throw Error('The previous private room is still closing. Retry shortly.');
  if(!state.roomMade){manageCallRoom(ctx,nk,'CreateRoom',state.room);state.roomMade=true;}
  const config=mediaConfig(ctx),now=Math.floor(Date.now()/1000);
  const token=signMediaToken(nk,{iss:config.key,sub:actor,name:self.name,nbf:now-1,exp:now+90,video:{room:state.room,roomJoin:true,canPublish:true,canPublishSources:['microphone'],canSubscribe:true,canPublishData:false}},config.secret);
  return{state,data:JSON.stringify({url:config.url,token,room:state.room,epoch:state.epoch} as CallToken)};
 }else throw Error('Unknown call action.');
 return{state,data:JSON.stringify(view(state,actor))};
}

/** A rejected request must not throw out of matchSignal: Nakama stops that match. */
export function phoneCallSignal(ctx:nkruntime.Context,log:nkruntime.Logger,nk:nkruntime.Nakama,dispatcher:nkruntime.MatchDispatcher,tick:number,state:PhoneCallState,data:string){
 try{return handleCallSignal(ctx,log,nk,dispatcher,tick,state,data);}
 catch(error){return{state,data:JSON.stringify({callError:error instanceof Error?error.message:'Call request refused.'})};}
}
