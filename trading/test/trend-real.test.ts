import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair } from '@solana/web3.js';
import { PERP_MARKETS } from '../src/jupiter.js';
import { setup, usdcAta } from './fakes.js';

const DAY = 86_400_000;
const rising = () => Array.from({ length: 60 }, (_, i) => 100 + i);
const falling = () => Array.from({ length: 60 }, (_, i) => 200 - i);
const pos = (side: 'long' | 'short', pnl = 0, collateral = 25) => ({ positionPubkey: Keypair.generate().publicKey.toBase58(), marketMint: PERP_MARKETS.SOL.mint, side, size: String(collateral * 1.1), collateral: String(collateral), collateralUsd: String(Math.round(collateral * 1e6)), leverage: '1.10', pnlAfterFeesUsd: String(pnl), pnlChangePctAfterFees: String((pnl / collateral) * 100) });
const consent = { consent: true, consentVersion: 1, collateralUsd: 25, privyToken: 'privy:ann' };
const actions = (t: ReturnType<typeof setup>) => t.api.executed.map((e) => e.body.action);

async function on(over: Record<string, unknown> = {}) {
  const t = setup({ trendRealEnabled: true, ...over } as never);
  await t.player('ann');
  t.history.SOL = rising();
  return t;
}

test('off by default: the routes answer 404 and the poll does nothing', async () => {
  const t = setup();
  await t.player('ann');
  await assert.rejects(t.service.trendReal.status('ann'), (e: any) => e.status === 404);
  await assert.rejects(t.service.trendReal.enable('ann', consent), (e: any) => e.status === 404);
  await assert.rejects(t.service.trendReal.disable('ann'), (e: any) => e.status === 404);
  await t.service.trendReal.tick();
  assert.equal(t.api.executed.length, 0);
});

test('opting in needs consent, the right amount, a fresh Privy login and the notices', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await assert.rejects(bot.enable('ann', { ...consent, consent: false }), /tick the box/);
  await assert.rejects(bot.enable('ann', { ...consent, consentVersion: 0 }), /tick the box/);
  await assert.rejects(bot.enable('ann', { ...consent, collateralUsd: 26 }), /between 10 and 25/);
  await assert.rejects(bot.enable('ann', { ...consent, collateralUsd: 9 }), /between 10 and 25/);
  await assert.rejects(bot.enable('ann', { ...consent, privyToken: 'privy:someone-else' }), /does not own|expired/);
  await t.service.link('bob', 'privy:bob');
  await assert.rejects(bot.enable('bob', { ...consent, privyToken: 'privy:bob' }), /age and read the risk/);
  assert.equal((await bot.status('ann')).enabled, false);
  assert.equal((await bot.status('ann')).note, null, 'a refused switch-on leaves no note');
  assert.equal((await bot.enable('ann', consent)).enabled, true);
  assert.equal(t.api.executed.length, 0, 'enabling places nothing');
});

test('it opens by the trend once a day, waits for the keeper, never sends twice, and uses the saved cap', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  await bot.tick();
  assert.deepEqual(actions(t), ['increase-position']);
  assert.equal((await bot.status('ann')).state, 'opening');
  const audit = t.store.auditRows('ann').find((r) => r.action === 'sign-perpsOpen' && r.status === 'confirmed')!;
  assert.equal((audit.details as any).spendMicro, '25000000', 'never more than the amount the player chose');
  t.advance(30_000);
  await bot.tick();
  assert.equal(t.api.executed.length, 1, 'nothing is sent again while the keeper has not filled it');
  t.api.perpPositions = [pos('long')];
  await bot.tick();
  assert.equal((await bot.status('ann')).state, 'open');
  assert.equal((await bot.status('ann')).side, 'long');
  await bot.tick();
  assert.equal(t.api.executed.length, 1, 'once a day');
});

test('the trend turning closes the long and opens a short the next day', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  await bot.tick();
  t.api.perpPositions = [pos('long')];
  await bot.tick();
  t.history.SOL = falling();
  t.advance(DAY);
  await bot.tick();
  assert.deepEqual(actions(t), ['increase-position', 'decrease-position']);
  t.api.perpPositions = [];
  await bot.tick();
  assert.deepEqual(actions(t), ['increase-position', 'decrease-position', 'increase-position']);
  t.api.perpPositions = [pos('short')];
  await bot.tick();
  const s = await bot.status('ann');
  assert.equal(s.state, 'open');
  assert.equal(s.side, 'short');
});

test('a loss of a quarter of the collateral closes it, and it does not reopen the same day', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  await bot.tick();
  t.api.perpPositions = [pos('long', -6)];
  await bot.tick();
  assert.equal(actions(t).length, 1, 'a loss of 24% is not yet a stop');
  t.api.perpPositions = [pos('long', -6.3)];
  await bot.tick();
  assert.deepEqual(actions(t), ['increase-position', 'decrease-position']);
  t.api.perpPositions = [];
  await bot.tick();
  await bot.tick();
  assert.equal(actions(t).length, 2);
  assert.equal((await bot.status('ann')).state, 'idle');
});

test('the OFF button closes the position at once and stops the bot', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  await bot.tick();
  t.api.perpPositions = [pos('long')];
  await bot.tick();
  const s = await bot.disable('ann');
  assert.equal(s.enabled, false);
  assert.deepEqual(actions(t), ['increase-position', 'decrease-position']);
  t.api.perpPositions = [];
  t.advance(DAY);
  await bot.tick();
  assert.equal(actions(t).length, 2, 'off stays off');
});

test('if the keeper never fills the request the player is frozen: no retry, an alert, no restart', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  await bot.tick();
  t.advance(121_000);
  await bot.tick();
  const s = await bot.status('ann');
  assert.equal(s.state, 'frozen');
  assert.equal(s.enabled, false);
  assert.ok(t.store.auditRows('ann').some((r) => r.status === 'ALERT'));
  t.advance(DAY);
  await bot.tick();
  assert.equal(t.api.executed.length, 1, 'no retry');
  await assert.rejects(bot.enable('ann', consent), /stopped for safety/);
  bot.clearFrozen('ann');
  await bot.enable('ann', consent);
});

test('an order that fails after it was prepared freezes the player and is not retried', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  t.api.failExecute = true;
  await bot.tick();
  assert.equal((await bot.status('ann')).state, 'frozen');
  t.api.failExecute = false;
  t.advance(DAY);
  await bot.tick();
  assert.equal(t.api.executed.length, 1, 'only the one failed attempt');
});

test('a refused quote sends nothing, retries a few times, waits ten minutes, and then goes on', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  const wallet = t.store.account('ann')!.address;
  t.chain.fake.usdc.clear();
  for (let i = 0; i < 6; i++) await bot.tick();
  assert.equal(t.api.executed.length, 0);
  const s = await bot.status('ann');
  assert.equal(s.state, 'idle');
  assert.match(s.note ?? '', /could not open/);
  t.chain.fake.usdc.set(usdcAta(wallet), 200_000_000n);
  await bot.tick();
  assert.equal(t.api.executed.length, 0, 'still waiting');
  t.advance(11 * 60_000);
  await bot.tick();
  assert.deepEqual(actions(t), ['increase-position']);
});

test('it is not switched on without enough USDC or SOL', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  const wallet = t.store.account('ann')!.address;
  t.chain.fake.usdc.clear();
  await assert.rejects(bot.enable('ann', consent), /need at least 25\.10 USDC/);
  t.chain.fake.usdc.set(usdcAta(wallet), 200_000_000n);
  t.chain.fake.lamports.set(wallet, 1_000_000n);
  await assert.rejects(bot.enable('ann', consent), /0\.01 SOL/);
  t.chain.fake.lamports.set(wallet, 1_000_000_000n);
  assert.equal((await bot.status('ann')).enabled, false);
  assert.equal((await bot.status('ann')).note, null, 'a refused switch-on leaves no note');
  assert.equal((await bot.enable('ann', consent)).enabled, true);
  await bot.tick();
  assert.deepEqual(actions(t), ['increase-position']);
});

test('the player’s own SOL long is left alone', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  t.api.perpPositions = [pos('long', 0, 60)];
  await bot.enable('ann', consent);
  await bot.tick();
  assert.equal(t.api.executed.length, 0);
  assert.match((await bot.status('ann')).note ?? '', /already have a SOL long/);
});

test('the global kill switch closes every bot position and stops the bots', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  await bot.tick();
  t.api.perpPositions = [pos('long')];
  await bot.tick();
  process.env.TREND_REAL_KILL = 'true';
  try {
    assert.equal((await bot.status('ann')).paused, true);
    await bot.tick();
    assert.deepEqual(actions(t), ['increase-position', 'decrease-position']);
    assert.equal((await bot.status('ann')).enabled, false);
    await assert.rejects(bot.enable('ann', consent), /paused/);
  } finally {
    delete process.env.TREND_REAL_KILL;
  }
});

test('switching the flag off closes positions too, so nothing is left running unwatched', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  await bot.tick();
  t.api.perpPositions = [pos('long')];
  await bot.tick();
  t.setConfig({ trendRealEnabled: false });
  await bot.tick();
  assert.deepEqual(actions(t), ['increase-position', 'decrease-position']);
});

test('the switch and the cap: off unless exactly true, cap clamped to 1..100, environment can switch it off', async () => {
  const { loadConfig } = await import('../src/config.js');
  const env = (extra: Record<string, string>) => ({ TRADING_CONFIG_FILE: '/nonexistent/none.json', ...extra }) as NodeJS.ProcessEnv;
  assert.equal(loadConfig(env({})).trendRealEnabled, false);
  assert.equal(loadConfig(env({ TREND_REAL_ENABLED: 'yes' })).trendRealEnabled, false);
  assert.equal(loadConfig(env({ TREND_REAL_ENABLED: 'true' })).trendRealEnabled, true);
  assert.equal(loadConfig(env({ TREND_REAL_ENABLED: 'true' })).trendRealCapUsd, 25);
  assert.equal(loadConfig(env({ TREND_REAL_CAP_USD: '10' })).trendRealCapUsd, 10);
  assert.equal(loadConfig(env({ TREND_REAL_CAP_USD: '5000' })).trendRealCapUsd, 100);
  assert.equal(loadConfig(env({ TREND_REAL_CAP_USD: '-3' })).trendRealCapUsd, 25);
});

test('an old failure note disappears once the bot is switched off', async () => {
  const t = await on();
  const bot = t.service.trendReal;
  await bot.enable('ann', consent);
  t.chain.fake.usdc.clear();
  await bot.tick();
  assert.match((await bot.status('ann')).note ?? '', /could not open/);
  await bot.disable('ann');
  assert.equal((await bot.status('ann')).note, null);
});
