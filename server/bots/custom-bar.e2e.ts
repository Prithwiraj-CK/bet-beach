/** Real destination entry, paid drinks and all six authoritative custom bar stools. */
import assert from 'node:assert/strict';import {STARTING_CASH,Anim,Op,RESORT_CHAIRS} from '@afterlife/shared';import {Bot,sleep,waitFor} from './bot';
const tag=Date.now().toString(36).slice(-6),a=new Bot('ca'+tag),b=new Bot('cb'+tag);
const walk=async(bot:Bot,points:number[][])=>{for(const[x,z]of points){await bot.walkTo(x,z,.25,35);assert.ok(Math.hypot(bot.pos.x-x,bot.pos.z-z)<.65,`walk ${x},${z}`);}};
try{
 await Promise.all([a.connect(),b.connect()]);await a.join();await b.join(a.matchId);await waitFor(()=>a.zone==='sol-resort'&&b.zone==='sol-resort',3000,'normal resort entry');
 await Promise.all([a,b].map(p=>walk(p,[[23,49],[23,8],[23,-24],[4,-24],[4,-26.3]])));await walk(a,[[3.5,-26.3]]);
 a.send(Op.ResortBar,{action:'order',item:'chai'});b.send(Op.ResortBar,{action:'order',item:'lime'});await waitFor(()=>a.life?.cash===STARTING_CASH-3&&b.life?.cash===STARTING_CASH-6,3000,'real server-priced orders');await waitFor(()=>!!a.resortBar?.held[a.id]&&!!b.resortBar?.held[b.id],2000,'both held drinks');
 await sleep(1100);a.send(Op.ResortBar,{action:'toast'});await waitFor(()=>a.resortBar?.held[a.id]?.action==='toast',2000,'shared toast');assert.equal(a.resortBar?.held[a.id].startedTick,b.resortBar?.held[b.id].startedTick);await sleep(2500);
 await walk(a,[[4,-26.3],[4,-24]]);
 const seats=RESORT_CHAIRS.filter(s=>s.area==='Lagoon Bar');assert.equal(seats.length,6);
 for(const seat of seats){
  await walk(a,[[seat.x,-24]]);a.send(Op.Seat,{seat:seat.id});await waitFor(()=>a.last?.[4]===Anim.Sit,2000,'sit '+seat.id);assert.equal(a.resortBar?.held[a.id].item,'chai');
  assert.ok(Math.hypot(a.pos.x-seat.x,a.pos.z-seat.z)<.01);a.send(Op.Seat,{seat:null});await waitFor(()=>a.last?.[4]!==Anim.Sit,2000,'stand '+seat.id);
  assert.ok(Math.abs(a.pos.z+26.5)<.05,'stand in clear counter/stool gap');await walk(a,[[seat.x===5?4:seat.x+1,-26.5],[seat.x===5?4:seat.x+1,-24]]);
 }
 await walk(a,[[4,-24],[4,-26.3]]);for(let i=0;i<10;i++){a.move(0,0);await sleep(1000/30);}await sleep(200);a.send(Op.ResortBar,{action:'sip'});await waitFor(()=>a.resortBar?.held[a.id]?.remaining===2,2000,'sip after stool use');
 console.log(JSON.stringify({passed:true,players:2,checks:['normal destination entry','clear route between stools','paid chai and cooler','shared toast tick','all six stools','stand and walk after every stool','cup persists while sitting','sip after standing'],cash:[a.life?.cash,b.life?.cash],stools:seats.map(s=>s.id)}));
}catch(e){console.log(JSON.stringify({held:a.resortBar?.held[a.id],position:a.last,notices:a.notices.slice(-6)}));throw e;}finally{await Promise.allSettled([a.close(),b.close()]);}
