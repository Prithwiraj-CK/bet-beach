import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { SIGN_IN_TTL_SEC, signInMessage } from '../../shared/src/signIn.js';
import { createTradingServer } from '../src/http.js';
import { Jupiter } from '../src/jupiter.js';
import { TradingService } from '../src/service.js';
import { signInOffer } from '../src/signIn.js';
import { TradingStore } from '../src/store.js';
import type { TradingConfig } from '../src/config.js';
import { FakeChain, FakeJupiterApi, FakeWallets, testConfig } from './fakes.js';

const SHARED = 'a-test-only-shared-secret-of-forty-chars';

function setup(over: Partial<TradingConfig> = {}) {
  const config = testConfig({ signInSecret: SHARED, ...over });
  const wallets = new FakeWallets();
  const store = new TradingStore(null);
  const clock = { now: 1_800_000_000_000 };
  const service = new TradingService({ config: () => config, store, wallets, chain: new FakeChain(), jupiter: new Jupiter(() => 'demo', new FakeJupiterApi().fetch), now: () => clock.now });
  return { config, wallets, store, service, clock };
}

test('email is asked for only when the shared secret and Privy are both set up', () => {
  assert.deepEqual(signInOffer(testConfig({ signInSecret: SHARED })), { required: true, privyAppId: 'app-id', guests: false });
  for (const over of [{ signInSecret: '' }, { signInSecret: 'too-short' }, { privyAppId: '' }, { privyAppSecret: '' }]) {
    assert.deepEqual(signInOffer(testConfig({ signInSecret: SHARED, ...over })), { required: false, privyAppId: null, guests: false });
  }
});

test('a Privy login with an email gets a short-lived ticket for that Privy user', async () => {
  const t = setup();
  const ticket = await t.service.signIn('privy:alice');
  assert.equal(ticket.id, 'alice');
  assert.equal(Number(ticket.exp), t.clock.now / 1000 + SIGN_IN_TTL_SEC);
  assert.equal(ticket.proof, createHmac('sha256', SHARED).update(signInMessage('alice', Number(ticket.exp))).digest('hex'));
  assert.ok(!JSON.stringify(ticket).includes(SHARED));
});

test('no ticket without a valid Privy login, without an email, or when not set up', async () => {
  const t = setup();
  await assert.rejects(t.service.signIn('forged'), /expired/);
  await assert.rejects(t.service.signIn(undefined), /expired/);
  t.wallets.withoutEmail.add('walletonly');
  await assert.rejects(t.service.signIn('privy:walletonly'), (e: any) => e.status === 403 && /email/.test(e.message));
  await assert.rejects(setup({ signInSecret: '' }).service.signIn('privy:alice'), (e: any) => e.status === 503);
});

test('one player cannot ask for tickets endlessly, and others are not held up', async () => {
  const t = setup();
  for (let i = 0; i < 10; i++) await t.service.signIn('privy:alice');
  await assert.rejects(t.service.signIn('privy:alice'), (e: any) => e.status === 429);
  await t.service.signIn('privy:bob');
});

test('over HTTP, sign-in is the only route open without a game session', async () => {
  const t = setup();
  const server = createTradingServer(t.service, async () => null);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/trading/`;
  const post = (path: string, body: string, type = 'application/json') => fetch(base + path, { method: 'POST', headers: { 'content-type': type }, body });
  try {
    assert.deepEqual(await (await fetch(base + 'sign-in')).json(), { required: true, privyAppId: 'app-id', guests: false });
    const ok = await post('sign-in', JSON.stringify({ privyToken: 'privy:alice' }));
    assert.equal(ok.status, 200);
    assert.equal(((await ok.json()) as any).id, 'alice');
    assert.notEqual((await post('sign-in', JSON.stringify({ privyToken: 'forged' }))).status, 200);
    assert.notEqual((await post('sign-in', 'privyToken=privy:alice', 'text/plain')).status, 200);
    assert.equal((await post('sign-in', '{')).status, 400);
    assert.equal((await post('sign-in', JSON.stringify({ privyToken: 'x'.repeat(20_000) }))).status, 413);
    for (const path of ['status', 'wallet', 'demo/account']) assert.equal((await fetch(base + path)).status, 401);
    assert.equal((await post('link', JSON.stringify({ privyToken: 'privy:alice' }))).status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('judge mode offers guests only where accounts need email, and only when switched on', () => {
  assert.equal(signInOffer(testConfig({ signInSecret: SHARED, judgeGuests: true })).guests, true);
  assert.equal(signInOffer(testConfig({ signInSecret: SHARED, judgeGuests: false })).guests, false);
  assert.equal(signInOffer(testConfig({ signInSecret: '', judgeGuests: true })).guests, false);
});

test('a guest cannot attach a wallet or reach the real-money markets, not even to read', async () => {
  const t = setup();
  const seen: string[] = [];
  const markets = {
    'GET /markets/race/now': () => { seen.push('race'); return {}; },
    'GET /markets/list': () => { seen.push('list'); return []; },
    'POST /markets/confirm': () => { seen.push('confirm'); return {}; },
  };
  const server = createTradingServer(t.service, async (token) => ({ userId: token, username: token === 'g' ? 'guest_abc123' : 'alice' }), markets);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (who: string, method: 'GET' | 'POST', path: string) => (await fetch(base + path, { method, headers: { authorization: 'Bearer ' + who, 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined })).status;
  try {
    assert.equal(await call('g', 'GET', '/markets/race/now?watch=1'), 403);
    assert.equal(await call('g', 'GET', '/markets/list'), 403);
    assert.equal(await call('g', 'POST', '/markets/confirm'), 403);
    assert.equal(await call('g', 'POST', '/trading/link'), 403);
    assert.deepEqual(seen, []);
    assert.equal(await call('g', 'GET', '/trading/demo/account'), 200);
    assert.equal(await call('a', 'GET', '/markets/list'), 200);
    assert.deepEqual(seen, ['list']);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
