import {DEFAULT_CALL_PREFERENCES} from '@afterlife/shared';
import type {CallPreferences,CallHistory} from '@afterlife/shared';
export const CALL_SYSTEM='00000000-0000-0000-0000-000000000000';
export const callKey=(collection:string,key:string,userId:string)=>({collection,key,userId});
export function callRead(nk:nkruntime.Nakama,collection:string,key:string,userId:string){return nk.storageRead([callKey(collection,key,userId)])[0];}
export function callWrite(nk:nkruntime.Nakama,collection:string,key:string,userId:string,value:unknown){nk.storageWrite([{...callKey(collection,key,userId),value:value as nkruntime.StorageObject,permissionRead:0,permissionWrite:0}]);}
export function callPreferences(nk:nkruntime.Nakama,userId:string):CallPreferences {
 const p=callRead(nk,'call_private','preferences',userId)?.value;
 return{incoming:p?.incoming==='nobody'?'nobody':DEFAULT_CALL_PREFERENCES.incoming,proximity:p?.proximity==='normal'||p?.proximity==='off'?p.proximity:'quiet',volume:typeof p?.volume==='number'&&isFinite(p.volume)&&p.volume>=0&&p.volume<=1?p.volume:.8};
}
export function releaseCallSlot(nk:nkruntime.Nakama,userId:string,callId:string){
 const row=callRead(nk,'call_current','active',userId);
 if(row?.value.callId===callId)try{nk.storageDelete([{...callKey('call_current','active',userId),version:row.version}]);}catch(_e){/* a newer call reservation wins */}
}
export function currentCallId(nk:nkruntime.Nakama,userId:string):string|undefined {
 const row=callRead(nk,'call_current','active',userId),id=row?.value.callId;
 if(typeof id!=='string')return;
 if(nk.matchGet(id))return id;
 releaseCallSlot(nk,userId,id);
}
export function callHistory(nk:nkruntime.Nakama,userId:string):CallHistory[]{
 const index=callRead(nk,'call_private','index',userId)?.value.ids;
 if(!Array.isArray(index))return[];
 const seen=Number(callRead(nk,'call_private','read',userId)?.value.at||0);
 return nk.storageRead(index.slice(0,50).map(id=>callKey('call_history',String(id),userId))).map(row=>{
  const h=row.value as unknown as CallHistory&{heartbeat?:number};
  if(h.outcome==='active'&&!nk.matchGet(h.id)){
   h.outcome='interrupted';h.endedAt=Math.min(Date.now(),Number(h.heartbeat||h.startedAt||h.createdAt)+45000);h.reason='Connection interrupted';
  }
  h.unread=h.outcome==='missed'&&h.endedAt>seen;return h;
 }).sort((a,b)=>b.createdAt-a.createdAt).slice(0,25);
}
