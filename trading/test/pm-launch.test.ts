import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { PROGRAM_ID } from '../../markets/src/config.js';
import { Store } from '../../markets/src/store.js';
import { PmActions } from '../src/pmamm.js';
import { assertPmInstructions, MARKET_CREATE_MIN_SOL, MARKET_RENT_MAX_LAMPORTS } from '../src/pmamm-wallet.js';
import { TradingError } from '../src/service.js';

const discriminator = (name: string) => createHash('sha256').update('global:' + name).digest().subarray(0, 8);
const launch = (owner: PublicKey, operator: PublicKey, lamports: number) => new Transaction()
  .add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: operator, lamports }))
  .add(new TransactionInstruction({ programId: new PublicKey(PROGRAM_ID), keys: [{ pubkey: operator, isSigner: true, isWritable: true }], data: discriminator('launch_bet_vault') }));

test('a market launch may take the 0.0354 SOL it really costs from its creator, and no more than the cap', () => {
  const owner = Keypair.generate().publicKey, operator = Keypair.generate().publicKey;
  // Measured on mainnet on 2026-12-08: launching one market used 0.03537716 SOL of rent.
  assert.doesNotThrow(() => assertPmInstructions(launch(owner, operator, 35_377_160), 'launch_bet_vault', owner, operator));
  assert.ok(MARKET_RENT_MAX_LAMPORTS >= 35_377_160);
  assert.throws(() => assertPmInstructions(launch(owner, operator, MARKET_RENT_MAX_LAMPORTS + 1), 'launch_bet_vault', owner, operator), /rent funding/);
  // Never to anyone but the operator.
  assert.throws(() => assertPmInstructions(launch(owner, Keypair.generate().publicKey, 1_000_000), 'launch_bet_vault', owner, operator), /rent funding/);
});

test('a player without the SOL to open a market cannot make one, so nobody can bet on a market that never opens', async () => {
  const store = new Store(null);
  let sol = 0.03;
  const made: unknown[] = [];
  const service: any = { preview: async () => ({ title: 'New market' }), create: async (_k: string, b: unknown) => { made.push(b); return { id: 'm1' }; } };
  const check = async () => { if (sol < MARKET_CREATE_MIN_SOL) throw new TradingError('needs about 0.045 SOL'); };
  const a = new PmActions(service, store, async () => {}, undefined, undefined, undefined, check);
  const input = { kind: 'friends', question: 'Will it rain tomorrow?', bettingMinutes: 20, tradingMinutes: 60 };
  await assert.rejects(a.quote('game:lu', { action: 'create', input }), /0\.045 SOL/);
  sol = 0.05;
  const q = await a.quote('game:lu', { action: 'create', input });
  // The SOL is checked again at confirmation, in case it was spent in between.
  sol = 0.01;
  await assert.rejects(a.confirm('game:lu', { quoteId: q.quoteId, privyToken: 'x' }), /0\.045 SOL/);
  assert.equal(made.length, 0);
  // A stake on someone else's market is not held to this.
  store.saveMarket({ id: 'm2', kind: 'friends', question: 'Q?', race: null, phase: 'betting', proposed: null, disputeUntil: null, disputedBy: null, disputeReason: null, voteUntil: null, outcome: null, price: null, closedAt: null, vault: 'V', market: null, creator: 'game:x', createdAt: 0, commitEnd: 1, marketEnd: 2 } as any);
  service.stake = async () => ({ signature: 'sig' });
  const s = await a.quote('game:lu', { action: 'stake', input: { id: 'm2', side: 'yes', usdc: 1 } });
  await a.confirm('game:lu', { quoteId: s.quoteId, privyToken: 'x' });
});
