import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gameSecurityHeaders} from '../securityHeaders';
const parse=(csp:string)=>new Map(csp.split('; ').map(d=>{const [k,...v]=d.split(' ');return [k,v] as const;}));
test('production CSP prevents framing, objects and eval while retaining required game and wallet transports',()=>{
 const h=gameSecurityHeaders('game.example.com'),d=parse(h['Content-Security-Policy']);
 assert.equal(h['X-Frame-Options'],'DENY');assert.deepEqual(d.get('frame-ancestors'),["'none'"]);assert.deepEqual(d.get('object-src'),["'none'"]);
 assert.ok(!d.get('script-src')!.includes("'unsafe-inline'"));assert.ok(!d.get('script-src')!.includes("'unsafe-eval'"));
 assert.ok(d.get('script-src')!.includes("'wasm-unsafe-eval'"));assert.ok(d.get('connect-src')!.includes('wss://game.example.com'));
 assert.ok(d.get('connect-src')!.includes('https://auth.privy.io'));assert.ok(d.get('connect-src')!.includes('wss://*.livekit.cloud'));
 assert.ok(d.get('worker-src')!.includes('blob:'));assert.ok(d.get('frame-src')!.includes('https:'));assert.ok(d.get('media-src')!.includes('https:'));
 assert.ok(d.get('script-src')!.includes('https://player.twitch.tv'));assert.ok(!d.get('script-src')!.includes('https:'));
});
test('untrusted host syntax cannot add CSP directives or remove frame protection',()=>{
 for(const host of [undefined,'game.example.com; script-src *','evil.example\r\nX-Test: yes','game.example.com/path']){
  const h=gameSecurityHeaders(host);assert.ok(!h['Content-Security-Policy'].includes('evil.example'));assert.deepEqual(parse(h['Content-Security-Policy']).get('script-src'),parse(gameSecurityHeaders(undefined)['Content-Security-Policy']).get('script-src'));
  assert.ok(!h['Content-Security-Policy'].includes('wss://game.example.com;'));assert.equal(h['X-Frame-Options'],'DENY');
 }
});

test('the self-hosted voice server of a real domain is allowed, and nothing for plain hosts',()=>{
 const csp=(h:string|undefined)=>gameSecurityHeaders(h)['Content-Security-Policy'];
 assert.ok(csp('play.example.com')!.includes('wss://rtc.example.com')&&csp('play.example.com')!.includes('https://rtc.example.com'));
 for(const h of ['127.0.0.1:5173','localhost:5173','example.com',undefined])assert.ok(!csp(h)!.includes('rtc.'),String(h));
});
