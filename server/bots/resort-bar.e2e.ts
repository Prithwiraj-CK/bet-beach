/** Native gameplay test: two real clients, paid orders, carry, shared toast and consume. */
import assert from 'node:assert/strict';import {writeFile,mkdir} from 'node:fs/promises';
import {Op,Anim,TICK_RATE} from '@afterlife/shared';import {Bot,sleep,waitFor} from './bot';
const tag=Date.now().toString(36),a=new Bot('bar'+tag+'a'),b=new Bot('bar'+tag+'b');
const walk=async(bot:Bot,points:number[][])=>{for(const[x,z]of points){await bot.walkTo(x,z,.35,35);assert.ok(Math.hypot(bot.pos.x-x,bot.pos.z-z)<.8,'walk '+x+','+z);}};
try{
 await a.connect();await b.connect();await a.join();await b.join(a.matchId);
 a.send(Op.ResortBar,{action:'order',item:'chai'});await sleep(150);assert.equal(a.resortBar?.held[a.id],undefined,'remote forged order rejected');
 await Promise.all([a,b].map(p=>walk(p,[[23,49],[23,8],[23,-24],[4,-24],[4,-26.3]])));await walk(a,[[3.5,-26.3]]);await walk(b,[[4,-26.3]]);await sleep(250);
 const cashA=a.life!.cash,cashB=b.life!.cash;a.send(Op.ResortBar,{action:'order',item:'chai',price:0});b.send(Op.ResortBar,{action:'order',item:'lime'});
 await waitFor(()=>!!a.resortBar?.held[a.id]&&!!b.resortBar?.held[b.id],3000,'both carry real paid drinks');assert.equal(a.life!.cash,cashA-3);assert.equal(b.life!.cash,cashB-6);assert.equal(a.resortBar!.held[b.id].item,'lime');
 await sleep(1150);a.send(Op.ResortBar,{action:'toast'});await waitFor(()=>a.resortBar?.held[a.id]?.action==='toast',2000,'shared toast');assert.equal(a.resortBar!.held[a.id].startedTick,b.resortBar!.held[b.id].startedTick);assert.equal(a.resortBar!.held[a.id].remaining,3);
 await sleep(2500);a.send(Op.ResortBar,{action:'sip'});await waitFor(()=>a.resortBar?.held[a.id]?.remaining===2,2000,'one sip');await sleep(2500);
 await walk(a,[[4,-26.3],[4,-24],[-8,-24],[-23,-24],[-23,8],[-21,8],[-21,3.5]]);assert.equal(a.resortBar!.held[a.id].item,'chai','cup travels with walking player');a.send(Op.Seat,{seat:'sol-pool--21-2'});await waitFor(()=>a.last?.[4]===Anim.Sit,2000,'sit with cup');assert.equal(a.resortBar!.held[a.id].item,'chai');

 a.send(Op.Seat,{seat:null});await sleep(200);a.send(Op.ResortBar,{action:'discard'});await waitFor(()=>!a.resortBar?.held[a.id],2000,'put away cup');
 await walk(a,[[-21,8],[-23,8],[-23,-24],[3.5,-24]]);
 // A private QA backup belongs only to this fresh test account; never print its device key.
 if(process.env.RESORT_BAR_QA_BACKUP){await mkdir('.tools/resort-bar',{recursive:true});await writeFile('.tools/resort-bar/qa-login.json',JSON.stringify({format:'afterlife-account-v1',username:a.session.username,device:'afterlife-bot-'+a.name}),{mode:0o600});}
 console.log(JSON.stringify({players:2,passed:true,checks:['distant order rejection','server prices persisted','two clients see both cups','same-tick toast','sip count','carry on walking','put away'],cashSpent:[3,6],serverTicksPerSecond:TICK_RATE}));
}finally{await Promise.allSettled([a.close(),b.close()]);}
