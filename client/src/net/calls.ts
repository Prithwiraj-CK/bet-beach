import {create} from 'zustand';
import {Client,type Session} from '@heroiclabs/nakama-js';
import {DEFAULT_CALL_PREFERENCES} from '@afterlife/shared';
import type {CallView,CallHistory,CallPreferences,CallStateResult} from '@afterlife/shared';
import {nakama,errorText} from './nakama';
import {canConnectCall,shouldPauseNearby} from '../voice/callPolicy';
import {useUI} from '../game/store';
// Room management can need two authenticated WAN requests during a rotation.
const callClient=new Client(nakama.serverkey,nakama.host,nakama.port,nakama.useSSL,15000);
interface CallsState { current:CallView|null; history:CallHistory[]; preferences:CallPreferences; userId:string; error:string; busy:boolean; consent:boolean; authorityAvailable:boolean; media:{status:'off'|'connecting'|'on'|'error';muted:boolean;audioReady:boolean;peers:number;level:number;error:string} }
const emptyMedia=()=>({status:'off' as const,muted:false,audioReady:false,peers:0,level:0,error:''});
export const useCalls=create<CallsState>(()=>({current:null,history:[],preferences:DEFAULT_CALL_PREFERENCES,userId:'',error:'',busy:false,consent:false,authorityAvailable:true,media:emptyMedia()}));
const profile=new URLSearchParams(location.search).get('profile')||'default';
class CallConnection {
 private session:Session|null=null;
 private generation=0;
 private revision=0;
 private timer:ReturnType<typeof setInterval>|undefined;
 private job:Promise<void>|null=null;
 private again=false;
 private historyNeeded=false;
 private watching=false;
 private left:string|null=null;
 private mediaModule:Promise<typeof import('../voice/calls')>|null=null;
 audioContext:AudioContext|null=null;
 private leaveKey(){return 'afterlife.callLeft.'+profile+'.'+this.session?.user_id;}
 private saveLeft(value:string|null){this.left=value;try{if(value)sessionStorage.setItem(this.leaveKey(),value);else sessionStorage.removeItem(this.leaveKey());}catch(_e){}}
 private key(callId:string){return 'afterlife.call.'+profile+'.'+this.session?.user_id+'.'+callId;}
 attach(session:Session){this.stop();this.session=session;try{this.left=sessionStorage.getItem(this.leaveKey());}catch(_e){}useCalls.setState({userId:session.user_id||''});void this.refresh(true);}
 stop(){this.generation++;this.session=null;this.job=null;this.again=false;this.left=null;this.watching=false;if(this.timer)clearInterval(this.timer);this.timer=undefined;useCalls.setState({current:null,history:[],preferences:DEFAULT_CALL_PREFERENCES,userId:'',error:'',busy:false,consent:false,authorityAvailable:true,media:emptyMedia()});this.syncMedia();}
 private signed(){if(!this.session)throw Error('Reconnect to the game first.');return this.session;}
 primeAudio(){if(!this.audioContext||this.audioContext.state==='closed')this.audioContext=new AudioContext();void this.audioContext.resume().catch(()=>{});}
 private consent(callId:string){try{return sessionStorage.getItem(this.key(callId))==='yes';}catch(_e){return false;}}
 private saveConsent(callId:string){try{sessionStorage.setItem(this.key(callId),'yes');}catch(_e){}useCalls.setState({consent:true});}
 watch(value:boolean){this.watching=value;if(value)void this.refresh(true);this.schedule();}
 private schedule(){if(this.session&&(useCalls.getState().current||this.watching||this.left||!useCalls.getState().authorityAvailable)){if(!this.timer)this.timer=setInterval(()=>void this.refresh(this.watching),2000);}else if(this.timer){clearInterval(this.timer);this.timer=undefined;}}
 notification(data:{callId?:string;event?:string},missed=false){
  this.revision++;
  const current=useCalls.getState().current;
  if(current?.id===data.callId&&data.event==='ended')useCalls.setState({current:null});
  else if(current&&current.id===data.callId&&data.event==='rotated')useCalls.setState({current:{...current,mediaBlocked:true}});
  if(missed)useUI.getState().toast('Missed call. Open Phone → Calls.');
  this.syncMedia();void this.refresh(true);
 }
 refresh(history=false):Promise<void>{
  this.historyNeeded ||= history;
  if(!this.session)return Promise.resolve();
  if(this.job){this.again=true;return this.job;}
  const session=this.session,gen=this.generation,revision=this.revision,include=this.historyNeeded||this.watching;this.historyNeeded=false;
  this.job=(async()=>{
   try{
    if(this.left){const leaving=this.left;try{await callClient.rpc(session,'call_action',{action:'leave',callId:leaving});if(gen!==this.generation)return;if(this.left===leaving)this.saveLeft(null);}catch(_e){if(gen!==this.generation)return;}}
    const result=await callClient.rpc(session,'call_state',{history:include,heartbeat:!this.left});
    if(gen!==this.generation)return;if(revision!==this.revision){this.again=true;return;}
    const state=result.payload as CallStateResult;
    if(this.left&&state.current?.id!==this.left)this.saveLeft(null);
    const current=state.current?.id===this.left?null:state.current;
    useCalls.setState({...state,current,authorityAvailable:true,consent:current?this.consent(current.id)&&!!this.audioContext:false,error:useCalls.getState().error.startsWith('Call authority')?'':useCalls.getState().error});
   }catch(_e){if(gen===this.generation){useCalls.setState({authorityAvailable:false,error:'Call authority is unavailable. Reconnecting…',media:{...useCalls.getState().media,status:'error',error:'Connection interrupted'}});this.syncMedia(true);}}
   finally{if(gen===this.generation){this.job=null;this.schedule();this.syncMedia();if(this.again){this.again=false;void this.refresh();}}}
  })();return this.job;
 }
 private syncMedia(forceStop=false){
  const state=useCalls.getState(),view=state.current;
  if(!this.mediaModule&&(!view?.startedAt||view.selfStatus!=='joined'||!state.consent))return;
  this.mediaModule ||= import('../voice/calls');
  void this.mediaModule.then(module=>{
   const s=useCalls.getState();
   if(!forceStop&&this.session&&s.current&&canConnectCall(s.current,s.consent,s.authorityAvailable))module.callMedia.update(this.session,s.current,s.preferences);
   else void module.callMedia.close(shouldPauseNearby(s.current,s.consent));
  }).catch(()=>{useCalls.setState({error:'Call audio files could not load. Leave and call again.'});});
 }
 async start(targets:string[]){
  if(useCalls.getState().busy)return;this.primeAudio();useCalls.setState({busy:true,error:'',media:emptyMedia()});const gen=this.generation;let stage='request';
  try{const result=await callClient.rpc(this.signed(),'call_start',{targets,nonce:crypto.randomUUID()});if(gen!==this.generation)return;stage='consent';this.saveConsent((result.payload as {callId:string}).callId);await this.refresh(true);}
  catch(e){console.warn('Call start failed',{stage,type:e instanceof Error?e.name:typeof e});if(gen===this.generation)useCalls.setState({error:await errorText(e)});}
  finally{if(gen===this.generation)useCalls.setState({busy:false});}
 }
 async action(action:'accept'|'decline'|'add',data:{callId:string;target?:string}){
  if(action==='accept')this.primeAudio();const gen=this.generation;useCalls.setState({busy:true,error:''});
  try{await callClient.rpc(this.signed(),'call_action',{action,...data,...(action==='add'?{nonce:crypto.randomUUID()}:{})});if(gen!==this.generation)return;if(action==='accept')this.saveConsent(data.callId);await this.refresh(true);}
  catch(e){if(gen===this.generation)useCalls.setState({error:await errorText(e)});}
  finally{if(gen===this.generation)useCalls.setState({busy:false});}
 }
 async leave(reason='user'){
  console.warn('Call leave diagnostic',{reason});
  const current=useCalls.getState().current;if(!current)return;
  this.saveLeft(current.id);useCalls.setState({current:null,consent:false});this.syncMedia();
  await this.refresh(true);
 }
 logout(){console.warn('Call leave diagnostic',{reason:'logout'});const id=useCalls.getState().current?.id,session=this.session;if(id&&session){this.saveLeft(id);void callClient.rpc(session,'call_action',{action:'leave',callId:id}).catch(()=>{});}this.stop();}
 async settings(preferences:CallPreferences){await callClient.rpc(this.signed(),'call_action',{action:'settings',preferences});await this.refresh(true);}
 async read(){await callClient.rpc(this.signed(),'call_action',{action:'read'});await this.refresh(true);}
 resume(){const current=useCalls.getState().current;if(current){useCalls.setState({error:''});this.primeAudio();this.saveConsent(current.id);this.syncMedia();}}
 async token(call:CallView){return (await callClient.rpc(this.signed(),'call_token',{callId:call.id,epoch:call.epoch})).payload;}
}
export const calls=new CallConnection();
