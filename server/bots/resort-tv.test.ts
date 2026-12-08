import assert from 'node:assert/strict';
import test from 'node:test';
import { Anim, Op, emptyVillaTV, parseTVControl, parseTVSource, publicMediaURL, randomAppearance, sameVillaTV, tvPosition, tvSourceFromLink, tvSourceKey } from '@afterlife/shared';
import { resortInit, resortLoop } from '../nakama/src/match';

function fixture() {
  const ctx = {env:{}} as unknown as Parameters<typeof resortInit>[0];
  const logger = {info(){},warn(){}} as unknown as Parameters<typeof resortInit>[1];
  const nk = {
    friendsList: ()=>({friends:[]}), storageRead: ()=>[], storageWrite: ()=>{},
    localcachePut(){}, localcacheGet: ()=>null, localcacheDelete(){},
    binaryToString: (data:ArrayBuffer)=>new TextDecoder().decode(data),
  } as unknown as Parameters<typeof resortInit>[2];
  const packets: {op:number,data:any,recipients:any}[]=[];
  const dispatcher = {matchLabelUpdate(){},broadcastMessage:(op:number,json:string,recipients:any)=>packets.push({op,data:JSON.parse(json),recipients})} as unknown as Parameters<typeof resortLoop>[3];
  const {state}=resortInit(ctx,logger,nk,{});
  for(const id of [1,2]) {
    const sessionId=String(id), userId='person'+id;
    state.players[sessionId]={
      id,userId,name:userId,sessionId,zone:'sol-resort',
      presence:{userId,username:userId,sessionId,node:'test'},appearance:randomAppearance(),
      x:0,z:45,ry:0,revision:0,lastLifeTick:-100,lastChatTick:-100,blocks:[],vx:0,vz:0,inputs:[],allowance:1,seq:0,run:false,crouched:false,
      lastInputTick:-100,lastMoveTick:-100,anim:Anim.Idle,animStart:0,seat:null,jumpStart:null,emote:null,pair:null,link:null,nextCheckpointTick:100000,
    };
    state.ids[id]=sessionId;
  }
  let tick=1;
  const send=(id:1|2,op:number,payload:unknown)=>resortLoop(ctx,logger,nk,dispatcher,(tick+=20),state,[{opCode:op,sender:state.players[String(id)].presence,data:new TextEncoder().encode(JSON.stringify(payload)).buffer}] as Parameters<typeof resortLoop>[6]);
  return {state,owner:state.players['1'],guest:state.players['2'],send,packets,nk};
}

test('TV link parsing recognizes individual YouTube videos and public media, rejects unsafe/malformed input',()=>{
 for(const link of ['https://www.youtube.com/watch?v=M7lc1UVf-VE&list=abc','https://youtu.be/M7lc1UVf-VE?si=test','https://music.youtube.com/watch?v=M7lc1UVf-VE','https://www.youtube.com/shorts/M7lc1UVf-VE']) assert.deepEqual(tvSourceFromLink(link),{kind:'youtube',id:'M7lc1UVf-VE'});
 assert.deepEqual(tvSourceFromLink('https://media.example.com/music.mp3?token=public'),{kind:'audio',url:'https://media.example.com/music.mp3?token=public'});
 assert.deepEqual(tvSourceFromLink('https://media.example.com/film.webm'),{kind:'video',url:'https://media.example.com/film.webm'});
 for(const url of ['javascript:alert(1)','http://example.com/a.mp3','https://localhost/a.mp3','https://127.0.0.1/a.mp3','https://10.1.1.2/a.mp3','https://user:pass@example.com/a.mp3','https://example.local/a.mp3','https://example.com:7350/a.mp3','https://example.com\\@localhost/a.mp3']) assert.equal(publicMediaURL(url),undefined,url);
 for(const source of [{kind:'youtube',id:'bad'},{kind:'other'},{kind:'video',url:'data:secret'}]) assert.equal(parseTVSource(source),undefined);
 for(const position of [-1,NaN,Infinity,86401,'12']) assert.equal(parseTVControl({action:'tv',operation:'seek',position,revision:0}),undefined);
});
test('TV links accept live Twitch channels only, and YouTube live addresses',()=>{
 for(const link of ['https://www.twitch.tv/Bet_Beach1','https://twitch.tv/bet_beach1/','https://m.twitch.tv/bet_beach1?referrer=raid','https://player.twitch.tv/?parent=example.com&channel=bet_beach1&muted=true']) assert.deepEqual(tvSourceFromLink(link),{kind:'twitch',channel:'bet_beach1'},link);
 for(const link of ['https://www.twitch.tv/videos/123456','https://www.twitch.tv/directory','https://www.twitch.tv/popout/bet_beach1/chat','https://www.twitch.tv/bet_beach1/clip/Abc','https://clips.twitch.tv/Abc','https://www.twitch.tv/','https://www.twitch.tv/ab','https://www.twitch.tv/a%20b%20c','https://eviltwitch.tv/bet_beach1','https://twitch.tv.example.com/bet_beach1','https://player.twitch.tv/?video=123456']) assert.equal(tvSourceFromLink(link),undefined,link);
 assert.deepEqual(parseTVSource({kind:'twitch',channel:'Bet_Beach1',url:'x'}),{kind:'twitch',channel:'bet_beach1'});
 for(const channel of ['','ab','a'.repeat(26),'bet beach','bet-beach','x&parent=evil.example','videos',7,null]) assert.equal(parseTVSource({kind:'twitch',channel}),undefined,String(channel));
 assert.equal(tvSourceKey({kind:'twitch',channel:'bet_beach1'}),'twitch:bet_beach1');
 assert.deepEqual(tvSourceFromLink('https://www.youtube.com/live/M7lc1UVf-VE?si=test'),{kind:'youtube',id:'M7lc1UVf-VE'});
});
test('reordered snapshot keys do not count as a TV change',()=>{
 const a={...emptyVillaTV(),source:{kind:'youtube' as const,id:'M7lc1UVf-VE'}};
 const b={source:{id:'M7lc1UVf-VE',kind:'youtube' as const},revision:a.revision,loop:a.loop,playing:a.playing,startedTick:a.startedTick,position:a.position};
 assert.equal(sameVillaTV(a,b),true);
 assert.deepEqual(parseTVSource({kind:'website',url:'https://example.com/'}),{kind:'website',url:'https://example.com/'});
 for(const url of ['javascript:alert(1)','http://example.com/','https://localhost/','https://user:pass@example.com/'])assert.equal(parseTVSource({kind:'website',url}),undefined);
});

test('resort TV uses authoritative lounge range, independent snapshots and a separate control channel',()=>{
 const f=fixture();f.owner.zone='sol-resort';Object.assign(f.owner,{x:-40,z:24});
 const load={action:'tv',operation:'load',revision:0,source:{kind:'youtube',id:'M7lc1UVf-VE'}};
 f.send(2,Op.ResortTV,{...load,x:-40,z:24,zone:'sol-resort'});assert.equal(f.state.resortTV.source,null,'client cannot forge its zone or position');
 f.owner.x=0;f.send(1,Op.ResortTV,load);assert.equal(f.state.resortTV.source,null,'reception is outside the remote area');
 f.owner.x=-40;f.send(1,Op.ResortTV,load);assert.deepEqual(f.state.resortTV.source,{kind:'youtube',id:'M7lc1UVf-VE'});
 assert.ok(f.packets.some(p=>p.op===Op.Snapshot&&p.data.resortTV?.source?.kind==='youtube'));
 f.guest.x=0;f.send(2,Op.ResortTV,{action:'tv',operation:'stop',revision:1});assert.ok(f.state.resortTV.source,'a visitor outside the lounge cannot stop it');
});
test('all resort lounge visitors share revision-guarded playback; no storage write is required',()=>{
 const f=fixture();for(const p of[f.owner,f.guest]){p.zone='sol-resort';Object.assign(p,{x:-40,z:24});}
 const send=(id:1|2,operation:string,extra={})=>f.send(id,Op.ResortTV,{action:'tv',operation,revision:f.state.resortTV.revision,...extra});
 f.nk.storageWrite=()=>{throw Error('Must not persist a public program');};
 send(2,'load',{source:{kind:'villa-mix'}});const first=f.state.resortTV;assert.equal(first.playing,true);
 assert.equal(tvPosition(first,first.startedTick+40),2);
 send(1,'seek',{position:45});send(2,'pause');assert.equal(f.state.resortTV.playing,false);assert.ok(f.state.resortTV.position>=45);
 const revision=f.state.resortTV.revision;f.send(1,Op.ResortTV,{action:'tv',operation:'stop',revision:revision-1});assert.equal(f.state.resortTV.revision,revision);
 send(1,'play');send(2,'loop',{loop:true});send(1,'restart');assert.equal(f.state.resortTV.position,0);assert.equal(f.state.resortTV.loop,true);
 f.owner.lastResortTVTick=10000;send(1,'stop');assert.ok(f.state.resortTV.source,'per-player flood protection');
 send(2,'stop');assert.equal(f.state.resortTV.source,null);
});
test('resort websites use the existing media validation and cannot accept seek or repeat',()=>{
 const f=fixture();f.guest.zone='sol-resort';Object.assign(f.guest,{x:-39,z:24});
 f.send(2,Op.ResortTV,{action:'tv',operation:'load',revision:0,source:{kind:'website',url:'http://localhost/'}});assert.equal(f.state.resortTV.source,null);
 f.send(2,Op.ResortTV,{action:'tv',operation:'load',revision:0,source:{kind:'website',url:'https://example.com/'}});assert.deepEqual(f.state.resortTV.source,{kind:'website',url:'https://example.com/'});
 for(const c of[{operation:'seek',position:2},{operation:'loop',loop:true}]){f.send(2,Op.ResortTV,{action:'tv',revision:1,...c});assert.equal(f.state.resortTV.revision,1);}
});
test('a live Twitch channel plays, pauses and stops for everyone but has no seek or repeat',()=>{
 const f=fixture();f.guest.zone='sol-resort';Object.assign(f.guest,{x:-39,z:24});
 const send=(operation:string,extra={})=>f.send(2,Op.ResortTV,{action:'tv',operation,revision:f.state.resortTV.revision,...extra});
 send('load',{source:{kind:'twitch',channel:'bet beach'}});assert.equal(f.state.resortTV.source,null);
 send('load',{source:{kind:'twitch',channel:'Bet_Beach1'}});assert.deepEqual(f.state.resortTV.source,{kind:'twitch',channel:'bet_beach1'});assert.equal(f.state.resortTV.playing,true);
 const revision=f.state.resortTV.revision;send('seek',{position:2});send('loop',{loop:true});assert.equal(f.state.resortTV.revision,revision);
 send('pause');assert.equal(f.state.resortTV.playing,false);send('play');assert.equal(f.state.resortTV.playing,true);send('stop');assert.equal(f.state.resortTV.source,null);
});
