import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { RESORT_TV_SCREEN, tvPosition, tvSourceKey } from '@afterlife/shared';
import { estimatedServerTick, local } from '../game/state';
import { useUI } from '../game/store';
import { loadTwitch, loadYouTube, sourceName, sourceURL, twitchAsEmbedded, useTVAudio } from '../media/villaTV';
import { VillaTVWebsite } from './VillaTVWebsite';
import type { EmbeddedPlayer, YouTubePlayer } from '../media/villaTV';

let stopActivePlayer:(()=>void)|undefined;

/** One persistent player across wall and remote layouts. Never an extracted YouTube texture/audio stream. */
export function VillaTVPlayer({visible=true,wall=false,onResume,busy=false}:{visible?:boolean;wall?:boolean;onResume?:()=>void;busy?:boolean}) {
  const tv=useUI(s=>s.resortTV);
  const tvScreen=RESORT_TV_SCREEN;
  const audio=useTVAudio();
  const screen=useRef<HTMLDivElement>(null),[onScreen,setOnScreen]=useState(false);
  const host=useRef<HTMLDivElement>(null), direct=useRef<HTMLVideoElement|HTMLAudioElement>(null);
  const youtube=useRef<YouTubePlayer|null>(null), apply=useRef<()=>void>(()=>{}), unlock=useRef<()=>void>(()=>{});
  const current=useRef({tv,visible,onScreen,audio});current.current={tv,visible,onScreen,audio};
  const [status,setStatus]=useState('Loading player…'), [blocked,setBlocked]=useState(false), [sync,setSync]=useState(0),[retry,setRetry]=useState(0),[readyState,setReadyState]=useState(false),[failed,setFailed]=useState(false);
  const source=tv?.source, identity=tvSourceKey(source);
  useEffect(()=>{
    if(!wall)return;
    let timer:number|undefined;
    const returnMovement=()=>{
      clearTimeout(timer);timer=window.setTimeout(()=>{
        const focused=document.activeElement;
        if(!useUI.getState().showVillaTV&&!document.fullscreenElement&&focused instanceof HTMLIFrameElement&&screen.current?.contains(focused)&&focused.title!=='Resort TV website')focused.blur();
      },300);
    };
    window.addEventListener('blur',returnMovement);
    return ()=>{clearTimeout(timer);window.removeEventListener('blur',returnMovement);};
  },[wall]);
  useEffect(()=>{
    if(!screen.current)return;
    const observer=new IntersectionObserver(([entry])=>setOnScreen(entry.isIntersecting&&entry.intersectionRatio>.01),{threshold:[0,.01,1]});
    observer.observe(screen.current);return ()=>observer.disconnect();
  },[identity,audio.enabled]);
  useEffect(()=>{
    setStatus('Loading player…');setBlocked(false);setReadyState(false);setFailed(false);useTVAudio.setState({liveStarted:false});
    if(!source || !audio.enabled || source.kind==='website')return;
    stopActivePlayer?.();
    let disposed=false, player:EmbeddedPlayer|undefined, ready=false,needsGesture=true;
    let cleanupDirect=()=>{};let readyTimeout:number|undefined,closeRemote:number|undefined,isLive=()=>false;
    const effectivePosition=(duration:number)=>{const value=tvPosition(current.current.tv!,estimatedServerTick());return duration>0&&Number.isFinite(duration)?current.current.tv!.loop?value%duration:Math.min(value,duration):value;};
    const pause=()=>{player?.pauseVideo();direct.current?.pause();};
    const shouldPlay=()=>!!current.current.tv?.playing && document.visibilityState==='visible';
    const play=()=>{
      if(!shouldPlay())return;
      const duration=player?.getDuration()??direct.current?.duration??0;
      if(duration>0&&!current.current.tv?.loop&&tvPosition(current.current.tv!,estimatedServerTick())>=duration){setStatus('Ended · use Replay to start again');pause();return;}
      if(player)player.playVideo();
      else {const result=direct.current?.play();result?.then(()=>{if(!disposed){needsGesture=false;setBlocked(false);setStatus('Playing');}}).catch(()=>{if(!disposed){needsGesture=true;setBlocked(true);setStatus('Click anywhere or press a key to allow browser sound.');}});}
    };
    const align=()=>{
      if(!ready||disposed)return;
      const media=direct.current;
      const duration=player?.getDuration()??media?.duration??0;
      const time=effectivePosition(duration);
      // A live YouTube stream is watched as it happens, not from the moment it was put on.
      if(player){if(!isLive())player.seekTo(time,true);}
      else if(media&&Number.isFinite(media.duration))media.currentTime=time;
      if(shouldPlay())play();else pause();
    };
    apply.current=align;unlock.current=play;
    if(source.kind==='youtube') {
      setStatus('Loading YouTube…');let atLiveEdge=false;
      loadYouTube().then(YT=>{
        if(disposed||!host.current)return;
        const target=document.createElement('div');host.current.replaceChildren(target);
        readyTimeout=window.setTimeout(()=>{if(!disposed&&!ready){setFailed(true);setStatus('YouTube did not become ready. Retry or open the source.');}},20000);
        const video=new YT.Player(target,{width:'100%',height:'100%',videoId:source.id,
          playerVars:{playsinline:1,controls:1,autoplay:0,origin:location.origin,rel:0},
          events:{
            onReady:()=>{if(disposed)return;clearTimeout(readyTimeout);ready=true;setReadyState(true);setFailed(false);youtube.current=video;video.getIframe().setAttribute('allow','autoplay; encrypted-media; fullscreen; picture-in-picture');video.setVolume(Math.round(current.current.audio.volume*100));setStatus('Waiting for playback…');align();},
            onStateChange:(event:{data:number})=>{
              if(disposed)return;
              setStatus(event.data===1?'Playing':event.data===2?'Paused on this device':event.data===3?'Buffering…':event.data===0?'Ended':'Waiting for playback…');
              if(event.data===1){needsGesture=false;setBlocked(false);if(!atLiveEdge&&isLive()){atLiveEdge=true;player?.seekTo(player.getDuration(),true);}if(!shouldPlay())pause();}
              if(event.data===0&&current.current.tv?.loop&&shouldPlay()){player?.seekTo(0,true);play();}
            },
            onAutoplayBlocked:()=>{if(!disposed){needsGesture=true;setBlocked(true);setStatus('Click anywhere or press a key to allow browser sound.');}},
            onError:(event:{data:number})=>{if(!disposed){setFailed(true);setStatus('YouTube cannot play this video here (code '+event.data+'). Use Open source below.');}},
          }});
        player=video;isLive=()=>!!video.getVideoData?.().isLive;
      }).catch((error:Error)=>{if(!disposed){setFailed(true);setStatus(error.message);}});
    } else if(source.kind==='twitch') {
      setStatus('Loading Twitch…');
      loadTwitch().then(Twitch=>{
        if(disposed||!host.current)return;
        host.current.replaceChildren();
        readyTimeout=window.setTimeout(()=>{if(!disposed&&!ready){setFailed(true);setStatus('Twitch did not become ready. Retry or open the source.');}},20000);
        const live=new Twitch.Player(host.current,{width:'100%',height:'100%',channel:source.channel,parent:[location.hostname],autoplay:false,muted:false});
        player=twitchAsEmbedded(live);
        const on=(event:string,run:()=>void)=>live.addEventListener(event,()=>{if(!disposed)run();});
        on('ready',()=>{clearTimeout(readyTimeout);ready=true;setReadyState(true);setFailed(false);live.setVolume(current.current.audio.volume);setStatus('Press play on the picture. It then stays on the TV.');align();});
        on('playing',()=>{
          needsGesture=false;setStatus('Playing live');if(!shouldPlay())pause();
          if(useTVAudio.getState().liveStarted)return;
          // The first press of play sends the picture back to the wall TV.
          useTVAudio.setState({liveStarted:true});
          if(useUI.getState().showVillaTV)closeRemote=window.setTimeout(()=>useUI.getState().set({showVillaTV:false}),1200);
        });
        on('pause',()=>{clearTimeout(closeRemote);useTVAudio.setState({liveStarted:false});setStatus('Paused on this device. Press play on the picture.');});
        on('online',()=>setStatus(source.channel+' is live. Press play on the picture.'));
        on('offline',()=>setStatus(source.channel+' is not live right now.'));
      }).catch((error:Error)=>{if(!disposed){setFailed(true);setStatus(error.message);}});
    } else {
      const media=direct.current!;
      const metadata=()=>{ready=true;setReadyState(true);setStatus('Waiting for playback…');align();};
      const playing=()=>{needsGesture=false;setBlocked(false);setStatus('Playing');};
      const ended=()=>{if(current.current.tv?.loop&&shouldPlay()){media.currentTime=0;play();}else setStatus('Ended');};
      const error=()=>{setFailed(true);setStatus('This media file could not be played. Retry or use Open source.');};
      const paused=()=>{if(!media.ended)setStatus('Paused on this device');};
      media.addEventListener('loadedmetadata',metadata);media.addEventListener('playing',playing);media.addEventListener('ended',ended);media.addEventListener('error',error);media.addEventListener('pause',paused);
      media.volume=current.current.audio.volume;media.src=sourceURL(source);media.load();
      unlock.current=play;
      // Remove listeners before cleanup pauses/empties the media.
      const detach=()=>{media.removeEventListener('loadedmetadata',metadata);media.removeEventListener('playing',playing);media.removeEventListener('ended',ended);media.removeEventListener('error',error);media.removeEventListener('pause',paused);};
      cleanupDirect=()=>{detach();media.pause();media.removeAttribute('src');media.load();};
    }
    const visibility=()=>{if(!shouldPlay())pause();else align();};
    document.addEventListener('visibilitychange',visibility);
    const gesture=()=>{if(needsGesture&&ready&&shouldPlay())align();};
    window.addEventListener('pointerdown',gesture,{passive:true});
    window.addEventListener('keydown',gesture,{passive:true});
    let wasVisible=shouldPlay(),lastOutput:number|undefined,lastMaster:number|undefined,lastAttenuation:number|undefined,lastVolumeWrite=0;
    const interval=window.setInterval(()=>{
      if(disposed)return;
      const nowVisible=shouldPlay();
      if(nowVisible!==wasVisible){if(nowVisible)align();else pause();wasVisible=nowVisible;}
      // Do not interpret the provider's initial, unattenuated volume as a user change.
      if((source.kind==='youtube'||source.kind==='twitch')&&!ready)return;
      // Distance attenuation applies to each viewer; no media decoding or Web Audio routing of YouTube.
      const distance=Math.hypot(local.rx-tvScreen.x,local.rz-tvScreen.z),attenuation=Math.max(0,Math.min(1,(32-distance)/28));
      let master=useTVAudio.getState().volume;
      const output=player&&ready?player.getVolume()/100:direct.current?.volume;
      const nativeMuted=player&&ready?player.isMuted():direct.current?.muted;
      // Respect native player volume changes as well as the remote's slider.
      const controlsUnchanged=lastMaster===master&&lastAttenuation!==undefined&&Math.abs(lastAttenuation-attenuation)<.0001;
      if(!nativeMuted&&controlsUnchanged&&lastOutput!==undefined&&typeof output==='number'&&Number.isFinite(output)&&Math.abs(output-lastOutput)>.015&&attenuation>.01&&performance.now()-lastVolumeWrite>750){
        master=Math.max(0,Math.min(1,output/attenuation));useTVAudio.getState().setVolume(master);
      }
      const gain=attenuation*master;
      if(lastOutput===undefined||Math.abs(gain-lastOutput)>.003){
        if(player&&ready)player.setVolume(Math.round(gain*100));
        if(direct.current)direct.current.volume=gain;
        lastOutput=gain;lastVolumeWrite=performance.now();
      }
      lastMaster=master;lastAttenuation=attenuation;
    },250);
    const stop=()=>{if(disposed)return;disposed=true;clearTimeout(readyTimeout);clearTimeout(closeRemote);clearInterval(interval);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('pointerdown',gesture);window.removeEventListener('keydown',gesture);cleanupDirect();player?.destroy();youtube.current=null;
      apply.current=()=>{};unlock.current=()=>{};};
    stopActivePlayer=stop;
    return ()=>{if(stopActivePlayer===stop)stopActivePlayer=undefined;stop();};
  // Source changes replace the decoder. Shared transport updates use align below.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[identity,audio.enabled,retry,tvScreen]);
  useEffect(()=>apply.current(),[tv?.revision,sync]);
  if(!source)return <div className="villa-tv-idle"><strong>WATCH PARTY TV</strong><span>Put the match on from the remote, then call it together.</span></div>;
  return <div className="villa-tv-player">
    <div ref={screen}>{audio.enabled ? source.kind==='website'?<VillaTVWebsite url={source.url} playing={!!tv?.playing} visible={visible&&onScreen} revision={tv?.revision??0}/>:source.kind==='youtube'||source.kind==='twitch'?<div key={source.kind} className="villa-tv-youtube" ref={host}/>:source.kind==='video'?<video ref={direct as RefObject<HTMLVideoElement>} controls playsInline preload="metadata" aria-label="Villa TV video"/>:<div className="villa-tv-music"><strong>{sourceName(source)}</strong><audio ref={direct as RefObject<HTMLAudioElement>} controls preload="metadata" aria-label="Villa TV music"/></div> : <div className="villa-tv-idle"><strong>{sourceName(source)}</strong><button type="button" className="btn primary" onClick={()=>useTVAudio.setState({enabled:true})}>Resume TV</button></div>}</div>
    {wall&&(!tv?.playing||blocked||failed||!audio.enabled||(source.kind!=='website'&&!readyState)||(source.kind==='twitch'&&!audio.liveStarted))&&<div className="villa-tv-wall-notice" role="status">{!audio.enabled?'Stopped on this device · open TV remote to resume':failed||blocked?status+' Open TV remote for controls.':!tv?.playing?source.kind==='website'?'Website closed · open TV remote':'Program paused · open TV remote to resume':source.kind==='twitch'&&readyState?source.channel+' on Twitch · open the TV remote and press play once':status}</div>}
    <div className="villa-tv-player-status"><span role="status">{audio.enabled?(source.kind==='website'?'Website selected':readyState&&!tv?.playing&&!failed?'Paused on TV':status):'Stopped on this device'}</span>{audio.enabled&&<>{wall&&!tv?.playing&&source.kind!=='website'&&onResume&&<button className="btn" type="button" disabled={busy} onClick={onResume}>Resume program</button>}{source.kind!=='website'&&(source.kind!=='twitch'||failed)&&<button className="btn" type="button" disabled={!readyState&&!blocked&&!failed} onClick={()=>failed?setRetry(v=>v+1):blocked?unlock.current():setSync(v=>v+1)}>{failed?'Retry player':blocked?'Allow browser sound':'Sync with TV'}</button>}<button className="btn" type="button" onClick={()=>useTVAudio.setState({enabled:false})}>Stop watching</button></>}</div>
  </div>;
}
