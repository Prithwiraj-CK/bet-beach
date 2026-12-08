/** Native authority check. Requires the compiled resort backend; uses only fresh QA accounts. */
import assert from 'node:assert/strict';
import {Anim,Flag,Op,RESORT_CHAIRS,SOL_RESORT} from '@afterlife/shared';
import {Bot,client,sleep,waitFor} from './bot';
const stamp=Date.now().toString(36).slice(-5),name='sdqa'+stamp;
let a=new Bot(name),b=new Bot('sdb'+stamp);const connected=new Set<Bot>();let checks=0;
const check=(value:unknown,label:string)=>{assert.ok(value,label);checks++;console.log('✔ '+label);};
async function walk(p:Bot,x:number,z:number){await p.walkTo(x,z,.45,30);check(Math.hypot(p.pos.x-x,p.pos.z-z)<.8,'walk reached '+x+','+z+'; actual '+p.pos.x.toFixed(2)+','+p.pos.z.toFixed(2)+' snapshots '+p.snapshots);}
async function path(p:Bot,points:number[][]){for(const[x,z]of points)await walk(p,x,z);}
try{
 await a.connect();connected.add(a);await b.connect();connected.add(b);await a.join();await b.join(a.matchId);
 check(a.zone==='sol-resort'&&b.zone==='sol-resort','two players join the public resort');
 check(Math.hypot(a.pos.x-SOL_RESORT.inside.x,a.pos.z-SOL_RESORT.inside.z)<2,'a new player starts at the entrance');
 await waitFor(()=>a.others.has(b.id)&&b.others.has(a.id),2000,'resort peers');check(true,'resort peers see one another');
 const voice=async(p:Bot)=>(await client.rpc(p.session,'voice_token',{matchId:p.matchId})).payload as any;
 const roomA=await voice(a),roomB=await voice(b);check(roomA.room===roomB.room,'resort visitors share a voice room');
 await Promise.all([a,b].map(p=>path(p,[[-26,48],[-26,27],[-19.1,27]])));
 const seat=RESORT_CHAIRS[0];a.send(Op.Seat,{seat:seat.id});await waitFor(()=>a.last?.[4]===Anim.Sit,2000,'sit');check(!!(a.last![5]&Flag.Locked),'chair seats the real player');
 b.send(Op.Seat,{seat:seat.id});await sleep(200);check(b.last?.[4]!==Anim.Sit,'another player cannot take an occupied chair');
 a.send(Op.Seat,{seat:null});await waitFor(()=>a.last?.[4]!==Anim.Sit,2000,'stand');check(true,'stand up releases the chair');
 // Clear paths beside the reception and counter; then enter two opposite suites.
 await path(a,[[-24,17],[-23,-7],[-34,-7],[-34,1]]);check(true,'walk inside the grand suite, south end');
 await path(a,[[-34,-7],[-23,-7],[-23,-43],[-34,-43],[-34,-35]]);check(true,'walk inside the grand suite, north end');
 await path(a,[[-34,-43],[-23,-43],[-23,-29],[23,-29],[23,-43],[34,-43],[34,-35]]);check(true,'cross to the north garden court');
 await path(a,[[34,-43],[23,-43],[23,-7],[34,-7],[34,1]]);check(true,'cross to the south garden court');
 await path(a,[[34,-7],[23,-7],[23,8],[0,8],[0,-10]]);await waitFor(()=>!!(a.last![5]&Flag.Swimming),2000,'pool swimming');check(true,'lagoon pool enables server-confirmed swimming');
 await path(a,[[0,8],[23,8],[23,-43],[6,-43],[6,-52]]);await waitFor(()=>!!(a.last![5]&Flag.Swimming),2000,'infinity swimming');check(true,'infinity pool enables swimming');
 await path(a,[[6,-43],[23,-43],[23,17],[0,17],[0,35]]);
 const oldId=a.session.user_id;await a.close();connected.delete(a);a=new Bot(name);await a.connect();connected.add(a);await a.join(b.matchId);
 check(a.session.user_id===oldId&&Math.hypot(a.pos.x,a.pos.z-35)<2,'same account reconnects where it left');
 console.log(checks+' native resort checks passed');
}finally{for(const p of connected)await p.close();}
