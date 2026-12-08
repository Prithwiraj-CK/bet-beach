import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PublicKey, Transaction, TransactionInstruction, Keypair, SystemProgram } from '@solana/web3.js';
import { PrivyMarketsChain, assertPmInstructions } from '../src/pmamm-wallet.js';
import { PROGRAM_ID } from '../../markets/src/config.js';
import { PmActions } from '../src/pmamm.js';
import { Store } from '../../markets/src/store.js';
import { setup, usdcAta } from './fakes.js';
import { PmAmmClient } from '../../markets/src/sdk.js';
import { USDC_MINT } from '../src/jupiter.js';
const discriminator = (name: string) => createHash('sha256').update('global:' + name).digest().subarray(0, 8);
const tx = (owner: PublicKey, name = 'bet_commit') => new Transaction().add(new TransactionInstruction({ programId: new PublicKey(PROGRAM_ID), keys: [{ pubkey: owner, isSigner: true, isWritable: true }], data: discriminator(name) }));
async function fixture() { const t = setup(); await t.player('alice'); const p = new PrivyMarketsChain(() => t.config, t.store, t.wallets, { execution: t.chain }); return { t, p, ref: p.wallet('game:alice') }; }
test('pm-AMM reuses the persisted Jupiter wallet and shared daily spend ledger', async () => {
    const { t, p, ref } = await fixture();
    assert.equal(ref.publicKey.toBase58(), t.store.account('alice')!.address);
    await p.authorize('game:alice', 'privy:alice');
    await p.sendChecked(ref, tx(ref.publicKey), 20000000n, 'bet_commit');
    assert.equal(t.wallets.signed[0], t.store.account('alice')!.wallet_id);
    const day = 'usd:' + new Date().toISOString().slice(0, 10);
    assert.equal(t.store.spentToday('alice', day), 20000000n);
    assert.equal(t.chain.sentRaw.length, 1);
    assert.ok(t.chain.fake.simulated.length);
});
test('cross-account login, wallet replacement, kill switch and spend violations sign nothing', async () => {
    const { t, p, ref } = await fixture();
    await assert.rejects(p.authorize('game:alice', 'privy:bob'), /does not own/);
    await assert.rejects(p.sendChecked({ ...ref, walletId: 'other' }, tx(ref.publicKey), 1n, 'bet_commit'), /identity/);
    t.setConfig({ tradingEnabled: false });
    await assert.rejects(p.sendChecked(ref, tx(ref.publicKey), 1n, 'bet_commit'), /switched off/);
    t.setConfig({ tradingEnabled: true });
    t.chain.fake.simulate = () => ({ solDelta: -5000n, usdcDelta: -21000000n });
    await assert.rejects(p.sendChecked(ref, tx(ref.publicKey), 20000000n, 'bet_commit'), /more USDC|USDC/);
    assert.equal(t.wallets.signed.length, 0);
});
test('a daily limit used in another hall also blocks pm-AMM before signing', async () => {
    const { t, p, ref } = await fixture();
    const day = 'usd:' + new Date().toISOString().slice(0, 10);
    t.store.addSpend('alice', day, 990000000n);
    await assert.rejects(p.sendChecked(ref, tx(ref.publicKey), 20000000n, 'bet_commit'), /Daily/);
    assert.equal(t.wallets.signed.length, 0);
});
test('arbitrary transfers and wrong pm-AMM instructions are refused', async () => {
    const { t, p, ref } = await fixture();
    const bad = tx(ref.publicKey).add(SystemProgram.transfer({ fromPubkey: ref.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
    await assert.rejects(p.sendChecked(ref, bad, 0n, 'bet_commit'), /Unexpected program/);
    assert.throws(() => assertPmInstructions(tx(ref.publicKey, 'resolve_bet_vault'), 'bet_commit', ref.publicKey), /Unexpected pm-AMM/);
    assert.equal(t.wallets.signed.length, 0);
});
test('submitted but unconfirmed money keeps its spend reservation and cannot be reported as a safe retry', async () => {
    const { t, p, ref } = await fixture();
    t.chain.failSend = true;
    await assert.rejects(p.sendChecked(ref, tx(ref.publicKey), 20000000n, 'bet_commit'), { name: 'MarketSubmissionUncertain' });
    assert.equal(t.store.spentToday('alice', 'usd:' + new Date().toISOString().slice(0, 10)), 20000000n);
});
test('real SDK instruction builders pass the intended-action check with mainnet USDC', async () => {
    const { t, ref } = await fixture();
    const sdk = PmAmmClient.readOnly(t.chain.connection, new PublicKey(PROGRAM_ID), new PublicKey(USDC_MINT));
    const v = sdk.betVaultPda(424242);
    const ixs = [await sdk.ix.initializeBetVault({ authority: ref.publicKey, vaultId: 424242, name: 'Will it rain?', commitDurationSecs: 60, marketDurationSecs: 600, minTotal: 2000000, lpBps: 5000, collateralMint: new PublicKey(USDC_MINT) }), await sdk.ix.betCommit({ signer: ref.publicKey, betVault: v, side: 'yes', amount: 5000000, collateralMint: new PublicKey(USDC_MINT) })];
    for (let i = 0; i < ixs.length; i++)
        assert.doesNotThrow(() => assertPmInstructions(new Transaction().add(ixs[i]), ['initialize_bet_vault', 'bet_commit'][i], ref.publicKey));
    assert.ok(ixs[1].keys.some(k => k.pubkey.equals(new PublicKey(usdcAta(ref.publicKey.toBase58())))));
});
test('immutable confirmations bind the user and amount, survive replay and stop expired/uncertain attempts', async () => {
    const store = new Store(null);
    let calls = 0;
    let received: any;
    const service: any = { preview: async () => ({ title: 'Stake', spendUsdc: 5 }), stake: async (_key: string, b: any) => { calls++; received = b; return { signature: 'demo' }; } };
    const a = new PmActions(service, store, async (key, token) => { if (token !== key)
        throw Error('owner'); });
    const q = await a.quote('game:alice', { action: 'stake', input: { id: 'm', side: 'yes', usdc: 5, privyToken: 'NEVER_STORE', wallet: 'other' } });
    assert.ok(!JSON.stringify(store.db.prepare('SELECT * FROM wallet_quotes').all()).includes('NEVER_STORE'));
    await assert.rejects(a.confirm('game:bob', { quoteId: q.quoteId, privyToken: 'game:bob' }), /not found/);
    await a.confirm('game:alice', { quoteId: q.quoteId, privyToken: 'game:alice', usdc: 100 });
    await a.confirm('game:alice', { quoteId: q.quoteId, privyToken: 'game:alice' });
    assert.equal(calls, 1);
    assert.equal(received.usdc, 5);
    const expired = await a.quote('game:alice', { action: 'stake', input: { usdc: 5 } });
    store.db.prepare('UPDATE wallet_quotes SET expires=0 WHERE id=?').run(expired.quoteId);
    await assert.rejects(a.confirm('game:alice', { quoteId: expired.quoteId, privyToken: 'game:alice' }), /expired/);
    service.stake = async () => { throw Object.assign(Error('pending'), { name: 'MarketSubmissionUncertain' }); };
    const pending = await a.quote('game:alice', { action: 'stake', input: { usdc: 5 } });
    await assert.rejects(a.confirm('game:alice', { quoteId: pending.quoteId, privyToken: 'game:alice' }), /pending/);
    await assert.rejects(a.confirm('game:alice', { quoteId: pending.quoteId, privyToken: 'game:alice' }), /already attempted/);
});
test('settlement requires the app authority signature and preserves both signatures with the player as fee payer', async () => {
    const { t, p, ref } = await fixture();
    const op = Keypair.generate();
    t.wallets.keys.set('resolver', op);
    Object.assign(t.wallets, { resolverWallet: async () => ({ walletId: 'resolver', address: op.publicKey.toBase58() }) });
    await p.initializeResolver();
    const sdk = PmAmmClient.readOnly(t.chain.connection, new PublicKey(PROGRAM_ID), new PublicKey(USDC_MINT));
    const ix = await sdk.ix.resolveBetVault({ resolver: op.publicKey, betVault: sdk.betVaultPda(1), market: sdk.marketPda(2), side: 'yes' });
    await p.sendChecked(ref, new Transaction().add(ix), 0n, 'resolve_bet_vault');
    assert.deepEqual(t.wallets.signed, ['resolver', ref.walletId]);
    const sent = Transaction.from(t.chain.sentRaw[0]);
    assert.ok(sent.verifySignatures());
    assert.ok(sent.feePayer!.equals(ref.publicKey));
});
test('Privy changing a checked message never reaches the chain and releases the reserved spend', async () => {
    const { t, p, ref } = await fixture();
    const sign = t.wallets.signTransaction.bind(t.wallets);
    t.wallets.signTransaction = async (id, b64) => { const r = await sign(id, b64), changed = Transaction.from(Buffer.from(r, 'base64')); changed.instructions[0].data = Buffer.alloc(8, 9); return changed.serialize({ verifySignatures: false }).toString('base64'); };
    await assert.rejects(p.sendChecked(ref, tx(ref.publicKey), 5000000n, 'bet_commit'), /differs/);
    assert.equal(t.chain.sentRaw.length, 0);
    assert.equal(t.store.spentToday('alice', 'usd:' + new Date().toISOString().slice(0, 10)), 0n);
});
