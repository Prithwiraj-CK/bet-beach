import { create } from 'zustand';
import type { TVSource } from '@afterlife/shared';
import mix from '../audio/partner-dance.mp3';

let savedVolume = .4;
try { const value = localStorage.getItem('afterlife.tv.volume'); if (value !== null && Number.isFinite(+value)) savedVolume = Math.max(0,Math.min(1,+value)); } catch { /* Storage may be disabled. */ }
export const useTVAudio = create<{enabled:boolean;volume:number;/** This viewer has pressed play on the Twitch channel now on the TV. */liveStarted:boolean;setVolume:(value:number)=>void}>(set=>({
  enabled:true, volume:savedVolume, liveStarted:false,
  setVolume(value) { const volume=Math.max(0,Math.min(1,value));set({volume});try{localStorage.setItem('afterlife.tv.volume',String(volume));}catch{/* Optional preference. */} },
}));
export function sourceURL(source:TVSource): string { return source.kind==='villa-mix'?mix:source.kind==='youtube'?'https://www.youtube.com/watch?v='+source.id:source.kind==='twitch'?'https://www.twitch.tv/'+source.channel:source.url; }
export function sourceName(source:TVSource|null):string { return !source?'TV off':source.kind==='villa-mix'?'Resort mix':source.kind==='youtube'?'YouTube · '+source.id:source.kind==='twitch'?'Twitch live · '+source.channel:source.kind==='website'?'Website · '+new URL(source.url).hostname:source.kind==='audio'?'Music file':'Video file'; }

/** What the TV needs from an embedded player. Volume is 0 to 100. */
export interface EmbeddedPlayer {
  destroy():void; playVideo():void; pauseVideo():void; seekTo(value:number,allowSeekAhead:boolean):void;
  getVolume():number; isMuted():boolean; getDuration():number; setVolume(value:number):void;
}
export interface YouTubePlayer extends EmbeddedPlayer {
  getIframe():HTMLIFrameElement; getCurrentTime():number; getPlayerState():number;
  cueVideoById(options:{videoId:string;startSeconds:number}):void; getVideoData?():{isLive?:boolean};
}
interface YouTubeAPI { Player:new(element:HTMLElement,options:Record<string,unknown>)=>YouTubePlayer }
declare global { interface Window { YT?:YouTubeAPI; onYouTubeIframeAPIReady?:()=>void } }
let api:Promise<YouTubeAPI>|undefined;
export function loadYouTube():Promise<YouTubeAPI> {
  if(window.YT?.Player)return Promise.resolve(window.YT);
  if(api)return api;
  api=new Promise<YouTubeAPI>((resolve,reject)=>{
    let done=false;
    const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);if(error){api=undefined;reject(error);}else resolve(window.YT!);};
    const previous=window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady=()=>{previous?.();finish();};
    const timer=window.setTimeout(()=>finish(new Error('YouTube did not load. Check your connection or open the link on YouTube.')),15000);
    let script=document.querySelector<HTMLScriptElement>('script[data-afterlife-youtube]');
    if(!script){script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.dataset.afterlifeYoutube='true';script.referrerPolicy='strict-origin-when-cross-origin';document.head.append(script);}
    script.addEventListener('error',()=>{script?.remove();finish(new Error('YouTube could not be loaded.'));},{once:true});
  });
  return api;
}

export interface TwitchPlayer {
  addEventListener(event:string,listener:()=>void):void; destroy():void; play():void; pause():void;
  getVolume():number; setVolume(value:number):void; getMuted():boolean; setMuted(value:boolean):void;
}
interface TwitchAPI { Player:new(element:HTMLElement,options:Record<string,unknown>)=>TwitchPlayer }
declare global { interface Window { Twitch?:TwitchAPI } }
let twitch:Promise<TwitchAPI>|undefined;
/** Twitch's own player script, fetched only when a Twitch channel is on the TV. */
export function loadTwitch():Promise<TwitchAPI> {
  if(window.Twitch?.Player)return Promise.resolve(window.Twitch);
  return twitch??=new Promise<TwitchAPI>((resolve,reject)=>{
    const script=document.createElement('script');
    const finish=()=>{clearTimeout(timer);if(window.Twitch?.Player){resolve(window.Twitch);return;}twitch=undefined;script.remove();reject(new Error('Twitch did not load. Check your connection or ad blocker, or open the channel on Twitch.'));};
    const timer=window.setTimeout(finish,15000);
    script.src='https://player.twitch.tv/js/embed/v1.js';script.referrerPolicy='strict-origin-when-cross-origin';
    script.addEventListener('load',finish,{once:true});script.addEventListener('error',finish,{once:true});
    document.head.append(script);
  });
}
/** Twitch refuses an automatic start while its player is tilted or covered, and the wall TV is both. A start the viewer
 *  clicked keeps playing there, so the game never starts or pauses the stream: it only mutes it. A live channel has no shared position. */
export function twitchAsEmbedded(player:TwitchPlayer):EmbeddedPlayer {
  return {destroy:()=>player.destroy(),playVideo:()=>player.setMuted(false),pauseVideo:()=>player.setMuted(true),seekTo(){},getDuration:()=>0,
    getVolume:()=>player.getVolume()*100,isMuted:()=>player.getMuted(),setVolume:value=>player.setVolume(value/100)};
}
