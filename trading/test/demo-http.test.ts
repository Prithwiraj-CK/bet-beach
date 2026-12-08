import {test} from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {createTradingServer} from '../src/http.js';
import {setup,rid} from './fakes.js';

test('12 demo users trade through HTTP with all external fetches blocked; duplicate confirms execute once',async()=>{
 const t=setup();const oldFetch=globalThis.fetch;let externalCalls=0;
 globalThis.fetch=async()=>{externalCalls++;throw Error('External network disabled in demo');};
 const server=createTradingServer(t.service,async token=>token.startsWith('demo:')?{userId:token.slice(5)}:null);
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=(server.address() as {port:number}).port;
 const call=(user:string,path:string,body?:unknown)=>new Promise<any>((resolve,reject)=>{
  const req=request({host:'127.0.0.1',port,path:'/trading/'+path,method:body===undefined?'GET':'POST',headers:{authorization:'Bearer '+(user?'demo:'+user:'invalid'),'content-type':'application/json'}},res=>{let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));});req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
 });
 try{
  assert.equal((await call('','status')).status,401);
  await Promise.all(Array.from({length:12},(_,i)=>(async()=>{
   const u='demo'+i;await t.player(u);
   for(const action of [{kind:'predictBuy',marketId:'POLY-1',side:'yes',usdc:'20'},{kind:'perpsOpen',asset:'SOL',side:'long',usdc:'50',leverage:5}]){
    const q=await call(u,'quote',{...action,requestId:rid()});assert.equal(q.status,200);
    const body={quoteId:q.body.quoteId,privyToken:'privy:'+u};
    const r=await call(u,'confirm',body);assert.equal(r.body.status,'confirmed');
    const again=await call(u,'confirm',body);assert.deepEqual(again.body.signatures,r.body.signatures);
   }
  })()));
  assert.equal(t.api.executed.length,24);assert.equal(externalCalls,0);
 }finally{globalThis.fetch=oldFetch;await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
