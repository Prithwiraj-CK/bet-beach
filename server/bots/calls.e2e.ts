/** Disposable backend only: native authorization, races and real ring timeout. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Bot,client,sleep} from './bot';
const players=Array.from({length:10},(_,i)=>new Bot('call'+i+'_'+Date.now().toString(36))),[a,b,c,d]=players;
let checks=0;
const check=(ok:unknown,label:string)=>{assert.ok(ok,label);checks++;console.log('✔ '+label);};
const rpc=async(p:Bot,name:string,data:object)=>(await client.rpc(p.session,name,data)).payload as any;
const state=(p:Bot)=>rpc(p,'call_state',{});
const start=(p:Bot,targets:Bot[],nonce=randomUUID())=>rpc(p,'call_start',{targets:targets.map(x=>x.session.user_id),nonce});
const act=(p:Bot,action:string,callId:string,extra:object={})=>rpc(p,'call_action',{action,callId,...extra});
const token=(p:Bot,callId:string,epoch=1)=>rpc(p,'call_token',{callId,epoch});
async function denied(fn:()=>Promise<unknown>,label:string){let refused=false;try{await fn();}catch{refused=true;}check(refused,label);}
async function friends(x:Bot,y:Bot){await client.addFriends(x.session,[y.session.user_id!]);await client.addFriends(y.session,[x.session.user_id!]);}
try{
 await Promise.all(players.map(p=>p.connect()));
 await d.join();await denied(()=>act(d,'leave',d.matchId),'call actions cannot target an unrelated resort coordinator');
 const resort=await client.rpc(d.session,'match_stats',{matchId:d.matchId});check(!!resort.payload,'the resort remains available after a forged call action');
 await denied(()=>start(a,[b]),'strangers cannot ring a private call');
 await denied(()=>client.writeStorageObjects(a.session,[{collection:'call_current',key:'active',value:{callId:'forged'},permission_read:1,permission_write:1}]),'clients cannot forge call membership');
 await friends(a,b);await friends(a,c);await friends(b,c);await friends(a,d);
 await rpc(b,'call_action',{action:'settings',preferences:{incoming:'nobody',proximity:'quiet',volume:.8}});
 await denied(()=>start(a,[b]),'incoming privacy denies native call start');
 await rpc(b,'call_action',{action:'settings',preferences:{incoming:'friends',proximity:'quiet',volume:.8}});
 const nonce=randomUUID(),first=await start(a,[b],nonce),id=first.callId;
 check((await state(b)).current.selfStatus==='ringing','an accepted friend receives a server-owned invitation');
 check((await start(a,[b],nonce)).callId===id,'a retried start returns the same call');
 await denied(()=>start(a,[c],nonce),'a nonce cannot change its target');
 await denied(()=>start(c,[b]),'a ringing user cannot be reserved in a second call');
 await denied(()=>act(c,'accept',id),'an unrelated friend cannot accept by guessing a call ID');
 await denied(()=>rpc(c,'call_action',{action:'accept',callId:id,actor:b.session.user_id}),'payload identity cannot forge the signed-in participant');
 await denied(()=>token(b,id),'a ringing participant cannot receive audio credentials');
 await act(b,'accept',id);const connected=await state(a);
 check(connected.current.startedAt>0&&connected.current.participants.every((p:any)=>p.status==='joined'),'both participants are accepted before audio starts');
 const media=await token(a,id);const claims=JSON.parse(Buffer.from(media.token.split('.')[1],'base64url').toString());
 check(claims.sub===a.session.user_id&&claims.exp-claims.nbf<=91&&claims.video.canPublishSources.join()==='microphone'&&!claims.video.canPublishData,'audio tokens bind identity, microphone-only publication and a short expiry');
 await denied(()=>token(c,id),'nonmembers cannot mint private room tokens');
 await act(a,'add',id,{target:c.session.user_id,nonce:randomUUID()});await act(c,'accept',id);
 check((await state(c)).current.participants.length===3,'a connected caller can invite a third mutual friend');
 await denied(()=>act(b,'add',id,{target:d.session.user_id,nonce:randomUUID()}),'adding someone without friendship to all participants is refused');
 await act(b,'leave',id);const rotated=(await state(a)).current;
 check(rotated.epoch===2&&rotated.participants.length===2,'a departed member rotates the continuing audio room');
 await denied(()=>token(a,id,1),'old room generations cannot mint new credentials');
 await denied(()=>token(b,id,2),'departed users cannot mint credentials for continuing participants');
 check((await token(a,id,2)).room!==media.room,'continuing callers receive a different room from the old token');
 await client.blockFriends(c.session,[a.session.user_id!]);
 check(!(await state(a)).current&&!(await state(c)).current,'native blocking ends an already accepted call');
 check((await state(a)).history.some((h:any)=>h.id===id&&h.outcome==='ended'),'accepted call history persists after block termination');
 await denied(()=>client.deleteStorageObjects(a.session,{object_ids:[{collection:'call_private',key:'index'}]}),'clients cannot delete server call history indexes');
 // Fresh callers avoid conflating the call-start throttle with slot arbitration.
 const [e,f,g]=players.slice(4,7);await friends(e,f);await friends(e,g);await friends(f,g);
 const race=await Promise.allSettled([start(e,[g]),start(f,[g])]);
 check(race.filter(r=>r.status==='fulfilled').length===1,'concurrent callers atomically reserve a ringing user only once');
 const winner=(race.find(r=>r.status==='fulfilled') as PromiseFulfilledResult<any>).value.callId;
 await act(g,'decline',winner);check(!(await state(g)).current,'declining releases the current-call reservation');
 check((await state(g)).history.some((h:any)=>h.outcome==='declined'),'declined history survives without accepting audio');
 await sleep(11000);
 const ring=await start(e,[g]);await sleep(31000);
 const missed=await state(g);check(!missed.current&&missed.history.some((h:any)=>h.id===ring.callId&&h.outcome==='missed'&&h.unread),'the real 30-second deadline creates persistent unread missed history');
 await rpc(g,'call_action',{action:'read'});check(!(await state(g)).history.find((h:any)=>h.id===ring.callId).unread,'reading calls saves the missed-call read marker');
 const notes=await client.listNotifications(g.session,100);check(notes.notifications?.some(n=>n.code===114),'missed calls are also persistent native notifications');
 // All-pairs friendships are required by group privacy.
 const group=players.slice(0,8);await client.deleteFriends(c.session,[a.session.user_id!]);
 for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++)await friends(group[i],group[j]);
 const full=await start(a,group.slice(1));check((await state(a)).current.participants.length===8,'exactly eight concurrent participants are allowed');
 await act(b,'accept',full.callId);
 await denied(()=>act(a,'add',full.callId,{target:players[8].session.user_id,nonce:randomUUID()}),'a ninth participant is refused');
 await act(a,'leave',full.callId);for(const p of group.slice(1))await act(p,'leave',full.callId).catch(()=>{});
 await denied(()=>rpc(d,'call_action',{action:'settings',preferences:{incoming:'everyone',proximity:'quiet',volume:2}}),'invalid privacy and volume values are rejected');
 console.log(`Calls: ${checks} checks passed`);
}catch(e){console.error('Calls failed:',e instanceof Error?e.message:String((e as {message?:string;error?:string})?.message||(e as {error?:string})?.error||'unknown'));process.exitCode=1;}
finally{for(const p of players)p.socket?.disconnect(false);}
