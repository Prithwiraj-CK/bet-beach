import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Keypair, PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { DEVNET_USDC, PROGRAM_ID } from '../../markets/src/config.js';
import { Store } from '../../markets/src/store.js';
import { loadConfig } from '../src/config.js';
import { USDC_MINT } from '../src/jupiter.js';
import { PmActions, type RaceRules } from '../src/pmamm.js';
import { PrivyMarketsChain } from '../src/pmamm-wallet.js';
import { setup } from './fakes.js';

const discriminator = (name: string) => createHash('sha256').update('global:' + name).digest().subarray(0, 8);
const tx = (owner: PublicKey, name: string) => new Transaction().add(new TransactionInstruction({ programId: new PublicKey(PROGRAM_ID), keys: [{ pubkey: owner, isSigner: true, isWritable: true }], data: discriminator(name) }));

// ---- who may bet real money on the race, and how much ----

function actions(over: Partial<{ enabled: boolean; allow: string[]; maxBet: number; maxDaily: number }> = {}) {
  const o = { enabled: true, allow: ['alice'], maxBet: 5, maxDaily: 25, ...over };
  const ledger = new Map<string, number>(), calls: unknown[] = [];
  const store = new Store(null);
  const base = { phase: 'betting', proposed: null, disputeUntil: null, disputedBy: null, disputeReason: null, voteUntil: null, outcome: null, price: null, closedAt: null, vault: 'V', market: null, creator: 'house:race', createdAt: 0, commitEnd: 1, marketEnd: 2 } as const;
  store.saveMarket({ ...base, id: 'race1', kind: 'race', question: 'Pool race #aaaaaaaa: will A beat B?', race: null } as any);
  store.saveMarket({ ...base, id: 'hall1', kind: 'friends', question: 'Will it rain tomorrow?', race: null } as any);
  const rules: RaceRules = {
    enabled: () => o.enabled, allowed: (u) => o.allow.includes(u), maxBetUsd: () => o.maxBet, maxDailyUsd: () => o.maxDaily,
    spentToday: (u) => ledger.get(u) ?? 0, add: (u, usdc) => ledger.set(u, (ledger.get(u) ?? 0) + usdc),
  };
  const service: any = { preview: async () => ({ title: 'Stake', spendUsdc: 5 }), stake: async (_k: string, b: unknown) => { calls.push(b); return { signature: 'sig' }; }, trade: async () => ({}) };
  const a = new PmActions(service, store, async () => {}, rules);
  const bet = async (user: string, usdc: number, id = 'race1') => {
    const q = await a.quote('game:' + user, { action: 'stake', input: { id, side: 'yes', usdc } });
    return a.confirm('game:' + user, { quoteId: q.quoteId, privyToken: 'x' });
  };
  return { a, bet, calls, ledger, o };
}

test('a real race bet needs the switch on, an invited player, and a stake within the limit', async () => {
  const f = actions({ enabled: false });
  await assert.rejects(f.bet('alice', 5), /switched off/);
  f.o.enabled = true;
  await assert.rejects(f.bet('bob', 5), /invited players only/);
  await assert.rejects(f.bet('alice', 5.01), /limited to 5 USDC/);
  await assert.rejects(f.bet('alice', 0), /amount/);
  await assert.rejects(f.bet('alice', NaN), /amount/);
  assert.equal(f.calls.length, 0, 'nothing was staked by any refused bet');
  await f.bet('alice', 5);
  assert.equal(f.calls.length, 1);
});

test('the daily limit stops the sixth five-dollar bet, and refused bets do not use it up', async () => {
  const f = actions();
  await assert.rejects(f.bet('alice', 6), /limited/);
  for (let i = 0; i < 5; i++) await f.bet('alice', 5);
  assert.equal(f.ledger.get('alice'), 25);
  await assert.rejects(f.bet('alice', 1), /25 USDC a day/);
  assert.equal(f.calls.length, 5);
});

test('limits and the allowlist are checked again at confirm, so a switch-off between quote and confirm still stops the bet', async () => {
  const f = actions();
  const q = await f.a.quote('game:alice', { action: 'stake', input: { id: 'race1', side: 'yes', usdc: 5 } });
  f.o.enabled = false;
  await assert.rejects(f.a.confirm('game:alice', { quoteId: q.quoteId, privyToken: 'x' }), /switched off/);
  assert.equal(f.calls.length, 0);
});

test('live trading on a real race is refused, and the hall is not affected by race rules', async () => {
  const f = actions();
  await assert.rejects(f.a.quote('game:alice', { action: 'trade', input: { id: 'race1', action: 'buyYes', amount: 1 } }), /before the race starts/);
  const q = await f.a.quote('game:bob', { action: 'stake', input: { id: 'hall1', side: 'yes', usdc: 50 } });
  await f.a.confirm('game:bob', { quoteId: q.quoteId, privyToken: 'x' });
  assert.equal(f.calls.length, 1, 'a friends market keeps its own rules');
  assert.equal(f.ledger.size, 0, 'and is not counted against the race limit');
});

// ---- the resort wallet that runs real races ----

async function house(over = {}) {
  const t = setup({ raceRealEnabled: true, ...over });
  const op = Keypair.generate();
  t.wallets.keys.set('resolver', op);
  Object.assign(t.wallets, { resolverWallet: async () => ({ walletId: 'resolver', address: op.publicKey.toBase58() }) });
  const p = new PrivyMarketsChain(() => t.config, t.store, t.wallets, { execution: t.chain });
  await p.initializeResolver();
  return { t, p, op, ref: p.wallet('house:race') };
}

test('the resort wallet signs a race\'s admin steps with its own key and nobody else\'s', async () => {
  const { t, p, op, ref } = await house();
  assert.equal(ref.publicKey.toBase58(), op.publicKey.toBase58());
  for (const name of ['initialize_bet_vault', 'launch_bet_vault', 'resolve_bet_vault', 'settle_bet_vault', 'void_bet_vault'])
    await p.sendChecked(ref, tx(op.publicKey, name), 0n, name);
  assert.deepEqual([...new Set(t.wallets.signed)], ['resolver']);
  assert.equal(t.chain.sentRaw.length, 5);
});

test('the resort wallet can never place a bet, trade or claim, even if asked', async () => {
  const { t, p, op, ref } = await house();
  for (const name of ['bet_commit', 'swap', 'claim_bet', 'claim_winnings', 'refund_bet'])
    await assert.rejects(p.sendChecked(ref, tx(op.publicKey, name), 5_000_000n, name), /never bet/, name);
  assert.equal(t.wallets.signed.length, 0);
  assert.equal(t.chain.sentRaw.length, 0);
});

test('the resort wallet signs nothing when the race switch is off or the identity changed', async () => {
  const { t, p, op, ref } = await house();
  t.setConfig({ raceRealEnabled: false });
  await assert.rejects(p.sendChecked(ref, tx(op.publicKey, 'launch_bet_vault'), 0n, 'launch_bet_vault'), /switched off/);
  t.setConfig({ raceRealEnabled: true });
  await assert.rejects(p.sendChecked({ ...ref, walletId: 'other' }, tx(op.publicKey, 'launch_bet_vault'), 0n, 'launch_bet_vault'), /identity/);
  await assert.rejects(p.sendChecked(ref, tx(op.publicKey, 'launch_bet_vault').add(new TransactionInstruction({ programId: Keypair.generate().publicKey, keys: [], data: Buffer.alloc(1) })), 0n, 'launch_bet_vault'), /Unexpected program/);
  assert.equal(t.wallets.signed.length, 0);
  const fresh = new PrivyMarketsChain(() => t.config, t.store, t.wallets, { execution: t.chain });
  assert.throws(() => fresh.wallet('house:race'), /not ready/);
});

// ---- the network and the settings ----

test('a rehearsal runs on devnet with test USDC; everything else is real USDC', () => {
  const t = setup();
  const devnet = new PrivyMarketsChain(() => ({ ...t.config, pmammNetwork: 'devnet' }), t.store, t.wallets, { execution: t.chain });
  assert.deepEqual([devnet.settings.network, devnet.collateralMint.toBase58()], ['devnet', DEVNET_USDC]);
  const real = new PrivyMarketsChain(() => t.config, t.store, t.wallets, { execution: t.chain });
  assert.deepEqual([real.settings.network, real.collateralMint.toBase58()], ['mainnet-beta', USDC_MINT]);
});

test('race settings default to off, are cleaned up, and the environment can only switch them off', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'race-config-'));
  const file = path.join(dir, 'real.json');
  const env = (extra: Record<string, string> = {}) => ({ TRADING_CONFIG_FILE: file, ...extra }) as NodeJS.ProcessEnv;
  writeFileSync(file, JSON.stringify({}));
  const none = loadConfig(env());
  assert.deepEqual([none.raceRealEnabled, none.raceRealMaxBetUsd, none.raceRealMaxDailyUsd, none.raceRealAllow, none.pmammNetwork], [false, 5, 25, [], 'mainnet-beta']);
  writeFileSync(file, JSON.stringify({ raceRealEnabled: 'true', raceRealMaxBetUsd: -3, raceRealMaxDailyUsd: 'lots', raceRealAllow: ['a', 5, '', ' b '], pmammNetwork: 'testnet' }));
  const odd = loadConfig(env());
  assert.deepEqual([odd.raceRealEnabled, odd.raceRealMaxBetUsd, odd.raceRealMaxDailyUsd, odd.raceRealAllow, odd.pmammNetwork], [false, 5, 25, ['a', 'b'], 'mainnet-beta'], 'the word "true" in quotes does not count');
  writeFileSync(file, JSON.stringify({ raceRealEnabled: true, raceRealAllow: ['a'], pmammNetwork: 'devnet' }));
  assert.equal(loadConfig(env()).raceRealEnabled, true);
  assert.equal(loadConfig(env({ RACE_REAL_ENABLED: 'false' })).raceRealEnabled, false);
  assert.equal(loadConfig(env({ RACE_REAL_ENABLED: 'true' })).raceRealEnabled, true);
  writeFileSync(file, JSON.stringify({ raceRealEnabled: false }));
  assert.equal(loadConfig(env({ RACE_REAL_ENABLED: 'true' })).raceRealEnabled, false, 'the environment cannot switch it on');
});
