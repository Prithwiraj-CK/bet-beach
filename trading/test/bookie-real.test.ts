import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { PROGRAM_ID } from '../../markets/src/config.js';
import { PmAmmClient, BN } from '../../markets/src/sdk.js';
import { Store } from '../../markets/src/store.js';
import { loadConfig } from '../src/config.js';
import { USDC_MINT } from '../src/jupiter.js';
import { PmActions, type BookieRules } from '../src/pmamm.js';
import { PrivyMarketsChain, assertPmInstructions } from '../src/pmamm-wallet.js';
import { setup } from './fakes.js';

const discriminator = (name: string) => createHash('sha256').update('global:' + name).digest().subarray(0, 8);
const tx = (owner: PublicKey, name: string) => new Transaction().add(new TransactionInstruction({ programId: new PublicKey(PROGRAM_ID), keys: [{ pubkey: owner, isSigner: true, isWritable: true }], data: discriminator(name) }));

// ---- who may put real money into a pool ----

function actions(over: Partial<{ enabled: boolean; allow: string[]; maxDeposit: number }> = {}) {
  const o = { enabled: true, allow: ['alice'], maxDeposit: 5, ...over };
  const calls: string[] = [];
  const store = new Store(null);
  const rules: BookieRules = { enabled: () => o.enabled, allowed: (u) => o.allow.includes('*') || o.allow.includes(u), maxDepositUsd: () => o.maxDeposit };
  const service: any = {
    preview: async () => ({ title: 'x', spendUsdc: 0 }),
    bookiePreview: async (_k: string, action: string, b: any) => ({ title: action, spendUsdc: action === 'lpDeposit' ? Number(b.usdc) : 0 }),
    bookieDeposit: async (k: string, b: any) => { calls.push('deposit ' + k + ' ' + b.usdc); return { signature: 'sig' }; },
    bookieWithdraw: async (k: string, b: any) => { calls.push('withdraw ' + k + ' ' + b.percent); return { signature: 'sig' }; },
  };
  const a = new PmActions(service, store, async () => {}, undefined, rules);
  const run = async (user: string, action: 'lpDeposit' | 'lpWithdraw', input: Record<string, unknown>) => {
    const q = await a.quote('game:' + user, { action, input: { id: 'm1', ...input } });
    return a.confirm('game:' + user, { quoteId: q.quoteId, privyToken: 'x' });
  };
  return { a, run, calls, o };
}

test('a real deposit needs the switch on, an allowed player and an amount within the cap', async () => {
  const f = actions({ enabled: false });
  await assert.rejects(f.run('alice', 'lpDeposit', { usdc: 5 }), /switched off/);
  f.o.enabled = true;
  await assert.rejects(f.run('bob', 'lpDeposit', { usdc: 5 }), /invited players only/);
  await assert.rejects(f.run('alice', 'lpDeposit', { usdc: 5.01 }), /limited to 5 USDC/);
  await assert.rejects(f.run('alice', 'lpDeposit', { usdc: 0 }), /amount/);
  await assert.rejects(f.run('alice', 'lpDeposit', { usdc: NaN }), /amount/);
  assert.deepEqual(f.calls, [], 'no refused deposit reached the service');
  await f.run('alice', 'lpDeposit', { usdc: 5 });
  assert.deepEqual(f.calls, ['deposit game:alice 5']);
  f.o.allow = ['*'];
  await f.run('bob', 'lpDeposit', { usdc: 1 });
  assert.equal(f.calls.length, 2, '"*" means every signed-in player');
});

test('the switch is checked again at confirm, so a switch-off between quote and confirm stops the deposit', async () => {
  const f = actions();
  const q = await f.a.quote('game:alice', { action: 'lpDeposit', input: { id: 'm1', usdc: 2 } });
  f.o.enabled = false;
  await assert.rejects(f.a.confirm('game:alice', { quoteId: q.quoteId, privyToken: 'x' }), /switched off/);
  assert.deepEqual(f.calls, []);
});

test('taking money out is never blocked by the switch, the allowlist or the cap', async () => {
  const f = actions({ enabled: false, allow: [] });
  await f.run('bob', 'lpWithdraw', { percent: 100 });
  assert.deepEqual(f.calls, ['withdraw game:bob 100']);
});

// ---- what the wallet will sign ----

async function fixture() { const t = setup(); await t.player('alice'); const p = new PrivyMarketsChain(() => t.config, t.store, t.wallets, { execution: t.chain }); return { t, p, ref: p.wallet('game:alice') }; }

test('the wallet signs a deposit only while the Booth switch is on, but always signs the way out', async () => {
  const { t, p, ref } = await fixture();
  await p.authorize('game:alice', 'privy:alice');
  t.setConfig({ bookieRealEnabled: false });
  await assert.rejects(p.sendChecked(ref, tx(ref.publicKey, 'deposit_liquidity'), 5_000_000n, 'deposit_liquidity'), /Bookie Booth is switched off/);
  assert.equal(t.wallets.signed.length, 0);
  await p.sendChecked(ref, tx(ref.publicKey, 'withdraw_liquidity'), 0n, 'withdraw_liquidity');
  await p.sendChecked(ref, tx(ref.publicKey, 'redeem_pair'), 0n, 'redeem_pair');
  assert.equal(t.wallets.signed.length, 2);
  t.setConfig({ bookieRealEnabled: true });
  await p.sendChecked(ref, tx(ref.publicKey, 'deposit_liquidity'), 5_000_000n, 'deposit_liquidity');
  assert.equal(t.wallets.signed.length, 3);
});

test('a deposit cannot take more USDC than the player confirmed, and a withdrawal cannot take any', async () => {
  const { t, p, ref } = await fixture();
  await p.authorize('game:alice', 'privy:alice');
  t.setConfig({ bookieRealEnabled: true });
  t.chain.fake.simulate = () => ({ solDelta: -5000n, usdcDelta: -6_000_000n });
  await assert.rejects(p.sendChecked(ref, tx(ref.publicKey, 'deposit_liquidity'), 5_000_000n, 'deposit_liquidity'), /USDC/);
  await assert.rejects(p.sendChecked(ref, tx(ref.publicKey, 'withdraw_liquidity'), 0n, 'withdraw_liquidity'), /USDC/);
  assert.equal(t.wallets.signed.length, 0);
});

test('the real SDK builders for the three Booth steps pass the intended-action check', async () => {
  const { t, ref } = await fixture();
  const sdk = PmAmmClient.readOnly(t.chain.connection, new PublicKey(PROGRAM_ID), new PublicKey(USDC_MINT));
  const market = new PublicKey('11111111111111111111111111111112');
  const steps: [string, TransactionInstruction][] = [
    ['deposit_liquidity', await sdk.ix.depositLiquidity({ signer: ref.publicKey, market, amount: 5_000_000 })],
    ['withdraw_liquidity', await sdk.ix.withdrawLiquidity({ signer: ref.publicKey, market, sharesToBurn: new BN(1) })],
    ['redeem_pair', await sdk.ix.redeemPair({ signer: ref.publicKey, market, amount: 1_000_000 })],
  ];
  for (const [name, ix] of steps) assert.doesNotThrow(() => assertPmInstructions(new Transaction().add(ix), name, ref.publicKey), name);
});

// ---- the settings ----

test('Booth settings default to off, are cleaned up, and the environment can only switch them off', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'bookie-')), 'trading.json');
  const env = { TRADING_CONFIG_FILE: file } as NodeJS.ProcessEnv;
  const none = loadConfig(env);
  assert.deepEqual([none.bookieRealEnabled, none.bookieRealAllow, none.bookieRealMaxDepositUsd], [false, [], 5]);
  writeFileSync(file, JSON.stringify({ bookieRealEnabled: 'true', bookieRealAllow: ['a', 5, ' b '], bookieRealMaxDepositUsd: -1 }));
  const odd = loadConfig(env);
  assert.deepEqual([odd.bookieRealEnabled, odd.bookieRealAllow, odd.bookieRealMaxDepositUsd], [false, ['a', 'b'], 5], 'the word "true" in quotes does not count');
  writeFileSync(file, JSON.stringify({ bookieRealEnabled: true, bookieRealAllow: ['*'], bookieRealMaxDepositUsd: 3 }));
  assert.equal(loadConfig(env).bookieRealEnabled, true);
  assert.equal(loadConfig({ ...env, BOOKIE_REAL_ENABLED: 'true' }).bookieRealEnabled, true, 'true in the environment changes nothing');
  assert.equal(loadConfig({ ...env, BOOKIE_REAL_ENABLED: 'false' }).bookieRealEnabled, false);
});
