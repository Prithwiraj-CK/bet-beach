import {RESORT_MENU,RESORT_BAR,BAR_REPLIES,atResortBar,isRefreshment,TICK_RATE} from '@afterlife/shared';
import type {CarriedRefreshment,BarVoice} from '@afterlife/shared';
export interface BarCustomer{id:number;zone:string;x:number;z:number;lastMoveTick:number;refreshment?:CarriedRefreshment;lastBarTick?:number;lastBarTalkTick?:number;}
export interface BarContext{
 tick:number;customer:BarCustomer;players:BarCustomer[];blocked:(a:BarCustomer,b:BarCustomer)=>boolean;
 unavailable:(p:BarCustomer)=>boolean;purchase:(price:number)=>boolean;
 notice:(p:BarCustomer,text:string)=>void;serving:()=>void;staffBusy?:()=>boolean;speak?:(line:BarVoice)=>void;
}
/** One authoritative request path; no client-supplied price, quantity, position or target. */
export function handleResortBar(c:BarContext,msg:any):void{
 const p=c.customer,t=c.tick;
 if(p.zone!=='sol-resort'||c.unavailable(p))return;
 if(msg?.action==='talk'){
  if(!(atResortBar(p.zone,p.x,p.z)||Math.hypot(p.x-RESORT_BAR.meeting.x,p.z-RESORT_BAR.meeting.z)<=2.2)||!Object.prototype.hasOwnProperty.call(BAR_REPLIES,msg.topic))return;
  if(t-(p.lastBarTalkTick??-1000)<TICK_RATE){c.notice(p,'Bartender: One moment, please.');return;}
  p.lastBarTalkTick=t;c.notice(p,BAR_REPLIES[msg.topic as keyof typeof BAR_REPLIES]);c.speak?.(msg.topic);return;
 }
 if(t-(p.lastBarTick??-1000)<TICK_RATE){c.notice(p,'Bartender: One moment, please.');return;}
 if(msg?.action==='order'){
  if(!atResortBar(p.zone,p.x,p.z)||!isRefreshment(msg.item))return;
  if(c.staffBusy?.()){c.notice(p,'Bartender: I will be back at the counter shortly.');return;}
  if(p.refreshment){c.notice(p,'Finish or put away what you are holding before ordering again.');return;}
  p.lastBarTick=t;
  const itemId=msg.item;
  if(!isRefreshment(itemId))return;
  const item=RESORT_MENU[itemId];if(!c.purchase(item.price))return;
  p.refreshment={item:itemId,remaining:item.uses};c.serving();c.speak?.(item.kind==='snack'?'snack':'ready');c.notice(p,'Bartender: Your '+item.name.toLowerCase()+' is ready. Take it with you.');return;
 }
 const held=p.refreshment;if(!held)return;
 if(msg?.action==='discard'){p.lastBarTick=t;p.refreshment=undefined;c.notice(p,'Cup or plate put away.');return;}
 if(msg?.action==='sip'){
  if(t-p.lastMoveTick<=2)return;
  p.lastBarTick=t;
  // Keep the last portion visible through its final sip/bite, then expire in simulation.
  if(held.remaining<=0||held.action&&t-(held.startedTick??0)<2.4*TICK_RATE)return;
  held.remaining--;held.action='sip';held.startedTick=t;return;
 }
 if(msg?.action==='toast'){
  if(RESORT_MENU[held.item].kind==='snack'||held.remaining<=0||t-p.lastMoveTick<=2)return;
  const friends=c.players.filter(other=>other.id!==p.id&&other.zone===p.zone&&other.refreshment&&other.refreshment.remaining>0&&RESORT_MENU[other.refreshment.item].kind!=='snack'&&t-other.lastMoveTick>2&&!c.unavailable(other)&&!c.blocked(p,other)&&Math.hypot(other.x-p.x,other.z-p.z)<=2.5&&t-(other.lastBarTick??-1000)>=TICK_RATE);
  if(!friends.length){p.lastBarTick=t;c.notice(p,'Stand near a friend holding a drink to toast together.');return;}
  for(const person of[p,...friends]){person.lastBarTick=t;person.refreshment!.action='toast';person.refreshment!.startedTick=t;c.notice(person,'Cheers!');}
 }
}
export function stepRefreshment(p:BarCustomer,tick:number){
 const h=p.refreshment;if(!h)return;
 if(p.zone!=='sol-resort'){p.refreshment=undefined;return;}
 if(h.action&&tick-(h.startedTick??0)>=Math.round(2.4*TICK_RATE)){
  if(h.remaining<=0)p.refreshment=undefined;
  else{delete h.action;delete h.startedTick;}
 }
}
