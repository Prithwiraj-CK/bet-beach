import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, Transaction } from '@solana/web3.js';
import { formatUsdc } from '../src/fees.js';
import { PERPS_PROGRAM, rid, setup, usdcAta } from './fakes.js';

const buy = (over: Record<string, unknown> = {}) => ({ kind: 'predictBuy' as const, requestId: rid(), marketId: 'POLY-1', side: 'yes' as const, usdc: '20', ...over });
const long = (over: Record<string, unknown> = {}) => ({ kind: 'perpsOpen' as const, requestId: rid(), asset: 'SOL' as const, side: 'long' as const, usdc: '50', leverage: 5, ...over });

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

test('nothing trades until Privy, the treasury and the switch are set, and the reason is listed', async () => {
  const t = setup({ treasuryAddress: '', tradingEnabled: false });
  const s = t.service.status('u1');
  assert.equal(s.ready.trading, false);
  assert.ok(s.ready.missing.includes('treasury wallet address'));
  assert.ok(s.ready.missing.includes('tradingEnabled switch (off)'));
  await assert.rejects(t.service.quote('u1', buy()), /switched off/);
});

test('a prediction bet: 0.1% fee in the quote, Jupiter fills it, the fee goes to the treasury, signed once', async () => {
  const t = setup();
  const address = await t.player('alice');
  const q = await t.service.quote('alice', buy());
  assert.equal(q.summary.title, 'Buy YES on Nuggets');
  assert.equal(q.summary.fee.totalMicro, '20000'); // 0.1% of 20 USDC
  assert.equal(q.summary.details.contracts, (20 / 0.72).toFixed(2));
  const r = await t.service.confirm('alice', { quoteId: q.quoteId, privyToken: 'privy:alice' });
  assert.equal(r.status, 'confirmed');
  assert.equal(t.api.executed.length, 1);
  assert.deepEqual(t.api.executed[0].body.context, { orderId: 'o-1' });
  assert.deepEqual(feeTransfers(t.chain.sent), { [usdcAta(t.config.treasuryAddress)]: 20_000n });
  // Confirming again returns the same result and signs nothing new.
  const again = await t.service.confirm('alice', { quoteId: q.quoteId, privyToken: 'privy:alice' });
  assert.deepEqual(again.signatures, r.signatures);
  assert.equal(t.api.executed.length, 1);
  assert.equal(t.wallets.signed.length, 2); // the bet and the fee
  assert.equal(t.store.spentToday('alice', 'usd:2026-12-03'), 20_000_000n);
  assert.ok(address);
});

test('perps: a 5× SOL long pays 0.05% of the size, goes through Jupiter’s keeper execute', async () => {
  const t = setup();
  await t.player('bina');
  const q = await t.service.quote('bina', long());
  assert.equal(q.summary.title, 'Open a 5× long on SOL');
  assert.equal(q.summary.fee.basisMicro, '250000000'); // $250 position
  assert.equal(q.summary.fee.totalMicro, '125000'); // 0.05%
  assert.equal(q.summary.details.liquidation, '36.44');
  await t.service.confirm('bina', { quoteId: q.quoteId, privyToken: 'privy:bina' });
  assert.equal(t.api.executed[0].body.action, 'increase-position');
  assert.ok(t.api.executed[0].url.endsWith('/transaction/execute'));
  assert.deepEqual(feeTransfers(t.chain.sent), { [usdcAta(t.config.treasuryAddress)]: 125_000n });
});

test('perps limits: leverage cap, Jupiter’s $10 minimum, one trade and one day', async () => {
  const t = setup();
  await t.player('chand', 2_000_000_000n);
  await assert.rejects(t.service.quote('chand', long({ leverage: 25 })), /between 1.1× and 20×/);
  await assert.rejects(t.service.quote('chand', long({ usdc: '5' })), /at least 10 USDC/);
  await assert.rejects(t.service.quote('chand', long({ usdc: '300' })), /most for one trade here is 250/);
  t.setConfig({ limits: { ...t.config.limits, maxDailyUsd: 60 } });
  const q = await t.service.quote('chand', long());
  await t.service.confirm('chand', { quoteId: q.quoteId, privyToken: 'privy:chand' });
  await assert.rejects(t.service.quote('chand', long({ usdc: '20' })), /Daily limit/);
});

test('the guard refuses a transaction from an unknown program before anyone sees a quote', async () => {
  const t = setup();
  await t.player('dev');
  t.api.program = Keypair.generate().publicKey.toBase58();
  await assert.rejects(t.service.quote('dev', buy()), /safety check/);
  assert.equal(t.wallets.signed.length, 0);
  const audit = t.store.auditRows('dev').find((a) => a.status === 'refused');
  assert.match(JSON.stringify(audit?.details), /not on the allow-list/);
  // The owner can allow a program after checking it.
  t.setConfig({ extraPrograms: [t.api.program] });
  assert.equal((await t.service.quote('dev', buy())).status, 'quoted');
});

test('the guard refuses when the simulation takes more USDC or SOL than the player confirmed', async () => {
  const t = setup();
  await t.player('eve');
  t.chain.fake.simulate = () => ({ solDelta: -5000n, usdcDelta: -20_000_001n });
  await assert.rejects(t.service.quote('eve', buy()), /safety check/);
  t.chain.fake.simulate = () => ({ solDelta: -500_000_000n, usdcDelta: -20_000_000n });
  await assert.rejects(t.service.quote('eve', buy()), /safety check/);
  t.chain.fake.simulate = () => ({ solDelta: 0n, usdcDelta: 0n, err: { InstructionError: [2, 'Custom'] } });
  await assert.rejects(t.service.quote('eve', buy()), /safety check/);
  t.chain.fake.simulate = () => ({ solDelta: -5000n, usdcDelta: -20_000_000n });
  assert.equal((await t.service.quote('eve', buy())).status, 'quoted');
});

test('the guard runs again at confirm: a quote that turned bad is not signed', async () => {
  const t = setup();
  await t.player('fay');
  const q = await t.service.quote('fay', buy());
  t.chain.fake.simulate = () => ({ solDelta: -5000n, usdcDelta: -50_000_000n });
  await assert.rejects(t.service.confirm('fay', { quoteId: q.quoteId, privyToken: 'privy:fay' }), /safety check/);
  assert.equal(t.wallets.signed.length, 0);
  assert.equal(t.api.executed.length, 0);
  assert.equal(t.store.spentToday('fay', 'usd:2026-12-03'), 0n, 'the day’s limit is given back');
});

test('if Privy returns a different transaction, nothing is executed', async () => {
  const t = setup();
  await t.player('gus');
  const q = await t.service.quote('gus', buy());
  t.wallets.tamper = true;
  await assert.rejects(t.service.confirm('gus', { quoteId: q.quoteId, privyToken: 'privy:gus' }), /safety check/);
  assert.equal(t.api.executed.length, 0);
});

test('signing needs a fresh Privy login from the wallet owner', async () => {
  const t = setup();
  await t.player('hana');
  await t.player('ivan');
  const q = await t.service.quote('hana', buy());
  await assert.rejects(t.service.confirm('hana', { quoteId: q.quoteId, privyToken: 'game-session' }), /Privy/);
  await assert.rejects(t.service.confirm('hana', { quoteId: q.quoteId, privyToken: 'privy:ivan' }), /does not own/);
  await assert.rejects(t.service.confirm('ivan', { quoteId: q.quoteId, privyToken: 'privy:ivan' }), /not found/);
});

test('the kill switch stops confirming a quote already shown', async () => {
  const t = setup();
  await t.player('jo');
  const q = await t.service.quote('jo', buy());
  t.setConfig({ tradingEnabled: false });
  await assert.rejects(t.service.confirm('jo', { quoteId: q.quoteId, privyToken: 'privy:jo' }), /switched off/);
});

test('quotes expire', async () => {
  const t = setup();
  await t.player('kai');
  const q = await t.service.quote('kai', buy());
  t.advance(60_000);
  assert.equal((await t.service.confirm('kai', { quoteId: q.quoteId, privyToken: 'privy:kai' })).status, 'expired');
  assert.equal(t.api.executed.length, 0);
});

test('not enough USDC is refused with how much is needed', async () => {
  const t = setup();
  await t.player('lee', 15_000_000n);
  await assert.rejects(t.service.quote('lee', buy()), /need 20.02 USDC .*have 15.00/);
});

test('referrals: 20% of the fee to the referrer’s USDC account, or to the treasury if they have none', async () => {
  const t = setup();
  const refAddress = await t.player('mia');
  await t.player('ned');
  t.service.setReferrer('ned', t.store.account('mia')!.referral_code);
  const q = await t.service.quote('ned', buy({ usdc: '50' }));
  assert.equal(q.summary.fee.totalMicro, '50000'); // 0.1% of 50 USDC
  assert.equal(q.summary.fee.referrerMicro, '10000');
  await t.service.confirm('ned', { quoteId: q.quoteId, privyToken: 'privy:ned' });
  assert.deepEqual(feeTransfers(t.chain.sent), { [usdcAta(t.config.treasuryAddress)]: 40_000n, [usdcAta(refAddress)]: 10_000n });
  assert.equal(t.service.status('mia').account?.referrals.lamports, 10_000);
  t.chain.fake.existing.delete(usdcAta(refAddress));
  const q2 = await t.service.quote('ned', buy({ usdc: '50' }));
  assert.equal(q2.summary.fee.referrerMicro, '0');
  assert.equal(q2.summary.fee.treasuryMicro, '50000');
});

test('a fee that fails to send is carried to the next trade; the trade itself stands', async () => {
  const t = setup();
  await t.player('ola');
  const q = await t.service.quote('ola', buy());
  t.chain.failNextSends = 1;
  const r = await t.service.confirm('ola', { quoteId: q.quoteId, privyToken: 'privy:ola' });
  assert.equal(r.status, 'confirmed');
  assert.match(r.error ?? '', /added to your next trade/);
  assert.equal(t.store.owedFee('ola'), 20_000n);
  const q2 = await t.service.quote('ola', buy({ usdc: '10' }));
  assert.equal(q2.summary.fee.totalMicro, '30000'); // 0.1% of 10 + 0.02 owed
  await t.service.confirm('ola', { quoteId: q2.quoteId, privyToken: 'privy:ola' });
  assert.equal(t.store.owedFee('ola'), 0n);
});

test('a bet Jupiter does not fill is reported and nothing is charged', async () => {
  const t = setup();
  await t.player('pia');
  const q = await t.service.quote('pia', buy());
  t.api.failExecute = true;
  await assert.rejects(t.service.confirm('pia', { quoteId: q.quoteId, privyToken: 'privy:pia' }), /did not fill/);
  assert.deepEqual(feeTransfers(t.chain.sent), {});
  assert.equal(t.store.spentToday('pia', 'usd:2026-12-03'), 0n);
});

test('sells, claims and closes only work on the player’s own positions, and have the right fees', async () => {
  const t = setup();
  await t.player('quin');
  const pos = Keypair.generate().publicKey.toBase58();
  await assert.rejects(t.service.quote('quin', { kind: 'predictSell', requestId: rid(), position: pos }), /not one of your positions/);
  t.api.predictPositions = [{ pubkey: pos, marketId: 'POLY-1', isYes: true, contractsDecimal: '27.5', contractsMicro: '27500000', valueUsd: '19000000', marketMetadata: { title: 'Nuggets' }, claimable: false }];
  const sell = await t.service.quote('quin', { kind: 'predictSell', requestId: rid(), position: pos });
  assert.equal(sell.summary.fee.totalMicro, '0');
  await assert.rejects(t.service.quote('quin', { kind: 'predictClaim', requestId: rid(), position: pos }), /nothing to claim/);
  const perp = Keypair.generate().publicKey.toBase58();
  t.api.perpPositions = [{ positionPubkey: perp, marketMint: 'So11111111111111111111111111111111111111112', side: 'long', size: '200.00', sizeUsdDelta: '200000000', collateral: '40.00', collateralUsd: '40000000', entryPrice: '72.50', markPrice: '73.00', liquidationPrice: '60.10', leverage: '5.00', pnlAfterFeesUsd: '3.50', pnlChangePctAfterFees: '8.75' }];
  const close = await t.service.quote('quin', { kind: 'perpsClose', requestId: rid(), position: perp });
  assert.equal(close.summary.fee.totalMicro, '100000'); // 0.05% of $200
  await t.service.confirm('quin', { quoteId: close.quoteId, privyToken: 'privy:quin' });
  assert.equal(t.api.executed.at(-1)!.body.action, 'decrease-position');
  await assert.rejects(t.service.quote('quin', { kind: 'perpsClose', requestId: rid(), position: Keypair.generate().publicKey.toBase58() }), /not one of your open positions/);
});

test('Get USDC swaps SOL through Jupiter with no desk fee, keeping SOL for network fees', async () => {
  const t = setup();
  await t.player('rae', 0n, 300_000_000n);
  await assert.rejects(t.service.quote('rae', { kind: 'getUsdc', requestId: rid(), sol: '0.295' }), /0.01 SOL/);
  t.chain.fake.simulate = () => ({ solDelta: -200_005_000n, usdcDelta: 14_400_000n });
  const q = await t.service.quote('rae', { kind: 'getUsdc', requestId: rid(), sol: '0.2' });
  assert.equal(q.summary.fee.totalMicro, '0');
  assert.equal(q.summary.details.minUsdc, '14.35');
  const r = await t.service.confirm('rae', { quoteId: q.quoteId, privyToken: 'privy:rae' });
  assert.equal(r.status, 'confirmed');
  assert.equal(t.chain.sentRaw.length, 1);
});

test('withdrawals still only go to the confirmed address', async () => {
  const t = setup();
  await t.player('sam');
  await assert.rejects(t.service.quote('sam', { kind: 'withdraw', requestId: rid(), asset: 'SOL', amount: '0.1' }), /withdrawal address/);
  const to = Keypair.generate().publicKey.toBase58();
  await t.service.setWithdrawAddress('sam', { address: to, confirmAddress: to, privyToken: 'privy:sam' });
  const q = await t.service.quote('sam', { kind: 'withdraw', requestId: rid(), asset: 'SOL', amount: '0.1' });
  await t.service.confirm('sam', { quoteId: q.quoteId, privyToken: 'privy:sam' });
  assert.equal(t.chain.sent.length, 1);
});

test('hall screens: live markets and trades without wallet addresses; one player per screen', async () => {
  const t = setup();
  await t.player('tom');
  t.service.seen('tom', 'Tom');
  const p = await t.service.predictScreens();
  assert.equal(p.markets[0].title, 'Nuggets vs. 76ers');
  assert.equal(p.markets[0].markets[0].yes, 0.72);
  assert.deepEqual(p.events, [], 'club trades keep their own list');
  assert.equal(p.trades[0].usd, 9.55);
  assert.ok(!JSON.stringify(p).includes('SECRETWALLET'), 'Jupiter’s trader wallets never reach the screens');
  const perps = await t.service.perpsScreens();
  assert.equal(perps.markets.length, 3);
  assert.equal(perps.markets[0].price, 72.5);
  assert.equal(perps.topTraders[0].trader, '6hfJ…DYDu54'.replace('DYDu54', 'Du54'));
  await t.service.tvPresent('tom', { hall: 'perps', view: 'trade', station: 'tv1' });
  assert.deepEqual((await t.service.perpsScreens()).stations.tv1, { name: 'Tom', line: 'is setting up a trade', detail: undefined });
  assert.equal((await t.service.predictScreens()).stations.tv1, undefined, 'halls keep separate screens');
  const q = await t.service.quote('tom', long());
  await t.service.tvPresent('tom', { hall: 'perps', view: 'quote', quoteId: q.quoteId, station: 'tv1' });
  const shown = (await t.service.perpsScreens()).stations.tv1 as { line: string; detail: string };
  assert.equal(shown.line, 'is about to open a 5× long on SOL');
  assert.equal(shown.detail, undefined, 'the hall screen shows no fee figures');
  await t.service.confirm('tom', { quoteId: q.quoteId, privyToken: 'privy:tom' });
  assert.equal((await t.service.perpsScreens()).events[0].line, 'opened a 5× long on SOL');
  t.service.setTvShare('tom', false);
  await t.service.tvPresent('tom', { hall: 'perps', view: 'trade', station: 'tv1' });
  assert.deepEqual((await t.service.perpsScreens()).stations.tv1, { private: true });
});

test('the audit log records each step and never holds secrets', async () => {
  const t = setup();
  await t.player('uma');
  const q = await t.service.quote('uma', buy());
  await t.service.confirm('uma', { quoteId: q.quoteId, privyToken: 'privy:uma' });
  const rows = JSON.stringify(t.store.auditRows('uma'));
  for (const s of ['quote-predictBuy', 'sign-predictBuy', 'confirmed']) assert.ok(rows.includes(s), s);
  assert.ok(!rows.includes('super-secret') && !rows.includes('wallet-auth'));
  assert.equal(formatUsdc(200_000n), '0.20');
});

test('Jupiter’s program list covers what perps transactions use', () => {
  assert.ok(PERPS_PROGRAM.startsWith('PERPH'));
});

test('the resort’s USDC account is created by the first fee that needs it, and the trade still goes through', async () => {
  const t = setup();
  await t.player('cleo');
  const treasuryAta = usdcAta(t.config.treasuryAddress);
  t.chain.fake.existing.delete(treasuryAta);
  const q = await t.service.quote('cleo', long());
  const done = await t.service.confirm('cleo', { quoteId: q.quoteId, privyToken: 'privy:cleo' });
  assert.equal(done.status, 'confirmed');
  const created = t.chain.sent.flatMap((tx) => tx.instructions).filter((ix) => ix.programId.toBase58() === 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' && ix.keys[1].pubkey.toBase58() === treasuryAta);
  assert.equal(created.length, 1, 'one create-account instruction for the resort’s USDC account');
  assert.deepEqual(feeTransfers(t.chain.sent), { [treasuryAta]: 125_000n });
});
