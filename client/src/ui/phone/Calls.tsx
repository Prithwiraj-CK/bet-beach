import {useEffect,useState} from 'react';
import type {CallPreferences} from '@afterlife/shared';
import {calls,useCalls} from '../../net/calls';
import {openPhone,useSocial} from '../../net/social';
import {useUI} from '../../game/store';

const action=(targets:string[])=>{openPhone('calls');void calls.start(targets);};
export const startFriendCall=action;
const withMedia=(fn:(m:typeof import('../../voice/calls'))=>void)=>void import('../../voice/calls').then(fn).catch(()=>useUI.getState().toast('Call audio could not load.','warn'));
function useClock(){const [now,setNow]=useState(Date.now());useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);return now;}
export default function Calls(){
 const state=useCalls(),friends=useSocial(s=>s.people),[target,setTarget]=useState(''),now=useClock();
 useEffect(()=>{calls.watch(true);void calls.read().catch(()=>{});return()=>calls.watch(false);},[]);
 const current=state.current,others=current?.participants.filter(p=>p.id!==state.userId)||[];
 const elapsed=current?.startedAt?Math.max(0,Math.floor((now-current.startedAt)/1000)):0;
 return <><h3>Calls</h3>
  {state.error&&<p role="alert" className="form-error">{state.error}</p>}
  {state.media.error&&<p role="alert" className="form-error">{state.media.error}</p>}
  {current?<section className="phone-call" aria-label="Current call">
   <div className="phone-call-avatar" aria-hidden="true">{Array.from(others[0]?.name||'?')[0]}</div>
   <h4>{others.map(p=>p.name).join(', ')}</h4>
   <p role="status">{current.selfStatus==='ringing'?'Incoming call':!current.startedAt?'Calling…':current.mediaBlocked?'Securing the new room…':!state.consent?'Tap Resume call to connect audio':state.media.status==='on'?`Connected · ${Math.floor(elapsed/60)}:${String(elapsed%60).padStart(2,'0')}`:'Connecting audio…'}</p>
   {current.selfStatus==='ringing'?<><p className="muted small">Answer within {Math.max(0,Math.ceil((current.ringUntil-current.serverNow-(now-stateClock(current)))/1000))} seconds. Answering turns on your microphone.</p><div className="phone-actions"><button className="btn primary" disabled={state.busy} onClick={()=>void calls.action('accept',{callId:current.id})}>Answer call</button><button className="btn call-end" onClick={()=>void calls.action('decline',{callId:current.id})}>Decline call</button></div></>
   :<>
    {!state.consent&&current.startedAt>0&&<button className="btn primary" onClick={()=>calls.resume()}>Resume call</button>}
    {current.startedAt>0&&<ul className="phone-list">{current.participants.map(p=><li key={p.id} className="phone-member"><span>{p.name}{p.id===state.userId?' (you)':''}</span><small>{p.status==='ringing'?'Ringing':'Accepted'}</small></li>)}</ul>}
    <div className="phone-actions">{state.media.status==='on'&&<button className="btn" onClick={()=>withMedia(m=>void m.callMedia.mute())}>{state.media.muted?'Unmute call microphone':'Mute call microphone'}</button>}
     {current.startedAt>0&&state.consent&&!state.media.audioReady&&<button className="btn" onClick={()=>withMedia(m=>m.callMedia.enableAudio())}>Enable call audio</button>}
     <button className="btn call-end" onClick={()=>void calls.leave()}>{current.startedAt?'Leave call':'Cancel call'}</button></div>
    {current.startedAt>0&&<><label>Call volume<input aria-label="Call volume" type="range" min="0" max="1" step=".05" value={state.preferences.volume} onChange={e=>useCalls.setState({preferences:{...state.preferences,volume:Number(e.target.value)}})} onPointerUp={()=>void calls.settings(useCalls.getState().preferences).catch(()=>useUI.getState().toast('Volume could not save.','warn'))} onKeyUp={()=>void calls.settings(useCalls.getState().preferences).catch(()=>useUI.getState().toast('Volume could not save.','warn'))}/></label>
     <output className="small muted" data-call-audio-level={state.media.level.toFixed(5)}>{state.media.peers} connected audio {state.media.peers===1?'peer':'peers'}{state.media.level>.002?' · Receiving sound':''}</output>
     {current.participants.length<8&&<form className="phone-search" onSubmit={e=>{e.preventDefault();void calls.action('add',{callId:current.id,target});setTarget('');}}><label>Add friend<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose friend</option>{friends.filter(p=>p.state===0&&!current.participants.some(m=>m.id===p.id)).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button className="btn" disabled={!target||state.busy}>Add to call</button></form>}
     <p className="small muted">Private audio follows you anywhere in the game. Nearby microphone is paused. Everyone added must be accepted friends with everyone in this call.</p></>}
   </>}
  </section>:<><p className="muted">Call accepted friends, wherever they are in the world.</p><form className="phone-search" onSubmit={e=>{e.preventDefault();action([target]);}}><label>Call a friend<select value={target} onChange={e=>setTarget(e.target.value)}><option value="">Choose friend</option>{friends.filter(p=>p.state===0).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button className="btn primary" disabled={!target||state.busy}>Start call</button></form></>}
  <h4>Recent calls</h4>{!state.history.length&&<p className="muted small">Your calls and missed invitations will appear here.</p>}
  <ul className="phone-list">{state.history.map(h=><li className="phone-person" key={h.id}><strong>{h.participants.filter(p=>p.id!==state.userId).map(p=>p.name).join(', ')}</strong><p className="small muted">{h.incoming?'Incoming':'Outgoing'} · {h.outcome} · {new Date(h.createdAt).toLocaleString()}{h.unread?' · Unread':''}</p>{!current&&h.participants.some(p=>p.id!==state.userId&&friends.some(f=>f.id===p.id&&f.state===0))&&<button className="btn" disabled={state.busy} onClick={()=>action(h.participants.filter(p=>p.id!==state.userId&&friends.some(f=>f.id===p.id&&f.state===0)).map(p=>p.id))}>Call again</button>}</li>)}</ul>
 </>;
}
// Capture an arrival timestamp per view; the server owns the actual ringing deadline.
const arrivals=new WeakMap<object,number>();
function stateClock(view:object){let at=arrivals.get(view);if(!at){at=Date.now();arrivals.set(view,at);}return at;}
export function CallNotice(){
 const current=useCalls(s=>s.current),showPhone=useUI(s=>s.showPhone),busy=useCalls(s=>s.busy),userId=useCalls(s=>s.userId);
 if(!current||showPhone)return null;
 const names=current.participants.filter(p=>p.id!==userId).map(p=>p.name).join(', ');
 return <aside className="call-notice panel" aria-label={current.selfStatus==='ringing'?'Incoming call':'Active private call'}><div><strong>{current.selfStatus==='ringing'?'Incoming call':'Private call'}</strong><span>{names}</span></div><button className="btn" onClick={()=>openPhone('calls')}>Open call</button>{current.selfStatus==='ringing'?<><button className="btn primary" disabled={busy} onClick={()=>void calls.action('accept',{callId:current.id})}>Answer call</button><button className="btn" onClick={()=>void calls.action('decline',{callId:current.id})}>Decline call</button></>:<button className="btn" onClick={()=>void calls.leave()}>Leave call</button>}</aside>;
}
export function CallSettings(){
 const prefs=useCalls(s=>s.preferences),[draft,setDraft]=useState<CallPreferences>(prefs),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>setDraft(prefs),[prefs.incoming,prefs.proximity,prefs.volume]);
 return <><h4>Private calls</h4><form className="game-form" onSubmit={e=>{e.preventDefault();setBusy(true);setError('');void calls.settings(draft).then(()=>useUI.getState().toast('Call settings saved.')).catch(()=>setError('Call settings could not save.')).finally(()=>setBusy(false));}}><label>Incoming calls<select aria-label="Incoming calls" value={draft.incoming} onChange={e=>setDraft({...draft,incoming:e.target.value as CallPreferences['incoming']})}><option value="friends">Accepted friends</option><option value="nobody">Nobody</option></select></label><label>Nearby voices during a call<select value={draft.proximity} onChange={e=>setDraft({...draft,proximity:e.target.value as CallPreferences['proximity']})}><option value="quiet">Quiet</option><option value="normal">Normal</option><option value="off">Off</option></select></label><p className="small muted">Your nearby microphone pauses during private calls. Blocking ends a shared call.</p><button className="btn" disabled={busy}>Save call settings</button>{error&&<p className="form-error" role="alert">{error}</p>}</form></>;
}
