import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { emptyVillaTV, publicMediaURL, tvHasTimeline, tvSourceFromLink } from '@afterlife/shared';
import type { TVControl } from '@afterlife/shared';
import { useUI } from '../game/store';
import { clearKeys } from '../game/input';
import { local } from '../game/state';
import { nearTVRemote } from '../game/tvAccess';
import { game } from '../net/game';
import { sourceName, sourceURL, useTVAudio } from '../media/villaTV';
import { VillaTVPlayer } from './VillaTVPlayer';

type TVCommand = TVControl extends infer C ? C extends TVControl ? Omit<C,'action'|'revision'> : never : never;

export function openVillaTV() { if(!nearTVRemote(useUI.getState().zone,local.rx,local.rz))return;clearKeys();useUI.getState().set({showResortBar:false,showGameMenu:false,showHelp:false,showVillaTV:true}); }
function useNearTV() {
  const zone=useUI(s=>s.zone);
  const [near,setNear]=useState(()=>nearTVRemote(zone,local.rx,local.rz));
  useEffect(()=>{
    const update=()=>setNear(nearTVRemote(zone,local.rx,local.rz));update();
    const timer=window.setInterval(update,250);return()=>clearInterval(timer);
  },[zone]);
  return near;
}
export function VillaTVButton() {
  const near=useNearTV(), source=useUI(s=>s.resortTV?.source), started=useTVAudio(s=>s.liveStarted&&s.enabled);
  const show=useUI(s=>!s.showVillaTV&&!s.showResortBar&&!s.showPhone&&!s.showMap&&!s.showHelp&&!s.showCreator&&!s.showGameMenu&&!s.chatOpen&&!s.moderation);
  const live=source?.kind==='twitch'&&!started;
  return show&&near?<button type="button" className={'btn villa-tv-open'+(live?' primary':'')} onClick={openVillaTV}>{live?'▶ Watch '+source.channel+' live':'TV · remote'}</button>:null;
}
export function VillaTVRemote() {
  const tv=useUI(s=>s.resortTV)??emptyVillaTV(), remote=useUI(s=>s.showVillaTV), audio=useTVAudio();
  const near=useNearTV();
  // Keep the remote local; walking/teleporting out closes it without stopping playback.
  useEffect(()=>{if(remote&&!near)useUI.getState().set({showVillaTV:false});},[remote,near]);
  // Nakama independently checks admission/range and every revision.
  const online=useUI(s=>s.status==='online');
  const canControl=online&&near;
  const send=(command:TVControl)=>game.resortTV(command);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const el=dialog.current;if(!el)return;
    el.close();
    if(remote){el.inert=false;el.removeAttribute('aria-hidden');el.removeAttribute('style');el.show();}
    else {el.inert=true;el.setAttribute('aria-hidden','true');el.show();if(el.contains(document.activeElement)&&document.activeElement instanceof HTMLElement)document.activeElement.blur();}
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') useUI.getState().set({ showVillaTV: false });
    };
    if (remote) window.addEventListener('keydown', close);
    return () => { window.removeEventListener('keydown', close); el.close(); };
  },[remote]);
  const playerArea=useRef<HTMLDivElement>(null);
  const [link,setLink]=useState(''),[website,setWebsite]=useState('https://www.youtube.com/'),[error,setError]=useState(''),[seek,setSeek]=useState('0');
  const [request,setRequest]=useState<TVControl|null>(null);
  const pending=!!request;
  const websiteSelected=tv.source?.kind==='website', live=tv.source?.kind==='twitch', timeline=!tv.source||tvHasTimeline(tv.source);
  useEffect(()=>{
    if(!request)return;
    if(tv.revision!==request.revision){setRequest(null);return;}
    // Retry the same revision until a snapshot confirms the command; duplicates cannot overwrite a newer revision.
    const retry=window.setInterval(()=>send(request),1000);
    const timeout=window.setTimeout(()=>{setRequest(null);setError('TV did not confirm the change. Check your connection and try again.');},7000);
    return ()=>{clearInterval(retry);clearTimeout(timeout);};
  },[request,tv.revision]);
  const control=(command:TVCommand)=>{
    if(!canControl)return;
    const next={action:'tv',revision:tv.revision,...command} as TVControl;
    setError('');setRequest(next);send(next);
  };
  return createPortal(<dialog ref={dialog} id="villa-tv-surface" aria-label="Lounge TV" className={'panel villa-tv-surface '+(remote?'game-dialog villa-tv-remote':'villa-tv-wall')+(live?' villa-tv-live':'')} data-mode={remote?'remote':'parked'}
    onCancel={e=>{e.preventDefault();useUI.getState().set({showVillaTV:false});}}>
    {remote&&<header><h2>Watch party TV</h2><button type="button" className="btn" onClick={()=>useUI.getState().set({showVillaTV:false})}>Close remote</button></header>}
    <p hidden={!remote} className="small muted">Shared remote · Members lounge visitors</p>
    {remote&&!canControl&&<p className="notice" role="status">Walk up to the TV in the Members lounge to choose a program.</p>}
    <div ref={playerArea}><VillaTVPlayer wall={!remote} onResume={()=>control({operation:'play'})} busy={pending||!canControl}/></div>
    {!remote&&near&&<button type="button" className="btn villa-tv-wall-remote" onClick={openVillaTV}>Open remote</button>}
    <div hidden={!remote}>
    <p className="small">{sourceName(tv.source)} · {tv.playing?'Program set to play':'Program paused'}</p>
    {pending&&<p role="status" className="small muted">Waiting for TV confirmation…</p>}
    <div className="villa-tv-transport">
      {(!live||!tv.playing)&&<button type="button" className="btn" disabled={!canControl||!tv.source||pending} onClick={()=>control({operation:tv.playing?'pause':'play'})}>{websiteSelected?(tv.playing?'Close website for everyone':'Open website for everyone'):(tv.playing?'Pause for everyone':'Play for everyone')}</button>}
      {!live&&<button type="button" className="btn" disabled={!canControl||!tv.source||pending} onClick={()=>control({operation:'restart'})}>{websiteSelected?'Reload website':'Replay'}</button>}
      <button type="button" className="btn" disabled={!canControl||!tv.source||pending} onClick={()=>control({operation:'stop'})}>Turn TV off</button>
      {timeline&&<button type="button" className="btn" disabled={!canControl||!tv.source||pending} aria-pressed={tv.loop} onClick={()=>control({operation:'loop',loop:!tv.loop})}>Repeat {tv.loop?'on':'off'}</button>}
    </div>
    {!websiteSelected&&<label className="villa-volume">Your TV volume <input type="range" aria-label="TV volume" min="0" max="100" value={Math.round(audio.volume*100)} onChange={e=>audio.setVolume(+e.target.value/100)}/><output>{Math.round(audio.volume*100)}%</output></label>}
    {tv.source&&!websiteSelected&&<a className="btn" href={sourceURL(tv.source)} target="_blank" rel="noopener noreferrer">{live?'Open on Twitch':'Open source'}</a>}
    {canControl&&<section>
      <h3>Choose a program</h3>
      <form onSubmit={e=>{e.preventDefault();const address=link.trim(),source=tvSourceFromLink(/^[a-z]+:/i.test(address)?address:'https://'+address);if(!source){setError(/twitch\.tv/i.test(address)?'Paste a live Twitch channel, like twitch.tv/channel. Past videos and clips can’t play on the TV.':'Paste a Twitch channel, a YouTube video link or a public HTTPS MP4, WebM, MP3, M4A, OGG or WAV file.');return;}setError('');useTVAudio.setState({enabled:true});control({operation:'load',source});playerArea.current?.scrollIntoView({block:'start'});}}>
        <label htmlFor="villa-tv-link">Twitch channel, YouTube video or media link</label>
        <div className="villa-tv-input-row"><input id="villa-tv-link" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={link} onChange={e=>setLink(e.target.value)} placeholder="twitch.tv/channel or a YouTube link"/><button className="btn primary" disabled={pending} type="submit">Play on TV</button></div>
      </form>
      <button className="btn" type="button" disabled={pending} onClick={()=>{useTVAudio.setState({enabled:true});control({operation:'load',source:{kind:'villa-mix'}});}}>Play resort mix</button>
      {timeline&&<form className="villa-tv-seek" onSubmit={e=>{e.preventDefault();const position=Number(seek);if(!Number.isFinite(position)||position<0||position>86400)return;control({operation:'seek',position});}}>
        <label htmlFor="villa-tv-seek">Seek to seconds</label><div className="villa-tv-input-row"><input id="villa-tv-seek" type="number" min="0" max="86400" step="1" value={seek} onChange={e=>setSeek(e.target.value)}/><button type="submit" className="btn" disabled={!tv.source||pending}>Seek for everyone</button></div>
      </form>}
    </section>}
    {canControl&&<section><h3>Internet on TV</h3><p className="small muted">Open a website inside the TV for everyone. Some sites prevent embedding. Twitch channels and YouTube video links use the shared player automatically.</p>
      <form onSubmit={e=>{e.preventDefault();const url=publicMediaURL(website.trim());if(!url){setError('Use a public HTTPS website address.');return;}setError('');useTVAudio.setState({enabled:true});control({operation:'load',source:tvSourceFromLink(url)??{kind:'website',url}});playerArea.current?.scrollIntoView({block:'start'});}}>
        <label htmlFor="villa-tv-website">Website address</label><div className="villa-tv-input-row"><input type="url" required id="villa-tv-website" value={website} onChange={e=>setWebsite(e.target.value)}/><button type="submit" className="btn" disabled={pending}>Open on TV</button></div>
      </form>
    </section>}
    {error&&<p className="notice" role="alert">{error}</p>}
    <p className="small muted">Visitors in the Members lounge can choose programs and use the shared controls. The program lasts for this server instance. The picture stays on the wall TV in its lounge. Walk within 8 metres to use the remote; turning away keeps the same media player mounted. Leaving the resort stops your player. Your browser may need one normal click or keypress to permit sound. On a Twitch channel, each viewer presses play once.</p>
  </div></dialog>,document.body);
}
