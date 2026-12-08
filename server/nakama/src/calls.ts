import {CALL_LIMIT} from '@afterlife/shared';
import type {CallPreferences,CallStateResult} from '@afterlife/shared';
import {socialRate} from './social';
import {checkCallInvite} from './callMatch';
import {callRead,callKey,callWrite,callPreferences,callHistory,currentCallId,releaseCallSlot} from './callStore';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const id=(value:unknown)=>{if(typeof value!=='string'||!UUID.test(value))throw Error('Invalid friend or request.');return value;};
function actor(ctx:nkruntime.Context){if(!ctx.userId)throw Error('Sign in first.');return ctx.userId;}
function body(payload:string){if(payload.length>4096)throw Error('Request too large.');return JSON.parse(payload||'{}');}
function signal(nk:nkruntime.Nakama,callId:string,request:object){
 if(callId.length>180)throw Error('Invalid call.');
 const result=nk.matchSignal(callId,JSON.stringify(request));
 const parsed=JSON.parse(result||'null');if(parsed?.callError)throw Error(String(parsed.callError));
 return result;
}
export function rpcCallStart(ctx:nkruntime.Context,_l:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
 const userId=actor(ctx),req=body(payload),nonce=id(req.nonce);
 if(!Array.isArray(req.targets)||!req.targets.length||req.targets.length>=CALL_LIMIT)throw Error('Choose one to seven friends.');
 const targets=req.targets.map(id).sort();if(new Set(targets).size!==targets.length||targets.includes(userId))throw Error('Choose distinct friends other than yourself.');
 socialRate(nk,userId,'call-start',5,30000);
 const previous=callRead(nk,'call_receipts',nonce,userId);
 if(previous){if(JSON.stringify(previous.value.targets)!==JSON.stringify(targets))throw Error('This call request was already used.');return JSON.stringify({callId:previous.value.callId});}
 for(const target of targets)checkCallInvite(nk,userId,target,targets.filter((peer:string)=>peer!==target));
 const ids=[userId,...targets],writes:nkruntime.StorageWriteRequest[]=[];
 for(const uid of ids){
  if(currentCallId(nk,uid))throw Error(uid===userId?'Leave your current call first.':'A friend is already in another call.');
 }
 const callId=nk.matchCreate('phone_call',{owner:userId,targets});
 for(const uid of ids){
  const slot=callRead(nk,'call_current','active',uid),index=callRead(nk,'call_private','index',uid),history=Array.isArray(index?.value.ids)?index.value.ids:[];
  if(slot?.value.callId&&nk.matchGet(String(slot.value.callId)))throw Error('A participant just joined another call.');
  writes.push({...callKey('call_current','active',uid),value:{callId},version:slot?.version||'*',permissionRead:0,permissionWrite:0},
   {...callKey('call_private','index',uid),value:{ids:[callId,...history.filter((v:string)=>v!==callId)].slice(0,50)},version:index?.version||'*',permissionRead:0,permissionWrite:0});
 }
 writes.push({...callKey('call_receipts',nonce,userId),value:{callId,targets},version:'*',permissionRead:0,permissionWrite:0});
 try{nk.storageWrite(writes);}catch(_e){
  const won=callRead(nk,'call_receipts',nonce,userId);
  if(won&&JSON.stringify(won.value.targets)===JSON.stringify(targets))return JSON.stringify({callId:won.value.callId});
  throw Error('A participant became busy. Try again.');
 }
 try{signal(nk,callId,{action:'start',actor:userId,callId});}
 catch(_e){for(const uid of ids)releaseCallSlot(nk,uid,callId);throw Error('The call could not start. Check privacy and try again.');}
 return JSON.stringify({callId});
}
export function rpcCallState(ctx:nkruntime.Context,_l:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
 const userId=actor(ctx),req=body(payload);socialRate(nk,userId,'call-state',30,10000);
 const callId=currentCallId(nk,userId);
 let current=null;
 if(callId){current=JSON.parse(signal(nk,callId,{action:'state',actor:userId,heartbeat:req.heartbeat!==false}));if(!current)releaseCallSlot(nk,userId,callId);}
 return JSON.stringify({current,preferences:callPreferences(nk,userId),...(req.history===false?{}:{history:callHistory(nk,userId)})} as CallStateResult);
}
export function rpcCallAction(ctx:nkruntime.Context,_l:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
 const userId=actor(ctx),req=body(payload),action=String(req.action||'');
 if(action!=='leave'&&action!=='decline')socialRate(nk,userId,'call-action',12,10000);
 if(action==='settings'){
  const p=req.preferences as CallPreferences;
  if(!p||!['friends','nobody'].includes(p.incoming)||!['quiet','normal','off'].includes(p.proximity)||typeof p.volume!=='number'||!isFinite(p.volume)||p.volume<0||p.volume>1)throw Error('Invalid call settings.');
  callWrite(nk,'call_private','preferences',userId,{incoming:p.incoming,proximity:p.proximity,volume:p.volume});return JSON.stringify({ok:true});
 }
 if(action==='read'){callWrite(nk,'call_private','read',userId,{at:Date.now()});return JSON.stringify({ok:true});}
 if(!['accept','decline','leave','add'].includes(action))throw Error('Unknown call action.');
 const callId=String(req.callId||'');if(!callId)throw Error('Choose a call.');
 if(currentCallId(nk,userId)!==callId)throw Error('This call is not active for your account.');
 if(action==='add'){id(req.target);id(req.nonce);socialRate(nk,userId,'call-add',5,30000);}
 return signal(nk,callId,{action,actor:userId,...(action==='add'?{target:req.target,nonce:req.nonce}:{})});
}
export function rpcCallToken(ctx:nkruntime.Context,_l:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
 const userId=actor(ctx),req=body(payload);socialRate(nk,userId,'call-token',12,30000);
 if(typeof req.callId!=='string'||!Number.isSafeInteger(req.epoch))throw Error('Invalid call.');
 if(currentCallId(nk,userId)!==req.callId)throw Error('This call is not active for your account.');
 return signal(nk,req.callId,{action:'token',actor:userId,epoch:req.epoch});
}
export function refreshBlockedCall(nk:nkruntime.Nakama,userId:string){
 const callId=currentCallId(nk,userId);if(callId)signal(nk,callId,{action:'revalidate',actor:userId});
}
