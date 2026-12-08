/** Run on an isolated native backend. All accounts are newly-created QA identities. */
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {Anim,Op,RESORT_CHAIRS,tvPosition,type SnapshotMsg} from '@afterlife/shared';
import {Bot,sleep,waitFor} from './bot';
const stamp=Date.now().toString(36).slice(-7),a=new Bot('tva'+stamp),b=new Bot('tvb'+stamp),outside=new Bot('tvo'+stamp);
const received=new Map<Bot,SnapshotMsg>();let checks=0;
const check=(name:string)=>{checks++;console.log('PASS '+name);};
const tv=(p=a)=>received.get(p)?.resortTV;
const walk=async(p:Bot,points:number[][])=>{for(const[x,z]of points){await p.walkTo(x,z,.35,25);assert.ok(Math.hypot(p.pos.x-x,p.pos.z-z)<.8,'walk route '+x+','+z+'; actual '+p.pos.x+','+p.pos.z);}p.move(0,0);};
try{
 for(const p of[a,b,outside]){await p.connect();const original=p.socket.onmatchdata;p.socket.onmatchdata=md=>{original(md);if(md.match_id===p.matchId&&md.op_code===Op.Snapshot)received.set(p,JSON.parse(new TextDecoder().decode(md.data as Uint8Array)));};}
 await a.join();await b.join(a.matchId);await outside.join(a.matchId);
 check('three visitors enter the resort');
 const command=async(p:Bot,operation:string,extra={})=>{await sleep(650);const rev=tv()!.revision;p.send(Op.ResortTV,{action:'tv',operation,revision:rev,...extra});await waitFor(()=>tv()?.revision===rev+1,3500,'shared '+operation);await waitFor(()=>tv(b)?.revision===rev+1,2000,'second viewer receives '+operation);};
 const initialRevision=tv()!.revision;
 const load={action:'tv',operation:'load',revision:initialRevision,source:{kind:'youtube',id:'M7lc1UVf-VE'}};
 a.send(Op.ResortTV,load);outside.send(Op.ResortTV,{...load,x:-40,z:24});await sleep(700);assert.equal(tv()?.revision,initialRevision);check('reception and forged outsider controls rejected');
 await Promise.all([a,b].map((p,i)=>walk(p,[[-26,48],[-26,15],[-40+i,15],[-40+i,24]])));
 await command(a,'load',{source:{kind:'youtube',id:'M7lc1UVf-VE'}});assert.equal(tv(b)?.source?.kind,'youtube');check('same program reaches both viewers');
 const rev=tv()!.revision;a.send(Op.ResortTV,{action:'tv',operation:'stop',revision:rev-1});await sleep(650);assert.equal(tv()?.revision,rev);check('stale revision cannot overwrite the program');
 await command(b,'seek',{position:32});await command(a,'pause');assert.equal(tv(b)?.playing,false);assert.equal(tvPosition(tv()!,999999),tv()!.position);check('another visitor seeks and pauses the shared timeline');
 await command(b,'play');await command(a,'loop',{loop:true});await command(b,'restart');assert.equal(tv()?.position,0);assert.equal(tv()?.loop,true);check('resume, repeat and replay work');
 // Chair faces the screen; approach from its authoritative front without crossing the TV cabinet.
 await walk(a,[[-35.5,24],[-35.5,28]]);a.send(Op.Seat,{seat:'sol-lounge--37-28'});await waitFor(()=>a.last?.[4]===Anim.Sit,3000,'sit at TV');assert.ok(RESORT_CHAIRS.find(s=>s.id==='sol-lounge--37-28'));a.send(Op.Seat,{seat:null});await waitFor(()=>a.last?.[4]!==Anim.Sit,3000,'stand');check('existing lounge chair still seats and releases a viewer');
 await command(a,'load',{source:{kind:'website',url:'https://example.com/'}});await command(b,'pause');assert.equal(tv(b)?.source?.kind,'website');check('website selection and closed state shared');
 await command(a,'stop');assert.equal(tv(b)?.source,null);check('turn off clears both viewers');
 await walk(a,[[-40,24]]);await walk(b,[[-39,24]]);
 await mkdir('.tools/resort-tv',{recursive:true});for(const [key,p]of[['a',a],['b',b]] as const)await writeFile('.tools/resort-tv/qa-'+key+'.json',JSON.stringify({format:'afterlife-account-v1',username:p.session.username,device:'afterlife-bot-'+p.name}),{mode:0o600});
 console.log(JSON.stringify({checks,errors:0}));
}finally{await Promise.allSettled([a,b,outside].map(p=>p.close()));}
