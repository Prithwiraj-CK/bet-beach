import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { createTradingServer } from '../src/http.js';
import { rid, setup } from './fakes.js';

/** A server with nothing set up for real money: no Privy, no treasury, trading switched off. */
const bare = () => setup({ tradingEnabled: false, privyAppId: '', privyAppSecret: '', privySignerId: '', privySignerPrivateKey: '', privyPolicyId: '', treasuryAddress: '' });
const buy = (usdc = '20') => ({ kind: 'predictBuy' as const, requestId: rid(), marketId: 'POLY-1', side: 'yes' as const, usdc });
const long = (usdc = '100', leverage = 5) => ({ kind: 'perpsOpen' as const, requestId: rid(), asset: 'SOL' as const, side: 'long' as const, usdc, leverage });
const cash = async (t: ReturnType<typeof setup>, u = 'ann') => Number((await t.service.demo.account(u)).cashMicro) / 1e6;
async function fill(t: ReturnType<typeof setup>, req: any, u = 'ann') {
  const q = await t.service.demo.quote(u, req);
  return t.service.demo.confirm(u, { quoteId: q.quoteId });
}
const untouched = (t: ReturnType<typeof setup>) => {
  assert.equal(t.wallets.signed.length, 0, 'nothing signed');
  assert.equal(t.wallets.keys.size, 0, 'no wallet created');
  assert.equal(t.chain.sentRaw.length + t.chain.sent.length, 0, 'nothing sent on chain');
  assert.equal(t.api.executed.length, 0, 'no Jupiter order executed');
};

test('a demo account starts with $1,000 and bets at live prices with no wallet', async () => {
  const t = bare();
  assert.equal(await cash(t), 1000);
  const q = await t.service.demo.quote('ann', buy());
  assert.equal(q.summary.demo, true);
  assert.equal(q.summary.fee.totalMicro, '20000', 'the same 0.1% as real money');
  const r = await t.service.demo.confirm('ann', { quoteId: q.quoteId });
  assert.equal(r.status, 'confirmed');
  assert.equal((await t.service.demo.confirm('ann', { quoteId: q.quoteId })).status, 'confirmed', 'a retry is not a second bet');
  assert.equal(await cash(t), 1000 - 20.02);
  const [p] = await t.service.demo.predictPositions('ann');
  assert.ok(Math.abs(p.contracts - 20 / 0.72) < 1e-5);
  assert.ok(Math.abs(p.valueUsd - p.contracts * 0.71) < 1e-9, 'valued at what a sale would fetch');
  assert.equal((await fill(t, { kind: 'predictSell', requestId: rid(), position: p.position })).status, 'confirmed');
  assert.ok(Math.abs((await cash(t)) - (1000 - 20.02 + (20 / 0.72) * 0.71)) < 1e-4);
  await assert.rejects(fill(t, { kind: 'predictSell', requestId: rid(), position: p.position }), /not one of your open demo positions/);
  untouched(t);
});

test('a decided market pays the demo winner by itself; a cancelled one returns the stake', async () => {
  for (const [result, back] of [['yes', 20 / 0.72], ['no', 0], ['void', 20.02]] as const) {
    const t = bare();
    await fill(t, buy());
    Object.assign(t.api.market, { status: 'closed', result });
    t.advance(120_000);
    await t.service.demo.tick();
    await t.service.demo.tick();
    assert.ok(Math.abs((await cash(t)) - (1000 - 20.02 + back)) < 1e-4, result);
    const [p] = await t.service.demo.predictPositions('ann');
    assert.equal(p.claimed, true);
    untouched(t);
  }
});

test('demo perps follow the live price, close into cash and can be liquidated', async () => {
  const t = bare();
  await fill(t, long());
  assert.equal(await cash(t), 1000 - 100 - 0.25, 'collateral and the 0.05% desk fee on $500');
  let [p] = await t.service.demo.perpsPositions('ann');
  assert.equal(p.sizeUsd, 500);
  assert.ok(p.liquidationPrice > 58 && p.liquidationPrice < 60, String(p.liquidationPrice));
  t.api.perpPrice = '79.75';
  t.advance(4000);
  [p] = await t.service.demo.perpsPositions('ann');
  assert.ok(Math.abs(p.pnlUsd - (50 - 0.3)) < 0.01, 'ten percent on $500, less the closing fee');
  await fill(t, { kind: 'perpsClose', requestId: rid(), position: p.positionPubkey });
  assert.ok(Math.abs((await cash(t)) - (1000 - 100.25 + (100 - 0.3) + 49.7 - 0.25)) < 0.01);

  const before = await cash(t);
  await fill(t, long('100', 10));
  t.api.perpPrice = '70';
  t.advance(4000);
  await t.service.demo.tick();
  assert.deepEqual(await t.service.demo.perpsPositions('ann'), []);
  assert.ok(Math.abs((await cash(t)) - (before - 100.5)) < 0.01, 'the collateral and the fee are gone');
  untouched(t);
});

test('demo accounts cannot overspend, touch each other, or reach real-money actions', async () => {
  const t = bare();
  await assert.rejects(t.service.demo.quote('ann', buy('251')), /most for one trade/);
  await assert.rejects(t.service.demo.quote('ann', { kind: 'withdraw', requestId: rid(), asset: 'SOL', amount: '1' }), /only for real-money/);
  const q = await t.service.demo.quote('ann', buy());
  await assert.rejects(t.service.demo.confirm('bob', { quoteId: q.quoteId }), /Quote not found/);
  // A demo quote is unknown to the real desk.
  await assert.rejects(t.service.confirm('ann', { quoteId: q.quoteId, privyToken: 'privy:ann' }), /Quote not found/);
  for (let i = 0; i < 4; i++) await fill(t, long('240', 2));
  await assert.rejects(t.service.demo.quote('ann', long('240', 2)), /demo account has/);
  t.service.demo.reset('ann');
  assert.equal(await cash(t), 1000);
  assert.deepEqual(await t.service.demo.perpsPositions('ann'), []);
  assert.equal(await cash(t, 'bob'), 1000);
  untouched(t);
});

test('a demo quote expires, and is refused when the price has run away', async () => {
  const t = bare();
  const old = await t.service.demo.quote('ann', buy());
  t.advance(31_000);
  assert.equal((await t.service.demo.confirm('ann', { quoteId: old.quoteId })).status, 'expired');
  const q = await t.service.demo.quote('ann', long());
  t.api.perpPrice = '80';
  t.advance(4000);
  await assert.rejects(t.service.demo.confirm('ann', { quoteId: q.quoteId }), /price moved/);
  assert.equal(await cash(t), 1000);
});

test('a fast crypto round fills at the live price within ten cents and says so; other markets stay tight', async () => {
  const t = bare();
  const priced = (provider: string, yes: number) => Object.assign(t.api.market, { provider, pricing: { buyYesPriceUsd: yes, buyNoPriceUsd: 290000, sellYesPriceUsd: yes - 10000, sellNoPriceUsd: 280000 } });
  const move = async (provider: string, to: number, from = 720000) => {
    priced(provider, from);
    const q = await t.service.demo.quote('ann', buy());
    priced(provider, to);
    return t.service.demo.confirm('ann', { quoteId: q.quoteId });
  };
  const done = await move('bisonfi', 800000);
  assert.equal(done.status, 'confirmed');
  assert.match(done.error!, /filled at 80¢ a contract, not 72¢/);
  const [p] = await t.service.demo.predictPositions('ann');
  assert.ok(Math.abs(p.contracts - 20 / 0.8) < 1e-5, 'filled at the live price, not the quoted one');
  await assert.rejects(move('bisonfi', 830000), /price moved/);
  await assert.rejects(move('polymarket', 750000), /price moved/);
  assert.equal((await move('polymarket', 730000)).status, 'confirmed', 'a one-cent tick still fills');
  assert.equal((await move('polymarket', 720000)).error, undefined, 'nothing to say when the price held');
  assert.equal((await move('bisonfi', 60000, 40000)).status, 'confirmed', 'a cheap contract gets half its price');
  await assert.rejects(move('bisonfi', 90000, 40000), /price moved/);
  untouched(t);
});

test('the demo desk works over HTTP while real trading is not even set up', async () => {
  const t = bare();
  const server = createTradingServer(t.service, async (token) => ({ userId: token }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const call = (path: string, body?: unknown) => new Promise<{ status: number; body: any }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/trading/' + path, method: body === undefined ? 'GET' : 'POST', headers: { authorization: 'Bearer player-one', 'content-type': 'application/json' } },
      (res) => { let text = ''; res.on('data', (c) => (text += c)); res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(text) })); });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
  try {
    assert.equal((await call('status')).body.demo.startMicro, '1000000000');
    assert.equal((await call('demo/account')).body.equityMicro, '1000000000');
    const q = await call('demo/quote', buy('10'));
    assert.equal(q.status, 200);
    assert.equal((await call('demo/confirm', { quoteId: q.body.quoteId })).body.status, 'confirmed');
    assert.equal((await call('demo/predict/positions')).body.length, 1);
    assert.equal((await call('quote', buy('10'))).status, 503, 'real trading stays off');
    untouched(t);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('demo bets and positions can be as small as 1 USDC (real money keeps Jupiter\u2019s minimums)', async () => {
  const t = bare();
  await fill(t, buy('1'));
  await fill(t, long('1', 3));
  await assert.rejects(t.service.demo.quote('ann', long('0.5')), /smallest collateral is 1 demo USDC/);
  await assert.rejects(t.service.demo.quote('ann', buy('0.5')), /smallest stake is 1 demo USDC/);
  untouched(t);
});
