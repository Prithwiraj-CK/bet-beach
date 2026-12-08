import test from 'node:test';import assert from 'node:assert/strict';
import {parseBrowserAccountBackup,restoreBrowserAccount} from '../src/net/browserAccount';
const backup=JSON.stringify({format:'afterlife-account-v1',username:'sunny_ana',device:'fixture-existing-device-123'});
test('a moved game origin restores the same existing account without creating or claiming a username',async()=>{
 const saved=new Map<string,string>(),calls:unknown[]=[];
 const session={username:'sunny_ana',token:'fixture-session',refresh_token:'fixture-refresh'};
 assert.equal(await restoreBrowserAccount(backup,async(...args)=>{calls.push(args);return session;},{setItem:(k,v)=>saved.set(k,v)},'fixture.session'),session);
 assert.deepEqual(calls,[['fixture-existing-device-123',false]]);
 assert.equal(saved.get('fixture.session.device.sunny_ana'),'fixture-existing-device-123');assert.ok(saved.has('fixture.session'));
});
test('malformed, mismatched and rejected backups never overwrite the current browser sign-in',async()=>{
 const saved=new Map<string,string>(),store={setItem:(k:string,v:string)=>saved.set(k,v)};
 for(const text of ['sunny_ana',JSON.stringify({username:'sunny_ana'}),'x'.repeat(2049)])assert.throws(()=>parseBrowserAccountBackup(text));
 await assert.rejects(restoreBrowserAccount(backup,async()=>({username:'someone_else',token:'x',refresh_token:'y'}),store,'session'));
 await assert.rejects(restoreBrowserAccount(backup,async()=>{throw Error('Unknown device');},store,'session'));
 assert.equal(saved.size,0);
});
