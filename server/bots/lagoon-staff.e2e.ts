/** Two real Nakama clients exercise drinks, voice acknowledgements and all core bartender pairs. */
import assert from 'node:assert/strict';
import {BAR_VOICES,Flag,Op,PAIR_KINDS,PAIR_SPECS,RESORT_BAR,STARTING_CASH,randomAppearance} from '@afterlife/shared';
import {Bot,client,sleep,waitFor} from './bot';
const tag=Date.now().toString(36).slice(-6),a=new Bot('la'+tag),b=new Bot('lb'+tag);
async function walk(bot:Bot,points:number[][]){for(const[x,z]of points){await bot.walkTo(x,z,.2,40);assert.ok(Math.hypot(bot.pos.x-x,bot.pos.z-z)<.6,`walk ${x},${z}`);}}
try{
 await a.connect();await b.connect();await a.join();await b.join(a.matchId);
 await walk(a,[[23,49],[23,8],[23,-24],[9.2,-24]]);await walk(b,[[23,49],[23,8],[23,-24],[9.5,-26],[2.5,-26.3]]);
 a.send(Op.ResortBar,{action:'talk',topic:'welcome'});await waitFor(()=>a.residentReplies.some(r=>r.voice==='welcome'&&r.text===BAR_VOICES.welcome),3000,'validated welcome voice');
 await sleep(1100);a.send(Op.ResortBar,{action:'talk',topic:'today'});await waitFor(()=>a.residentReplies.some(r=>r.voice==='today'&&r.text===BAR_VOICES.today),2000,'today voice');
 const completed:string[]=[];
 for(const kind of PAIR_KINDS){
  await walk(a,[[9.5,-26.55],[3.5,-26.3]]);a.send(Op.ResortBar,{action:'interact',kind});await waitFor(()=>a.resortBar?.staff?.interaction?.kind===kind,2000,'staff task '+kind);
  const cash=b.life!.cash;b.send(Op.ResortBar,{action:'order',item:'chai'});await sleep(250);assert.equal(b.life!.cash,cash,'no charge while staff is away');
  await waitFor(()=>a.resortBar?.staff?.interaction?.stage==='active',20000,'actual pair '+kind);assert.equal(a.resortBar?.staff?.interaction?.stage,'active');assert.equal(b.resortBar?.staff?.interaction?.customer,a.id);
  assert.ok(Math.abs(Math.hypot(a.last![1]-a.resortBar!.staff!.x,a.last![2]-a.resortBar!.staff!.z)-PAIR_SPECS[kind].distance)<.01);
  if(kind==='holdhands')assert.ok(a.last![5]&Flag.HoldLeader);
  if(kind==='cuddle')assert.ok(a.last![5]&Flag.Cuddling);
  a.send(Op.Release,{});await waitFor(()=>a.last?.[7]!==RESORT_BAR.bartenderId,2000,'release '+kind);
  await waitFor(()=>!!a.resortBar?.staff&&!a.resortBar.staff.walking&&!a.resortBar.staff.interaction&&Math.hypot(a.resortBar.staff.x-RESORT_BAR.home.x,a.resortBar.staff.z-RESORT_BAR.home.z)<.01,12000,'return '+kind);
  completed.push(kind);
 }

 for(const body of ['male','female'] as const){
  await client.rpc(a.session,'update_appearance',{matchId:a.matchId,appearance:{...randomAppearance(()=>.4),body,height:1}});
  await waitFor(()=>a.appearances.get(a.id)?.body===body,3000,'base '+body);
  await walk(a,[[9.5,-26.55],[3.5,-26.3]]);a.send(Op.ResortBar,{action:'interact',kind:'standingLotus'});
  await waitFor(()=>a.resortBar?.staff?.interaction?.stage==='active',20000,'Lotus '+body);
  assert.equal(a.resortBar!.staff!.interaction!.importedPair,'standing-lotus-lagoon');
  assert.equal(b.resortBar?.staff?.interaction?.importedPair,'standing-lotus-lagoon');
  assert.ok(Math.abs(a.last![3]-a.resortBar!.staff!.ry)<.001,'source-relative orientation');
  if(body==='female')await client.rpc(a.session,'update_appearance',{matchId:a.matchId,appearance:{...randomAppearance(()=>.4),body:'male',height:1}});
  else a.send(Op.ResidentTalk,{id:RESORT_BAR.bartenderId,action:'animation-failed',pairId:'standing-lotus-lagoon'});
  await waitFor(()=>a.last?.[7]!==RESORT_BAR.bartenderId,2000,'playback failure or appearance change releases '+body);
  await waitFor(()=>!!a.resortBar?.staff&&!a.resortBar.staff.returning&&!a.resortBar.staff.interaction,12000,'Lotus return '+body);
  completed.push('standingLotus-'+body);
 }
 await walk(a,[[9.5,-26.55],[3.5,-26.3]]);a.send(Op.ResortBar,{action:'order',item:'chai'});await waitFor(()=>a.life?.cash===STARTING_CASH-3&&a.resortBar?.held[a.id]?.item==='chai',2000,'paid drink after return');assert.ok(a.residentReplies.some(r=>r.voice==='ready'));
 await sleep(1100);a.send(Op.ResortBar,{action:'sip'});await waitFor(()=>a.resortBar?.held[a.id]?.remaining===2,2000,'drink sip');
 console.log(JSON.stringify({passed:true,clients:2,interactions:completed,checks:['welcome and today voice acknowledgements','no charge while staff away','both clients see same staff task','guided walk from counter and exact pair spacing','Lotus both base bodies and failed-playback release','release every pair','return to counter','paid drink and sip after return'],cash:[a.life!.cash,b.life!.cash]}));
}catch(e){console.log(JSON.stringify({position:a.last,staff:a.resortBar?.staff,notices:a.notices.slice(-8),peer:b.notices.slice(-4)}));throw e;}finally{await Promise.allSettled([a.close(),b.close()]);}
