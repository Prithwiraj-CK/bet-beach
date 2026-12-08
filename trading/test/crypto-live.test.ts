import test from 'node:test';
import assert from 'node:assert/strict';
import {Jupiter} from '../src/jupiter.js';
const NOW=1_796_282_000_000;
function event(id:string,close:number){return {eventId:id,metadata:{title:id},tags:['crypto','5m'],category:'crypto',isLive:true,markets:[{marketId:id+'-UP',title:'Up',status:'open',closeTime:close/1000,pricing:{buyYesPriceUsd:'550000',buyNoPriceUsd:'460000'}}]};}
for(const category of ['crypto-live','5m','15m'])test(`${category} discovers live crypto and excludes expired open records`,async()=>{
 let path='';const j=new Jupiter(()=> 'fixture-key',async url=>{path=url;return {data:[event('expired',NOW-1),event('active',NOW+300000)]};},()=>NOW);
 const events=await j.category(category,24);const params=new URL(path).searchParams;
 assert.equal(params.get('category'),'crypto');assert.equal(params.get('filter'),'live');
 assert.equal(params.get('tags'),category==='crypto-live'?null:category);
 assert.deepEqual(events.map(e=>e.eventId),['active']);
 assert.equal(events[0].interval,'5m');
 assert.equal(events[0].closeTime,NOW+300000,'countdown uses market close time when event metadata omits it');
 await j.category(category,24);assert.equal(events[0].markets[0].buyYesUsd,.55);
});
