/** Private, non-spatial call audio. Tokens and room identity come only from Nakama. */
import type {Session} from '@heroiclabs/nakama-js';
import type {CallView,CallPreferences,CallToken} from '@afterlife/shared';
import type {Room,LocalAudioTrack,RemoteTrack} from 'livekit-client';
import {calls,useCalls} from '../net/calls';
import {voice} from './voice';
import {voiceStep} from './setup';
interface Peer {source:MediaStreamAudioSourceNode;gain:GainNode;analyser:AnalyserNode;element:HTMLAudioElement}
class CallMedia {
 private key=''; private room:Room|null=null; private setup:AbortController|null=null;
 private track:LocalAudioTrack|null=null; private stream:MediaStream|null=null; private tone:OscillatorNode|null=null;
 private peers=new Map<string,Peer>(); private meter:ReturnType<typeof setInterval>|undefined;
 private closing:Promise<void>=Promise.resolve();
 private volume=.8; private muted=false; private mutedKey=''; private pending=false;
 update(session:Session,call:CallView,prefs:CallPreferences){
  this.volume=prefs.volume;
  for(const p of this.peers.values())p.gain.gain.value=this.volume;
  void voice.holdForCall(true,prefs.proximity==='off'?0:prefs.proximity==='quiet'?.2:1);
  const key=session.user_id+':'+call.id+':'+call.epoch;
  if(call.mediaBlocked){this.dispose();return;}
  if(this.key===key)return;
  this.dispose();this.key=key;
  this.mutedKey='afterlife.callMuted.'+session.user_id+'.'+call.id;
  try{this.muted=sessionStorage.getItem(this.mutedKey)==='yes';}catch{this.muted=false;}
  void this.join(call,key);
 }
 private state(patch:Partial<ReturnType<typeof useCalls.getState>['media']>){useCalls.setState(s=>({media:{...s.media,...patch}}));}
 private async join(call:CallView,key:string){
  const controller=new AbortController();this.setup=controller;const signal=controller.signal;
  const current=()=>this.key===key&&!signal.aborted;
  this.state({status:'connecting',muted:this.muted,error:'',level:0});
  try{
   await voiceStep(this.closing,'connection',signal);
   if(!current())return;
   const ctx=calls.audioContext;
   if(!ctx)throw Error('audio');
   await voiceStep(ctx.resume(),'audio',signal);
   if(ctx.state!=='running')throw Error('audio');
   this.state({audioReady:true});
   await voice.holdForCall(true,useCalls.getState().preferences.proximity==='off'?0:useCalls.getState().preferences.proximity==='quiet'?.2:1);
   const token=await voiceStep(calls.token(call),'token',signal) as CallToken;
   if(!current()||token.epoch!==call.epoch)return;
   const {Room,RoomEvent,LocalAudioTrack,Track}=await voiceStep(import('livekit-client'),'library',signal);
   if(!current())return;
   const room=new Room({adaptiveStream:false,dynacast:false});this.room=room;
   room.on(RoomEvent.TrackSubscribed,(track,_pub,person)=>{if(this.room===room)this.subscribe(person.identity,track);})
    .on(RoomEvent.TrackUnsubscribed,(_track,_pub,person)=>{if(this.room===room)this.detach(person.identity);})
    .on(RoomEvent.ParticipantDisconnected,person=>{if(this.room===room)this.detach(person.identity);})
    .on(RoomEvent.Disconnected,()=>{if(this.room!==room)return;this.dispose();void calls.refresh();})
    .on(RoomEvent.Reconnecting,()=>{if(this.room===room)this.state({status:'connecting'});})
    .on(RoomEvent.Reconnected,()=>{if(this.room===room)this.state({status:'on'});});
   await voiceStep(room.connect(token.url,token.token,{autoSubscribe:true,websocketTimeout:12000,peerConnectionTimeout:15000,maxRetries:1}),'connection',signal,()=>void room.disconnect().catch(()=>{}));
   if(!current())return;
   let stream:MediaStream;
   if(new URLSearchParams(location.search).get('fakeMic')==='1'){
    const osc=ctx.createOscillator(),gain=ctx.createGain(),dest=ctx.createMediaStreamDestination();gain.gain.value=.05;osc.frequency.value=330;osc.connect(gain).connect(dest);osc.start();this.tone=osc;stream=dest.stream;
   }else stream=await voiceStep(navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false}),'microphone',signal,s=>s.getTracks().forEach(t=>t.stop()));
   if(!current()){stream.getTracks().forEach(t=>t.stop());return;}
   this.stream=stream;const track=new LocalAudioTrack(stream.getAudioTracks()[0]);this.track=track;
   if(this.muted){track.mediaStreamTrack.enabled=false;await track.mute();}
   await voiceStep(room.localParticipant.publishTrack(track,{source:Track.Source.Microphone}),'publish',signal);
   if(!current())return;
   this.state({status:'on',muted:this.muted,error:''});
   this.meter=setInterval(()=>this.measure(),250);
  }catch(e){if(!current())return;this.dispose();this.state({status:'error',error:e instanceof Error&&e.name==='NotAllowedError'?'Microphone permission is blocked. Allow it in browser settings, then call again.':'Call audio could not connect. Check your microphone and connection, then call again.'});await calls.leave('audio-setup');}
 }
 private subscribe(id:string,track:RemoteTrack){
  const ctx=calls.audioContext;if(track.kind!=='audio'||!ctx)return;
  this.detach(id);const stream=new MediaStream([track.mediaStreamTrack]),element=new Audio();element.srcObject=stream;element.muted=true;void element.play().catch(()=>{});
  const source=ctx.createMediaStreamSource(stream),gain=ctx.createGain(),analyser=ctx.createAnalyser();analyser.fftSize=512;gain.gain.value=this.volume;
  source.connect(gain).connect(analyser).connect(ctx.destination);
  this.peers.set(id,{source,gain,analyser,element});this.state({peers:this.peers.size});
 }
 private detach(id:string){const p=this.peers.get(id);if(!p)return;p.source.disconnect();p.gain.disconnect();p.analyser.disconnect();p.element.pause();p.element.srcObject=null;this.peers.delete(id);this.state({peers:this.peers.size});}
 private measure(){let energy=0;const data=new Float32Array(256);for(const p of this.peers.values()){p.analyser.getFloatTimeDomainData(data);for(const value of data)energy+=value*value;}this.state({level:Math.sqrt(energy/data.length),audioReady:calls.audioContext?.state==='running'});}
 async mute(){if(this.pending||!this.track)return;this.pending=true;const track=this.track,key=this.key,next=!this.muted;this.muted=next;try{sessionStorage.setItem(this.mutedKey,next?'yes':'no');}catch{}try{if(next)track.mediaStreamTrack.enabled=false;await(next?track.mute():track.unmute());if(this.key!==key)return;this.muted=next;try{sessionStorage.setItem(this.mutedKey,next?'yes':'no');}catch{}this.state({muted:next});}catch{this.state({error:'The microphone could not change. Leave and call again.'});}finally{this.pending=false;}}
 enableAudio(){calls.primeAudio();this.state({audioReady:calls.audioContext?.state==='running'});}
 private dispose(){this.key='';this.setup?.abort();this.setup=null;if(this.meter)clearInterval(this.meter);this.meter=undefined;const room=this.room;this.room=null;this.track?.stop();this.track=null;this.stream?.getTracks().forEach(t=>t.stop());this.stream=null;this.tone?.stop();this.tone=null;for(const id of [...this.peers.keys()])this.detach(id);this.closing=Promise.all([this.closing,room?.disconnect().catch(()=>{})]).then(()=>{});this.state({status:'off',peers:0,level:0});}
 async close(keepNearbyPaused=false){this.dispose();const proximity=useCalls.getState().preferences.proximity;await voice.holdForCall(keepNearbyPaused,proximity==='off'?0:proximity==='quiet'?.2:1);}
}
export const callMedia=new CallMedia();
