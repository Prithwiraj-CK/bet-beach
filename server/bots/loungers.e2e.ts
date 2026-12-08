/** Normal destination/seat protocol: occupancy, remote pose anchor and safe get-up. */
import assert from 'node:assert/strict';import{mkdir,writeFile}from'node:fs/promises';
import{Anim,Op,RESORT_CHAIRS}from'@afterlife/shared';import{Bot,sleep,waitFor}from'./bot';
const tag=Date.now().toString(36).slice(-6),a=new Bot('la'+tag),b=new Bot('lb'+tag),seat=RESORT_CHAIRS.find(s=>s.pose==='recline')!;
const walk=async(p:Bot,points:number[][])=>{for(const[x,z]of points){await p.walkTo(x,z,.3,40);assert.ok(Math.hypot(p.pos.x-x,p.pos.z-z)<.7,'clear route '+x+','+z);}};
try{
 await Promise.all([a.connect(),b.connect()]);await a.join();await b.join(a.matchId);
 await Promise.all([a,b].map(p=>walk(p,[[23,49],[23,8],[23,-24],[-23,-24],[-23,-18],[-22.8,-18]])));
 a.send(Op.Seat,{seat:seat.id});await waitFor(()=>a.last?.[4]===Anim.Sit,2000,'lie down');await waitFor(()=>b.others.get(a.id)?.[4]===Anim.Sit,2000,'remote anchor');
 assert.ok(Math.hypot(a.pos.x-seat.x,a.pos.z-seat.z)<.01);b.send(Op.Seat,{seat:seat.id});await sleep(250);assert.notEqual(b.last?.[4],Anim.Sit,'occupied chaise rejected');
 a.send(Op.Seat,{seat:null});await waitFor(()=>a.last?.[4]!==Anim.Sit,2000,'get up');await walk(a,[[-19.2,-24],[-23,-24],[-23,-18]]);
 b.send(Op.Seat,{seat:seat.id});await waitFor(()=>b.last?.[4]===Anim.Sit,2000,'seat released');b.send(Op.Seat,{seat:null});await waitFor(()=>b.last?.[4]!==Anim.Sit,2000,'second get up');
 if(process.env.LOUNGER_QA_BACKUP){await mkdir('.tools/lounger-qa',{recursive:true});await writeFile('.tools/lounger-qa/login.json',JSON.stringify({format:'afterlife-account-v1',username:a.session.username,device:'afterlife-bot-'+a.name}),{mode:0o600});}
 console.log(JSON.stringify({passed:true,players:2,seat:seat.id,checks:['normal resort destination','clear walking approach','lie-down anchor','remote synchronization','exclusive occupancy','get up and walk','released seat reusable']}));
}finally{await Promise.allSettled([a.close(),b.close()]);}
