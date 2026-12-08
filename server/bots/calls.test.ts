import assert from 'node:assert/strict';
import test from 'node:test';
import {releaseCallSlot,callPreferences} from '../nakama/src/callStore';
import {phoneCallSignal,type PhoneCallState} from '../nakama/src/callMatch';
test('a departing old call cannot erase a newer reservation',()=>{
 const deletes:unknown[]=[];
 const nk={storageRead:()=>[{value:{callId:'new-call'},version:'new-version'}],storageDelete:(requests:unknown)=>deletes.push(requests)} as unknown as nkruntime.Nakama;
 releaseCallSlot(nk,'user','old-call');assert.equal(deletes.length,0);
 releaseCallSlot(nk,'user','new-call');assert.deepEqual(deletes,[[{collection:'call_current',key:'active',userId:'user',version:'new-version'}]]);
});
test('a slot replacement during cleanup wins over an outdated delete',()=>{
 const nk={storageRead:()=>[{value:{callId:'old-call'},version:'before-race'}],storageDelete:()=>{throw Error('version changed');}} as unknown as nkruntime.Nakama;
 assert.doesNotThrow(()=>releaseCallSlot(nk,'user','old-call'));
});
test('invalid saved call preferences fall back to bounded private defaults',()=>{
 const nk={storageRead:()=>[{value:{incoming:'everyone',proximity:'broken',volume:Infinity}}]} as unknown as nkruntime.Nakama;
 assert.deepEqual(callPreferences(nk,'user'),{incoming:'friends',proximity:'quiet',volume:.8});
});
test('a rejected signal returns an error without terminating a valid call coordinator',()=>{
 const state={members:{},activated:true} as unknown as PhoneCallState;
 const result=phoneCallSignal({} as nkruntime.Context,{} as nkruntime.Logger,{} as nkruntime.Nakama,{} as nkruntime.MatchDispatcher,0,state,JSON.stringify({action:'accept',actor:'outsider'}));
 assert.equal(result.state,state);assert.match(JSON.parse(result.data).callError,/not a participant/);
});
