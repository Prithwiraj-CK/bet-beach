import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Transaction } from '@solana/web3.js';
import { Store } from '../../markets/src/store.js';
import { feeBasisMicro, PmActions } from '../src/pmamm.js';
import { setup, usdcAta } from './fakes.js';

/** USDC sent by the desk's own fee transactions, by destination token account. */
function feeTransfers(sent: Transaction[]): Record<string, bigint> {
  const out: Record<string, bigint> = {};
  for (const tx of sent) for (const ix of tx.instructions) {
    if (ix.programId.toBase58() !== 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' || ix.data[0] !== 12) continue;
    const dest = ix.keys[2].pubkey.toBase58();
    out[dest] = (out[dest] ?? 0n) + ix.data.readBigUInt64LE(1);
  }
  return out;
}

test('pm-AMM: stakes and USDC buys pay the desk fee; sells, new markets and Bookie deposits do not', () => {
  assert.equal(feeBasisMicro('stake', { usdc: 5 }), 5_000_000n);
  assert.equal(feeBasisMicro('trade', { action: 'buyYes', amount: 2.5 }), 2_500_000n);
  assert.equal(feeBasisMicro('trade', { action: 'buyNo', amount: 1 }), 1_000_000n);
  assert.equal(feeBasisMicro('trade', { action: 'sellYes', amount: 3 }), 0n);
  assert.equal(feeBasisMicro('create', { usdc: 5 }), 0n);
  assert.equal(feeBasisMicro('lpDeposit', { usdc: 5 }), 0n);
  assert.equal(feeBasisMicro('stake', { usdc: NaN }), 0n);
});

test('pm-AMM: a bet’s desk fee goes to the treasury at the prediction rate', async () => {
  const t = setup();
  await t.player('lu');
  assert.equal(await t.service.chargeMarketFee('lu', 20_000_000n, 'pm-stake'), 'paid');
  assert.deepEqual(feeTransfers(t.chain.sent), { [usdcAta(t.config.treasuryAddress)]: 20_000n }); // 0.1% of 20 USDC
  assert.equal(t.store.owedFee('lu'), 0n);
});

test('pm-AMM: a fee that fails to send is owed and paid with the next trade', async () => {
  const t = setup();
  await t.player('lu');
  t.chain.failNextSends = 1;
  assert.equal(await t.service.chargeMarketFee('lu', 20_000_000n, 'pm-stake'), 'owed');
  assert.equal(t.store.owedFee('lu'), 20_000n);
  assert.equal(await t.service.chargeMarketFee('lu', 10_000_000n, 'pm-trade'), 'paid');
  assert.deepEqual(feeTransfers(t.chain.sent), { [usdcAta(t.config.treasuryAddress)]: 30_000n }); // 0.01 + 0.02 owed
  assert.equal(t.store.owedFee('lu'), 0n);
});

test('pm-AMM: no fee without a wallet, or while real trading is off', async () => {
  const off = setup({ tradingEnabled: false });
  await off.player('lu');
  assert.equal(await off.service.chargeMarketFee('lu', 20_000_000n, 'pm-stake'), 'none');
  const t = setup();
  assert.equal(await t.service.chargeMarketFee('nobody', 20_000_000n, 'pm-stake'), 'none');
  assert.deepEqual(feeTransfers(t.chain.sent), {});
});

test('pm-AMM: a confirmed stake charges the fee once; a failed bet charges nothing', async () => {
  const store = new Store(null);
  store.saveMarket({ id: 'm1', kind: 'friends', question: 'Will it rain tomorrow?', race: null, phase: 'betting', proposed: null, disputeUntil: null, disputedBy: null, disputeReason: null, voteUntil: null, outcome: null, price: null, closedAt: null, vault: 'V', market: null, creator: 'game:x', createdAt: 0, commitEnd: 1, marketEnd: 2 } as any);
  let fail = false;
  const service: any = { preview: async () => ({ title: 'Stake', spendUsdc: 5 }), stake: async () => { if (fail) throw new Error('not landed'); return { signature: 'sig' }; } };
  const fees: [string, bigint, string][] = [];
  const a = new PmActions(service, store, async () => {}, undefined, undefined, async (u, basis, kind) => { fees.push([u, basis, kind]); });
  const bet = async () => { const q = await a.quote('game:lu', { action: 'stake', input: { id: 'm1', side: 'yes', usdc: 5 } }); return a.confirm('game:lu', { quoteId: q.quoteId, privyToken: 'x' }); };
  await bet();
  assert.deepEqual(fees, [['lu', 5_000_000n, 'pm-stake']]);
  fail = true;
  await assert.rejects(bet(), /not landed/);
  assert.equal(fees.length, 1);
});
