import assert from 'node:assert/strict';import test from 'node:test';
import {handleResortBar,stepRefreshment,type BarCustomer,type BarContext} from '../nakama/src/resortBar';
import {RESORT_MENU,RESORT_BAR,TICK_RATE} from '@afterlife/shared';
function setup(){const a:BarCustomer={id:1,zone:'sol-resort',...RESORT_BAR.service,lastMoveTick:-100},b:BarCustomer={id:2,zone:'sol-resort',x:4.3,z:-26.3,lastMoveTick:-100};let cash=50,charges=0,serves=0,blocked=false,available=true;const notes:string[]=[];const c:BarContext={tick:100,customer:a,players:[a,b],blocked:()=>blocked,unavailable:()=>!available,purchase:price=>{if(cash<price)return false;cash-=price;charges++;return true;},notice:(_,text)=>notes.push(text),serving:()=>serves++};return{a,b,c,notes,get cash(){return cash},get charges(){return charges},get serves(){return serves},blocked:(v:boolean)=>blocked=v,available:(v:boolean)=>available=v};}
test('bar rejects forged orders and distant, wrong-zone or unavailable customers; cash comes only from the shared menu',()=>{
 const f=setup();for(const item of['__proto__','constructor','free',null,{},4])handleResortBar(f.c,{action:'order',item,price:-999,remaining:999});assert.equal(f.charges,0);
 f.a.x=50;handleResortBar(f.c,{action:'order',item:'chai'});f.a.x=3.5;f.a.zone='elsewhere';handleResortBar(f.c,{action:'order',item:'chai'});f.a.zone='sol-resort';f.available(false);handleResortBar(f.c,{action:'order',item:'chai'});assert.equal(f.charges,0);
 f.available(true);handleResortBar(f.c,{action:'order',item:'chai',price:0});assert.equal(f.cash,47);assert.equal(f.charges,1);assert.deepEqual(f.a.refreshment,{item:'chai',remaining:3});assert.equal(f.serves,1);
 f.c.tick+=30;handleResortBar(f.c,{action:'order',item:'berry'});assert.equal(f.charges,1,'an occupied hand cannot be charged again');
});
test('carrying survives walking and sitting; sips are rate-limited and the last portion clears only after the animation',()=>{
 const f=setup();handleResortBar(f.c,{action:'order',item:'chai'});f.c.tick+=TICK_RATE;f.a.lastMoveTick=f.c.tick;handleResortBar(f.c,{action:'sip'});assert.equal(f.a.refreshment!.remaining,3);
 f.a.lastMoveTick=-100;for(let n=3;n>0;n--){handleResortBar(f.c,{action:'sip'});assert.equal(f.a.refreshment!.remaining,n-1);f.c.tick+=21;handleResortBar(f.c,{action:'sip'});assert.equal(f.a.refreshment!.remaining,n-1);f.c.tick+=49;stepRefreshment(f.a,f.c.tick);}
 assert.equal(f.a.refreshment,undefined);assert.equal(f.cash,47);
});
test('a shared toast uses one server start tick, excludes blocked, moving or distant people, and never consumes a sip',()=>{
 const f=setup();f.a.refreshment={item:'chai',remaining:3};f.b.refreshment={item:'lime',remaining:3};f.blocked(true);handleResortBar(f.c,{action:'toast'});assert.equal(f.b.refreshment.action,undefined);
 f.blocked(false);f.c.tick+=30;f.b.x=20;handleResortBar(f.c,{action:'toast'});assert.equal(f.b.refreshment.action,undefined);f.c.tick+=30;f.b.x=4.3;f.b.lastMoveTick=f.c.tick;handleResortBar(f.c,{action:'toast'});assert.equal(f.b.refreshment.action,undefined);
 f.b.lastMoveTick=-100;f.c.tick+=30;handleResortBar(f.c,{action:'toast'});assert.equal(f.a.refreshment.startedTick,f.b.refreshment.startedTick);assert.equal(f.b.refreshment.action,'toast');assert.equal(f.b.refreshment.remaining,3);assert.equal(f.a.refreshment.remaining,3);assert.equal(f.charges,0);
 stepRefreshment(f.a,f.c.tick+49);assert.equal(f.a.refreshment.action,undefined);f.a.zone='elsewhere';stepRefreshment(f.a,f.c.tick+50);assert.equal(f.a.refreshment,undefined);
});
test('snacks cannot toast, unknown dialogue is ignored, and four valid menu items are finite paid choices',()=>{
 const f=setup();handleResortBar(f.c,{action:'talk',topic:'__proto__'});assert.deepEqual(f.notes,[]);handleResortBar(f.c,{action:'talk',topic:'resort'});assert.match(f.notes[0],/^Bartender:/);
 f.c.tick+=30;handleResortBar(f.c,{action:'order',item:'samosa'});f.c.tick+=30;handleResortBar(f.c,{action:'toast'});assert.equal(f.a.refreshment!.action,undefined);assert.equal(Object.keys(RESORT_MENU).length,4);
});

test('talking never delays a paid order, and a repeated action receives a visible cooldown reply',()=>{
 const f=setup();handleResortBar(f.c,{action:'talk',topic:'recommend'});
 handleResortBar(f.c,{action:'order',item:'chai'});assert.equal(f.cash,47);assert.equal(f.a.refreshment?.item,'chai');
 handleResortBar(f.c,{action:'sip'});assert.equal(f.a.refreshment?.remaining,3);assert.match(f.notes.at(-1)!,/^Bartender: One moment/);
});

test('fixed voice replies follow validated actions; busy staff cannot charge an order',()=>{
 const f=setup(),spoken:string[]=[];f.c.speak=line=>spoken.push(line);f.c.staffBusy=()=>true;
 handleResortBar(f.c,{action:'order',item:'lime'});assert.equal(f.charges,0);assert.equal(f.a.refreshment,undefined);
 f.c.staffBusy=()=>false;handleResortBar(f.c,{action:'talk',topic:'welcome'});assert.deepEqual(spoken,['welcome']);
 handleResortBar(f.c,{action:'talk',topic:'today'});assert.equal(spoken.length,1,'dialogue cooldown cannot stack voices');
 f.c.tick+=TICK_RATE;handleResortBar(f.c,{action:'talk',topic:'today'});assert.equal(spoken.at(-1),'today');
 handleResortBar(f.c,{action:'order',item:'samosa'});assert.equal(spoken.at(-1),'snack');assert.equal(f.cash,46);
});
