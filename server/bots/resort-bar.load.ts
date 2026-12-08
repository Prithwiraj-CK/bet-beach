/** Nineteen ordinary destination-chooser clients beside one browser. No teleports. */
import assert from 'node:assert/strict';import {Op,TICK_RATE} from '@afterlife/shared';import {Bot,client,percentile,sleep,waitFor} from './bot';import {nextLoadTick} from './load-clock';
const tag=Date.now().toString(36).slice(-5),bots=Array.from({length:19},(_,i)=>new Bot('bl'+tag+i));
try{
 await Promise.all(bots.map(b=>b.connect()));await bots[0].join();await Promise.all(bots.slice(1).map(b=>b.join(bots[0].matchId)));
 await waitFor(()=>bots.every(b=>b.zone==='sol-resort'),3000,'nineteen public resort destination entries');
 for(const[x,z]of[[23,49],[23,8],[23,-24],[4,-24],[4,-26.3]]){await Promise.all(bots.map(b=>b.walkTo(x,z,.35,35)));assert.ok(bots.every(b=>Math.hypot(b.pos.x-x,b.pos.z-z)<.8),'approach '+x+','+z);}
 for(let i=0;i<10;i++){bots.forEach(b=>b.move(0,0));await sleep(1000/TICK_RATE);}await sleep(200);
 bots.forEach(b=>b.send(Op.ResortBar,{action:'order',item:'lime'}));await waitFor(()=>bots.every(b=>!!b.resortBar?.held[b.id]),5000,'all nineteen paid coolers');await sleep(2500);
 console.log('Nineteen carried-drink clients ready at bar');bots[0].send(Op.Chat,{text:'Lagoon bar sample'});bots.forEach(b=>b.corrections=[]);
 const route=[[-1,-24],[4,-24],[4,-23.8],[-1,-23.8]],steps=bots.map(()=>0),start=Date.now(),snaps=bots.map(b=>b.snapshots);let deadline=start,skipped=0,late=0;
 while(Date.now()-start<30000){bots.forEach((b,i)=>{let[x,z]=route[steps[i]%route.length];if(Math.hypot(x-b.pos.x,z-b.pos.z)<.5){steps[i]++;[x,z]=route[steps[i]%route.length];}const dx=x-b.pos.x,dz=z-b.pos.z,d=Math.hypot(dx,dz);b.move(dx/d,dz/d,i%3===0);});const next=nextLoadTick(deadline,Date.now(),1000/TICK_RATE);deadline=next.deadline;skipped+=next.skipped;late=Math.max(late,next.late);await sleep(Math.max(0,deadline-Date.now()));}
 const seconds=(Date.now()-start)/1000,corrections=bots.flatMap(b=>b.corrections),rates=bots.map((b,i)=>(b.snapshots-snaps[i])/seconds),stats=(await client.rpc(bots[0].session,'match_stats',{matchId:bots[0].matchId})).payload as any;
 const result={players:stats.players,bots:19,carriedDrinks:bots.filter(b=>b.resortBar?.held[b.id]).length,seconds,minimumRouteLegs:Math.min(...steps),minimumSnapshotsPerSecond:Math.min(...rates),predictionCm:{p95:percentile(corrections,95)*100,max:percentile(corrections,100)*100,samples:corrections.length},inputClock:{skippedIntervals:skipped,maximumLatenessMs:late},serverLast10Seconds:stats.stats};console.log(JSON.stringify(result,null,2));
 assert.equal(stats.players,20);assert.equal(result.carriedDrinks,19);assert.ok(result.minimumRouteLegs>5);assert.ok(result.minimumSnapshotsPerSecond>19);assert.ok(corrections.length>10000);assert.ok(result.predictionCm.max<.1);assert.equal(skipped,0);await sleep(2000);
}catch(e){console.log(JSON.stringify({phase:'failed',clients:bots.map(b=>({name:b.name,zone:b.zone,pos:[b.pos.x,b.pos.z],held:!!b.resortBar?.held[b.id],notices:b.notices.slice(-2)}))}));throw e;}finally{await Promise.allSettled(bots.map(b=>b.close()));}
