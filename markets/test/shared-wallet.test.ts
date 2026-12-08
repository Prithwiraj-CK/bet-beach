import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, PublicKey } from '@solana/web3.js';
import { BN } from '../src/sdk.js';
import { MarketsService } from '../src/service.js';
import { Store } from '../src/store.js';
import type { MarketsConfig } from '../src/config.js';
import { setup, usdcAta, rid } from '../../trading/test/fakes.js';
import { PrivyMarketsChain } from '../../trading/src/pmamm-wallet.js';
async function fixture() {
    const t = setup();
    await t.player('alice');
    await t.player('bob');
    let now = Date.UTC(2026, 11, 3, 12);
    const shared = new PrivyMarketsChain(() => t.config, t.store, t.wallets, { execution: t.chain });
    const vault = Keypair.generate().publicKey, market = Keypair.generate().publicKey, positions = new Set<string>();
    const calls: {
        action: string;
        owner: string;
    }[] = [];
    const v: any = { yesTotal: new BN(0), noTotal: new BN(0), minTotal: new BN(2000000), commitEndTs: new BN(now / 1000 + 60), marketEndTs: new BN(now / 1000 + 420), market, launched: false, settled: false, voided: false };
    const ma = { resolved: false, winningSide: 0 };
    const chain: any = {
        balances: async (pk: PublicKey) => ({ sol: 1, usdc: Number((await t.chain.tokenBalances(pk.toBase58()))[0].amount) / 1e6 }),
        createBetVault: async (ref: any) => { calls.push({ action: 'create', owner: ref.publicKey.toBase58() }); return { betVaultPda: vault.toBase58(), signature: 'demo-create' }; },
        vaults: async () => [v], markets: async () => [ma], price: () => .5,
        betCommit: async (ref: any, _v: any, side: string, amount: number) => { const ata = usdcAta(ref.publicKey.toBase58()); t.chain.fake.usdc.set(ata, t.chain.fake.usdc.get(ata)! - BigInt(amount * 1e6)); positions.add(ref.publicKey.toBase58()); v[side + 'Total'] = v[side + 'Total'].add(new BN(amount * 1e6)); calls.push({ action: 'stake', owner: ref.publicKey.toBase58() }); return 'demo-stake'; },
        launch: async (ref: any) => { v.launched = true; calls.push({ action: 'launch', owner: ref.publicKey.toBase58() }); return { marketPda: market.toBase58(), signature: 'demo-launch' }; },
        resolve: async (ref: any, _v: any, side: string) => { ma.resolved = true; ma.winningSide = side === 'yes' ? 1 : 2; calls.push({ action: 'resolve', owner: ref.publicKey.toBase58() }); return 'demo-resolve'; },
        settle: async () => { v.settled = true; return 'demo-settle'; },
        position: async (_v: any, owner: PublicKey) => positions.has(owner.toBase58()) ? {} : null,
        claimBet: async (ref: any) => { positions.delete(ref.publicKey.toBase58()); calls.push({ action: 'claim', owner: ref.publicKey.toBase58() }); return 'demo-claim'; },
        refund: async (ref: any) => { positions.delete(ref.publicKey.toBase58()); calls.push({ action: 'refund', owner: ref.publicKey.toBase58() }); return 'demo-refund'; },
    };
    const store = new Store(null), cfg = { proposeMinutes: 1, disputeMinutes: 1, voteMinutes: 1, voidGraceSecs: 7200 } as MarketsConfig;
    const service = new MarketsService({ config: () => cfg, store, chain, pyth: {} as any, now: () => now, sharedWallet: { wallet: k => shared.wallet(k), ensureFunded: async () => { } } });
    store.seen('game:alice', 'alice');
    store.seen('game:bob', 'bob');
    return { t, shared, store, service, calls, v, ma, positions, advance: (ms: number) => { now += ms; } };
}
test('friends’ markets stake, launch, resolve and claim through the same player identities as both Jupiter halls', async () => {
    const f = await fixture();
    const { id } = await f.service.create('game:alice', { requestId: rid(), kind: 'friends', question: 'Will the first player win?', bettingMinutes: 1, tradingMinutes: 6 });
    for (const [user, side] of [['alice', 'yes'], ['bob', 'no']] as const)
        await f.service.stake('game:' + user, { requestId: rid(), id, side, usdc: 5 });
    for (const user of ['alice', 'bob']) {
        const wallet = await f.service.wallet_('game:' + user);
        const jupiter = await f.t.service.wallet(user);
        assert.equal(wallet.address, jupiter.address);
        assert.equal(wallet.usdc, Number(jupiter.usdcMicro) / 1e6);
        assert.equal(wallet.usdc, 195);
    }
    f.advance(61000);
    await f.service.tick();
    assert.equal(f.store.market(id)!.phase, 'trading');
    f.advance(360000);
    f.service.report('game:alice', { id, outcome: 'yes' });
    f.advance(61000);
    await f.service.tick();
    assert.equal(f.store.market(id)!.phase, 'closed');
    for (const user of ['alice', 'bob'])
        assert.ok(f.calls.some(c => c.action === 'claim' && c.owner === f.t.store.account(user)!.address));
    assert.equal(f.calls.filter(c => c.action === 'resolve').length, 1);
});
test('on-chain completion recovers after a lost response without relaunching, resolving or claiming twice', async () => {
    const f = await fixture();
    const { id } = await f.service.create('game:alice', { requestId: rid(), question: 'Will the first player win?', bettingMinutes: 1, tradingMinutes: 6 });
    for (const [user, side] of [['alice', 'yes'], ['bob', 'no']] as const)
        await f.service.stake('game:' + user, { requestId: rid(), id, side, usdc: 5 });
    f.v.launched = true;
    f.advance(61000);
    await f.service.tick();
    assert.equal(f.calls.filter(c => c.action === 'launch').length, 0);
    const m = f.store.market(id)!;
    m.phase = 'decided';
    m.outcome = 'yes';
    f.store.saveMarket(m);
    f.ma.resolved = true;
    f.ma.winningSide = 1;
    f.v.settled = true;
    f.positions.clear();
    await f.service.tick();
    assert.equal(f.store.market(id)!.phase, 'closed');
    assert.equal(f.calls.filter(c => ['resolve', 'claim'].includes(c.action)).length, 0);
});
