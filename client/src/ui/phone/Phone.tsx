import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { SOCIAL_MESSAGE_LIMIT } from '@afterlife/shared';
import type { SocialConversation, SocialPerson, SocialPreferences } from '@afterlife/shared';
import { useUI } from '../../game/store';
import { clearKeys } from '../../game/input';
import { social, useSocial } from '../../net/social';
import { errorText } from '../../net/nakama';
import { game } from '../../net/game';
import { voice } from '../../voice/voice';
import { GraphicsSettings } from '../GraphicsSettings';
import { GameDialog } from '../GameDialog';
import {calls,useCalls} from '../../net/calls';
import './phone.css';
const Calls=lazy(()=>import('./Calls'));
const CallSettings=lazy(()=>import('./Calls').then(m=>({default:m.CallSettings})));
const startCall=(ids:string[])=>{useSocial.setState({app:'calls'});void calls.start(ids);};

const close=()=>useUI.getState().set({showPhone:false});
const time=(at:number)=>new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit'}).format(new Date(at));
const zone=(value:string)=>value==='sol-resort'?'Bet Beach':'Away from the resort';

type AppIcon='messages'|'friends'|'map'|'settings'|'home'|'calls';
function PhoneIcon({kind}:{kind:AppIcon}) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind==='messages'?<><path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z"/><path d="M7 9h10M7 13h6"/></>
    :kind==='friends'?<><circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 5a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v2"/></>
    :kind==='map'?<><path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16M15 5v16"/></>
    :kind==='calls'?<path d="M5 3h4l2 5-3 2a15 15 0 0 0 6 6l2-3 5 2v4c0 2-2 3-4 2C9 19 5 15 3 7c-1-2 0-4 2-4Z"/>
    :kind==='home'?<><path d="m3 11 9-8 9 8M5 10v11h14V10M9 21v-7h6v7"/></>
    :<><circle cx="12" cy="12" r="3"/><path d="m10 3-.7 3-2.4 1-2.6-1.5-2 3.5 2.1 2.1v2L2.3 15l2 3.5L6.9 17l2.4 1 .7 3h4l.7-3 2.4-1 2.6 1.5 2-3.5-2.1-1.9v-2l2.1-2.1-2-3.5L17.1 7l-2.4-1-.7-3Z"/></>}
  </svg>;
}
const goHome=()=>useSocial.setState({app:'home'});
function navigate(app:AppIcon) {
  if(app==='map'){close();clearKeys();useUI.getState().set({showMap:true});}
  else useSocial.setState({app});
}

function useTask() {
  const [pending,setPending]=useState(false),[error,setError]=useState('');
  async function run(fn:()=>Promise<unknown>){if(pending)return;setPending(true);setError('');try{await fn();}catch(e){setError(await errorText(e));}finally{setPending(false);}}
  return {pending,error,run};
}
export default function Phone() {
  const open=useUI(s=>s.showPhone),app=useSocial(s=>s.app),error=useSocial(s=>s.error);
  const status=useUI(s=>s.status),[now,setNow]=useState(()=>new Date());
  useEffect(()=>{if(open)void social.refresh();},[open]);
  useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),30000);return()=>clearInterval(timer);},[]);
  if(!open)return null;
  return <GameDialog title="Phone" onClose={close} className={'phone-dialog '+(app==='home'?'phone-on-home':'')}>
    <div className="phone-statusbar"><time dateTime={now.toISOString()}>{new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit',hour12:false}).format(now)}</time><span className="phone-speaker" aria-hidden="true"/><span className={'phone-network '+(status==='online'?'is-online':'')}>{status==='online'?'Online':status==='connecting'?'Connecting':'Offline'}</span></div>
    {app!=='home'&&<div className="phone-appbar"><button className="phone-back btn" onClick={goHome}>← Home</button><span>BET BEACH</span></div>}
    <main className="phone-screen">
      {app!=='home'&&error&&<p role="alert" className="form-error">{error}</p>}
      {app==='home'?<Home now={now}/>:app==='friends'?<Friends/>:app==='messages'?<Messages/>:app==='calls'?<Suspense fallback={<p role="status">Opening calls…</p>}><Calls/></Suspense>:<Settings/>}
    </main>
    {app!=='home'&&<nav className="phone-dock" aria-label="Phone navigation">{(['home','messages','friends','calls','settings'] as const).map(item=><button key={item} aria-label={`Open ${item[0].toUpperCase()+item.slice(1)}`} aria-current={app===item?'page':undefined} onClick={()=>navigate(item)}><PhoneIcon kind={item}/><span>{item[0].toUpperCase()+item.slice(1)}</span></button>)}</nav>}
    <button className="phone-home-gesture" aria-label="Go to phone home" onClick={goHome}><span/></button>
  </GameDialog>;
}
function Home({now}:{now:Date}) {
  const missed=useCalls(s=>s.history.filter(h=>h.unread).length);
  const unread=useSocial(s=>s.conversations.filter(c=>c.unread).length);
  const error=useSocial(s=>s.error),recent=useSocial(s=>s.conversations[0]);
  const online=useSocial(s=>s.people.filter(p=>p.state===0&&p.location).length);
  const area=useUI(s=>s.area);
  return <>
    <div className="phone-home-clock"><p>BET BEACH</p><time dateTime={now.toISOString()}>{new Intl.DateTimeFormat(undefined,{hour:'2-digit',minute:'2-digit',hour12:false}).format(now)}</time><span>{new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric'}).format(now)}</span></div>
    <div className="phone-home-location"><span>{area||'Bet Beach'}</span><span>{online} {online===1?'friend':'friends'} online</span></div>
    <nav className="phone-apps" aria-label="Phone apps">
      {(['messages','friends','calls','map','settings'] as const).map(name=><button className={'phone-app app-'+name} key={name} onClick={()=>navigate(name)}><span className="phone-app-symbol"><PhoneIcon kind={name}/></span><span>{name[0].toUpperCase()+name.slice(1)}</span>{name==='calls'&&missed>0&&<span className="phone-badge" aria-label={`${missed} missed calls`}>{missed}</span>}{name==='messages'&&unread>0&&<span className="phone-badge" aria-label={`${unread} unread conversations`}>{unread}</span>}</button>)}
    </nav>
    <section className="phone-recent"><h3>Recent conversation</h3>{recent?<button className="phone-recent-thread" onClick={()=>void social.open(recent).catch(async e=>useUI.getState().toast(await errorText(e),'warn'))}><strong>{recent.title}</strong><span>{recent.unavailable||recent.preview||'Start a conversation'}</span><span className="phone-recent-link">Open messages →</span></button>:<><p>Your conversations will appear here.</p><button className="btn" onClick={()=>navigate('friends')}>Find a friend</button></>}</section>
    {error&&<p className="form-error" role="alert">{error}<button className="btn" onClick={()=>void social.refresh()}>Retry</button></p>}
  </>;
}
function Friends() {
  const people=useSocial(s=>s.people),[query,setQuery]=useState(''),[found,setFound]=useState<SocialPerson|null>(null);
  const task=useTask();
  const accepted=people.filter(p=>p.state===0),requests=people.filter(p=>p.state===2),outgoing=people.filter(p=>p.state===1);
  function row(p:SocialPerson,search=false){return <li className="phone-person phone-contact" key={p.id}>
    <span className="phone-avatar" aria-hidden="true">{(Array.from(p.name)[0]||'?').toLocaleUpperCase()}</span><div className="phone-person-info"><strong>{p.name}</strong><span className="muted small">@{p.username}</span>
      {p.state===0&&<span className="small">{p.location?`${zone(p.location.zone)} · instance ${p.location.matchId.slice(0,6)}`:'Offline'}</span>}
    </div>
    <div className="phone-actions">
      {p.state===0?<><button className="btn" disabled={task.pending} onClick={()=>void task.run(()=>social.openPerson(p))}>Message</button>
        <button className="btn" onClick={()=>startCall([p.id])}>Call</button>
        {p.location&&<button className="btn" disabled={task.pending} onClick={()=>void task.run(()=>social.joinFriend(p.id))}>Join friend</button>}
        <button className="btn subtle" disabled={task.pending} onClick={()=>void task.run(()=>social.friend(p,true))}>Remove friend</button></>
      :p.state===2?<><button className="btn primary" disabled={task.pending} onClick={()=>void task.run(()=>social.friend(p))}>Accept</button><button className="btn" disabled={task.pending} onClick={()=>void task.run(()=>social.friend(p,true))}>Decline</button></>
      :p.state===1?<button className="btn" disabled={task.pending} onClick={()=>void task.run(()=>social.friend(p,true))}>Cancel request</button>
      :search?<button className="btn primary" disabled={task.pending} onClick={()=>void task.run(async()=>{await social.friend(p);setFound(null);})}>Add friend</button>:null}
    </div>
  </li>;}
  return <>
    <h3>Friends</h3>
    <form className="phone-search" onSubmit={e=>{e.preventDefault();void task.run(async()=>setFound(await social.act<SocialPerson>('lookup',{username:query})));}}>
      <label>Find by username<input aria-label="Find by username" value={query} onChange={e=>{setQuery(e.target.value);setFound(null);}} autoCapitalize="none" maxLength={17}/></label>
      <button className="btn" disabled={task.pending||!query.trim()}>Search</button>
    </form>
    {task.error&&<p className="form-error" role="alert">{task.error}</p>}
    {found&&<ul className="phone-list">{row(people.find(p=>p.id===found.id)||found,true)}</ul>}
    {requests.length>0&&<><h4>Requests</h4><ul className="phone-list">{requests.map(p=>row(p))}</ul></>}
    <h4>Friends · {accepted.length}</h4>
    {!accepted.length&&<p className="muted">Find someone by username, or add them from their player menu.</p>}
    <ul className="phone-list">{accepted.map(p=>row(p))}</ul>
    {outgoing.length>0&&<><h4>Sent requests</h4><ul className="phone-list">{outgoing.map(p=>row(p))}</ul></>}
  </>;
}
function Messages() {
  const all=useSocial(s=>s.conversations),selected=useSocial(s=>s.selected),busy=useSocial(s=>s.busy);
  const thread=all.find(c=>c.channelId===selected),[creating,setCreating]=useState(false),[draft,setDraft]=useState('');
  const messages=useSocial(s=>s.messages[selected||'']||EMPTY_MESSAGES),cursor=useSocial(s=>s.cursors[selected||'']);
  const task=useTask(),end=useRef<HTMLDivElement>(null);
  useEffect(()=>{end.current?.scrollIntoView({block:'nearest',behavior:'instant'});},[selected,messages.length]);
  const send=(e:FormEvent)=>{e.preventDefault();void task.run(async()=>{await social.send(draft);setDraft('');});};
  if(creating)return <GroupForm onBack={()=>setCreating(false)}/>;
  if(thread)return <section className="phone-conversation">
    <button className="btn phone-back" onClick={()=>useSocial.setState({selected:null})}>← Conversations</button>
    <h3>{thread.title}</h3>
    {!thread.unavailable&&<button className="btn" onClick={()=>startCall(thread.members.filter(p=>p.id!==useSocial.getState().userId).map(p=>p.id))}>Call conversation</button>}
    {thread.type===3&&<GroupMembers thread={thread}/>}
    {thread.unavailable&&<p className="form-error" role="alert">{thread.unavailable}</p>}
    {busy&&<p role="status" className="muted">Loading history…</p>}
    {cursor&&<button className="btn" disabled={task.pending} onClick={()=>void task.run(()=>social.older(thread))}>Load older messages</button>}
    <ol className="phone-history" aria-label="Conversation history" aria-live="polite">
      {messages.map(m=><li key={m.id} className={m.senderId===useSocial.getState().userId?'mine':''}>
        <div><strong>{m.name}</strong><time dateTime={new Date(m.createdAt).toISOString()}>{new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'}).format(m.createdAt)} · {time(m.createdAt)}</time></div>
        <p>{m.text}</p></li>)}<li className="phone-history-end"><div ref={end}/></li>
    </ol>
    {!messages.length&&!busy&&!thread.unavailable&&<p className="muted">Start the conversation.</p>}
    <form className="phone-compose" onSubmit={send}>
      <label className="sr-only" htmlFor="private-message">Private message</label>
      <textarea id="private-message" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Write a message" maxLength={SOCIAL_MESSAGE_LIMIT} rows={2} disabled={!!thread.unavailable}/>
      <button className="btn primary" disabled={task.pending||busy||!draft.trim()||!!thread.unavailable}>{task.pending?'Sending…':'Send'}</button>
    </form>
    <p className="small muted">{draft.length}/{SOCIAL_MESSAGE_LIMIT} · Saved in this conversation</p>
    {task.error&&<p className="form-error" role="alert">{task.error}</p>}
  </section>;
  return <><h3>Messages</h3><div className="phone-actions"><button className="btn" onClick={()=>useSocial.setState({app:'friends'})}>Message a friend</button><button className="btn" onClick={()=>setCreating(true)}>New group</button></div>
    {!all.length&&<p className="muted">Your private conversations will appear here.</p>}
    <ul className="phone-list">{all.map(c=><li key={c.channelId}><button className="phone-thread" onClick={()=>void task.run(()=>social.open(c))}>
      <span className="phone-avatar" aria-hidden="true">{(Array.from(c.title)[0]||'?').toLocaleUpperCase()}</span><strong>{c.title} {c.type===3&&<small>· {c.members.length} people</small>}</strong>
      <span className="muted small">{c.unavailable||c.preview||'No messages yet'}</span>
      {c.lastAt>0&&<time className="small">{time(c.lastAt)}</time>}{c.unread&&<span className="phone-badge" aria-label="Unread conversation">●</span>}
    </button></li>)}</ul>{task.error&&<p className="form-error" role="alert">{task.error}</p>}</>;
}
const EMPTY_MESSAGES:never[]=[];
function GroupForm({onBack}:{onBack:()=>void}) {
  const people=useSocial(s=>s.people),[title,setTitle]=useState(''),[chosen,setChosen]=useState<string[]>([]);
  const nonce=useRef(crypto.randomUUID()),task=useTask();
  return <><button className="btn" onClick={onBack}>← Conversations</button><h3>New group</h3>
    <form className="game-form" onSubmit={e=>{e.preventDefault();void task.run(async()=>{await social.createGroup(title,chosen,nonce.current);onBack();});}}>
      <label>Group name<input value={title} maxLength={40} onChange={e=>{setTitle(e.target.value);nonce.current=crypto.randomUUID();}}/></label>
      <fieldset><legend>Choose up to seven accepted friends</legend>{people.filter(p=>p.state===0).map(p=><label className="phone-check" key={p.id}>
        <input type="checkbox" checked={chosen.includes(p.id)} disabled={!chosen.includes(p.id)&&chosen.length>=7} onChange={e=>{setChosen(old=>e.target.checked?[...old,p.id]:old.filter(x=>x!==p.id));nonce.current=crypto.randomUUID();}}/>{p.name}
      </label>)}</fieldset>
      <p className="small muted">{chosen.length+1}/8 members including you. Everyone must be free of mutual blocks.</p>
      <button className="btn primary" disabled={task.pending||!title.trim()||!chosen.length}>Create group</button>
      {task.error&&<p className="form-error" role="alert">{task.error}</p>}
    </form></>;
}
function GroupMembers({thread}:{thread:SocialConversation}) {
  const [add,setAdd]=useState(''),task=useTask(),people=useSocial(s=>s.people),myId=useSocial(s=>s.userId);
  const manage=(thread.role??2)<=1;
  return <details className="phone-members"><summary>Members · {thread.members.length}/8</summary>
    <ul className="phone-list">{thread.members.map(p=><li className="phone-member" key={p.id}><span>{p.name}{p.id===myId?' (you)':''}{p.state===0?' · owner':''}</span>
      {manage&&p.id!==myId&&<button className="btn" disabled={task.pending} onClick={()=>void task.run(async()=>{await social.act('group.remove',{channelId:thread.channelId,target:p.id});await social.refresh();})}>Remove</button>}</li>)}</ul>
    {manage&&thread.members.length<8&&<div className="phone-actions"><label>Add friend<select value={add} onChange={e=>setAdd(e.target.value)}><option value="">Choose a friend</option>
      {people.filter(p=>p.state===0&&!thread.members.some(m=>m.id===p.id)).map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
      <button className="btn" disabled={task.pending||!add} onClick={()=>void task.run(async()=>{await social.act('group.add',{channelId:thread.channelId,target:add});setAdd('');await social.refresh();})}>Add</button></div>}
    <button className="btn" disabled={task.pending} onClick={()=>void task.run(async()=>{await social.act('group.leave',{channelId:thread.channelId});useSocial.setState({selected:null});await social.refresh();})}>Leave chat</button>
    {task.error&&<p className="form-error" role="alert">{task.error}</p>}
  </details>;
}
function Settings() {
  const preferences=useSocial(s=>s.preferences),[draft,setDraft]=useState<SocialPreferences>(preferences),task=useTask();
  const status=useUI(s=>s.voice),muted=useUI(s=>s.micMuted),voiceText=useUI(s=>s.voiceText),reserved=useUI(s=>s.privateCallActive);
  useEffect(()=>setDraft(preferences),[preferences.messages,preferences.friendRequests]);
  return <><h3>Settings</h3><h4>Graphics</h4><GraphicsSettings /><h4>Privacy</h4><form className="game-form" onSubmit={e=>{e.preventDefault();void task.run(async()=>{await social.act('settings',{preferences:draft});await social.refresh();useUI.getState().toast('Privacy settings saved.');});}}>
    <label>Who can start private messages<select value={draft.messages} onChange={e=>setDraft({...draft,messages:e.target.value as SocialPreferences['messages']})}><option value="friends">Friends only</option><option value="everyone">Everyone</option></select></label>
    <label>Who can send friend requests<select value={draft.friendRequests} onChange={e=>setDraft({...draft,friendRequests:e.target.value as SocialPreferences['friendRequests']})}><option value="everyone">Everyone</option><option value="nobody">Nobody</option></select></label>
    <p className="small muted">Group chats are invite-only through accepted friends. Blocking stops direct messages and shared group text.</p>
    <button className="btn primary" disabled={task.pending}>Save privacy</button>
  </form>
    <Suspense fallback={null}><CallSettings/></Suspense>
    <h4>Blocked players</h4><button className="btn" onClick={()=>{close();useUI.getState().set({moderation:{kind:'blocked'}});}}>Manage blocked players</button>
    <h4>Proximity voice</h4>{reserved&&<p className="small muted">Nearby microphone paused for your private call.</p>}<p className="muted small">Your microphone is opt-in. Nearby players hear you through the existing spatial voice system.</p>
    <div className="phone-actions">{status==='on'?<><button className="btn" disabled={reserved} onClick={()=>void task.run(()=>voice.setMuted(!muted))}>{muted?'Unmute microphone':'Mute microphone'}</button><button className="btn" onClick={()=>void task.run(()=>voice.disable())}>Leave voice</button></>
      :<button className="btn" disabled={task.pending&&status!=='connecting'} onClick={()=>{if(status==='connecting'){void voice.disable();return;}const session=game.currentSession;if(session)void task.run(()=>voice.enable(session,game.matchId));}}>{status==='connecting'?'Cancel connection':'Join voice'}</button>}</div>
    {voiceText&&<p role="status" className="small muted">{voiceText}</p>}{task.error&&<p className="form-error" role="alert">{task.error}</p>}
  </>;
}
