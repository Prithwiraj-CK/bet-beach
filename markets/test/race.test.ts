import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, PublicKey } from '@solana/web3.js';
import { BN } from '../src/sdk.js';
import { MarketsService, RACE_COVER } from '../src/service.js';
import { Store } from '../src/store.js';
import type { MarketsConfig } from '../src/config.js';
import { POOL_RACE, RACE_SWIMMERS, lanePoint } from '../../shared/src/race.js';
import { advance, propose, type MarketRecord, type Windows } from '../src/logic.js';
import { drandRound, drandTime, drawRace, DRAND, fetchBeacon, fingerprint, formChance, NO_BEACON, poolTaken, RACE, raceOver, raceQuestion, raceSeed, raceStart, raceView, runRace, specRun } from '../src/race.js';

const END = 1_000_000_000_000;

test('a race is fixed by its seed and finishes only after the market has closed', () => {
  for (let i = 0; i < 300; i++) {
    const r = runRace('coral', 'finn', 'seed-' + i);
    assert.deepEqual(r, runRace('coral', 'finn', 'seed-' + i));
    for (const t of r.times) assert.ok(raceStart(END) + t * 1000 > END + 5000, `finished before the market closed: ${t}`);
    for (const track of r.tracks) assert.equal(track.at(-1), POOL_RACE.distance);
    assert.equal(r.winner, r.times[0] < r.times[1] ? 'yes' : r.times[0] > r.times[1] ? 'no' : r.winner);
  }
});

test('every draw is worth betting on, and the form odds match how races actually go', () => {
  for (let i = 0; i < 40; i++) {
    const d = drawRace();
    assert.ok(d.formA >= 20 && d.formA <= 80, String(d.formA));
    assert.notEqual(d.a, d.b);
    assert.ok(Buffer.byteLength(raceQuestion(d), 'utf8') <= 64, raceQuestion(d));
    assert.equal(d.commit, fingerprint(d.seed));
  }
  let wins = 0;
  const N = 3000;
  for (let i = 0; i < N; i++) if (runRace('coral', 'finn', 'fresh-' + i).winner === 'yes') wins++;
  assert.ok(Math.abs((wins / N) * 100 - formChance('coral', 'finn')) < 5);
  assert.ok(RACE_SWIMMERS.length >= 2);
});

test('nothing about the future, and no seed, is shown before both swimmers finish', () => {
  const spec = drawRace();
  const run = runRace(spec.a, spec.b, spec.seed);
  for (const now of [END - 300_000, raceStart(END), raceStart(END) + 20_000, END]) {
    const v = raceView(spec, END, now);
    assert.equal(v.seed, null);
    assert.equal(v.winner, null);
    assert.deepEqual(v.times, [null, null]);
    const seen = Math.max(0, Math.floor((now - raceStart(END)) / 500)) + 1;
    assert.equal(v.tracks[0].length, seen);
    assert.ok(!JSON.stringify(v).includes(spec.seed));
  }
  const done = raceView(spec, END, raceOver(END, run));
  assert.equal(done.seed, spec.seed);
  assert.equal(done.winner, run.winner);
  assert.equal(done.over, true);
});

test('only the finished race settles it: nobody can report or vote a pool race', () => {
  const W: Windows = { proposeMs: 60_000, disputeMs: 60_000, voteMs: 60_000 };
  const m: MarketRecord = {
    id: 'r', vault: 'V', market: 'M', kind: 'race', question: 'Pool race?', creator: 'house:race', createdAt: END - 500_000,
    commitEnd: END - 360_000, marketEnd: END, phase: 'trading', proposed: null, disputeUntil: null, disputedBy: null,
    disputeReason: null, voteUntil: null, outcome: null, price: null,
  };
  assert.throws(() => propose(m, 'house:race', 'yes', END + 1, W), /settle themselves/);
  advance(m, [], END + 5 * W.proposeMs, W);
  assert.equal(m.phase, 'awaiting');
  advance(m, [], END + 90_000, W, undefined, 'no');
  assert.equal(m.phase, 'decided');
  assert.equal(m.outcome, 'no');
});

test('a finished race stays up until it has paid out and been read, but cannot hold the pool for long', () => {
  const waiting = { phase: 'awaiting' as const, outcome: null, closedAt: null };
  assert.ok(poolTaken(waiting, END, END - 1000), 'still swimming');
  assert.ok(poolTaken(waiting, END, END + 15_000), 'waiting for the payout');
  const paid = { phase: 'closed' as const, outcome: 'no' as const, closedAt: END + 27_000 };
  assert.ok(poolTaken(paid, END, END + 27_000 + RACE.showResultMs - 1), 'result on show');
  assert.ok(!poolTaken(paid, END, END + 27_000 + RACE.showResultMs), 'then the next race');
  assert.ok(!poolTaken(waiting, END, END + RACE.maxResultMs), 'a stuck payout');
  assert.ok(!poolTaken({ phase: 'refunding', outcome: null, closedAt: null }, END, END - 1000), 'called off');
  assert.ok(!poolTaken({ phase: 'closed', outcome: 'void', closedAt: END - 5000 }, END, END - 1000), 'refunded');
});

test('lanes run out and back', () => {
  assert.equal(lanePoint(0, 0).x, POOL_RACE.startX);
  assert.equal(lanePoint(0, POOL_RACE.length).x, POOL_RACE.turnX);
  assert.equal(lanePoint(1, POOL_RACE.distance).x, POOL_RACE.startX);
  assert.ok(RACE.tradingMinutes >= 6);
});

/** A markets service on a pretend chain: enough to open a race and bet on it. */
const FAKE_BEACON = 'ab'.repeat(32);
function pool(shared = false, beacon: (round: number) => Promise<string | null> = async () => FAKE_BEACON, realRace?: () => boolean) {
  let now = Date.UTC(2026, 11, 4, 12);
  const keys = new Map<string, Keypair>(), staked: { side: string; usdc: number }[] = [];
  const v: any = { yesTotal: new BN(0), noTotal: new BN(0), minTotal: new BN(2_000_000), launched: false, settled: false, voided: false };
  const chain: any = {
    balances: async () => ({ sol: 1, usdc: 500 }), sendSol: async () => 'sol',
    createBetVault: async () => { v.commitEndTs = new BN(now / 1000 + 90); v.marketEndTs = new BN(now / 1000 + 450); return { betVaultPda: Keypair.generate().publicKey.toBase58(), signature: 'create' }; },
    vaults: async (list: PublicKey[]) => list.map(() => v), markets: async () => [],
    betCommit: async (_k: unknown, _v: unknown, side: 'yes' | 'no', usdc: number) => { staked.push({ side, usdc }); const field = side + 'Total'; v[field] = v[field].add(new BN(usdc * 1e6)); return 'bet'; },
  };
  const store = new Store(null);
  const cfg = { masterSecret: '1'.repeat(64), voidGraceSecs: 7200, proposeMinutes: 1, disputeMinutes: 1, voteMinutes: 1 } as MarketsConfig;
  const wallet = (k: string) => { if (!keys.has(k)) keys.set(k, Keypair.generate()); return keys.get(k)!; };
  const service = new MarketsService({ config: () => cfg, store, chain, pyth: {} as any, now: () => now, beacon, ...(realRace ? { realRace } : {}), ...(shared ? { sharedWallet: { wallet, ensureFunded: async () => {} } } : {}) });
  store.seen('game:ana', 'ana');
  return { service, store, staked, chain, wait: (ms: number) => { now += ms; } };
}

test('a race opens only while someone is at the pool, is covered, and stays out of the hall', async () => {
  const f = pool();
  await f.service.tick();
  assert.equal((await f.service.race('game:ana')).race, null);
  await f.service.race('game:ana', true);
  await f.service.tick();
  const seen = await f.service.race('game:ana', true);
  assert.ok(seen.race && seen.market);
  assert.equal(f.staked.reduce((n, s) => n + s.usdc, 0), RACE_COVER.total);
  assert.equal(seen.market!.stakes.people, 0);
  assert.deepEqual(await f.service.list('game:ana'), []);
  assert.deepEqual(f.service.feed(0), []);
  await f.service.raceStake('game:ana', { requestId: 'race-bet-0001', id: seen.market!.id, side: 'yes', usdc: 5 });
  const after = await f.service.race('game:ana');
  assert.equal(after.market!.my.side, 'yes');
  assert.equal(after.market!.stakes.people, 1);
  await f.service.tick();
  assert.equal(f.staked.length, 3, 'one race at a time');
  await assert.rejects(() => f.service.raceStake('game:ana', { requestId: 'race-bet-0002', id: 'nope', side: 'yes', usdc: 5 }), /not found/);
});

test('a market that missed its launch window gives the stakes back instead of retrying for ever', async () => {
  const f = pool();
  let attempts = 0;
  f.chain.launch = async () => { attempts++; throw new Error('fetch failed'); };
  f.chain.position = async () => null;
  await f.service.race('game:ana', true);
  await f.service.tick();
  const id = f.store.lastMarketBy('house:race')!.id;
  f.wait(95_000);
  await f.service.tick();
  assert.equal(attempts, 1);
  assert.equal(f.store.lastMarketBy('house:race')!.phase, 'betting', 'still worth another try');
  f.wait(70_000);
  await f.service.tick();
  const done = f.store.lastMarketBy('house:race')!;
  assert.deepEqual([done.id, done.phase, done.outcome, attempts], [id, 'closed', 'void', 1]);
});

test('a service holding the shared mainnet wallet never runs a race', async () => {
  const f = pool(true);
  await assert.rejects(() => f.service.race('game:ana', true), /test money only/);
  await assert.rejects(() => f.service.raceStake('game:ana', { requestId: 'race-bet-0003', id: 'x', side: 'yes', usdc: 5 }), /test money only/);
  await f.service.tick();
  assert.equal(f.staked.length, 0);
  assert.equal(f.store.lastMarketBy('house:race'), null);
});


// ---- the public random number that finishes every race's seed ----

test('a race with a drand round has no result until the beacon exists, and the server seed alone cannot predict it', () => {
  const spec = { ...drawRace(), round: 5 };
  assert.equal(raceSeed(spec), null);
  assert.equal(specRun(spec), null);
  const pending = raceView(spec, END, raceStart(END) + 30_000);
  assert.deepEqual([pending.winner, pending.seed, pending.beacon, pending.over, pending.tracks[0].length], [null, null, null, false, 1]);
  assert.ok(!JSON.stringify(pending).includes(spec.seed));
  const legacy = drawRace();
  assert.equal(raceSeed(legacy), legacy.seed, 'older races run from the seed alone');
  const winners = new Set<string>();
  for (let i = 0; i < 60; i++) winners.add(specRun({ ...spec, beacon: i.toString(16).padStart(64, '0') })!.winner);
  assert.equal(winners.size, 2, 'the same server seed gives either winner depending on the beacon');
  const a = specRun({ ...spec, beacon: FAKE_BEACON })!, b = specRun({ ...spec, beacon: FAKE_BEACON })!;
  assert.deepEqual(a, b);
});

test('once the beacon is there and the race is over, the seed and the beacon are shown so anyone can re-run it', () => {
  const spec = { ...drawRace(), round: 7, beacon: FAKE_BEACON };
  const run = specRun(spec)!;
  const during = raceView(spec, END, raceStart(END) + 5_000);
  assert.equal(during.beacon, null);
  assert.equal(during.seed, null);
  const done = raceView(spec, END, raceOver(END, run));
  assert.deepEqual([done.seed, done.beacon, done.round, done.winner], [spec.seed, FAKE_BEACON, 7, run.winner]);
  assert.equal(raceView({ ...spec, beacon: NO_BEACON }, END, raceOver(END, specRun({ ...spec, beacon: NO_BEACON })!)).beacon, null);
});

test('drand rounds line up with their publication time', () => {
  for (const ms of [1_700_000_000_000, 1_800_123_456_789, DRAND.genesis * 1000 + 1]) {
    const r = drandRound(ms);
    assert.ok(drandTime(r) >= ms && drandTime(r) < ms + DRAND.period * 1000, String(ms));
  }
  assert.equal(drandTime(1), DRAND.genesis * 1000);
});

test('a beacon is accepted only when both relays agree on the right round', async () => {
  const good = (round: number, randomness = FAKE_BEACON) => ({ ok: true, json: async () => ({ round, randomness }) }) as any;
  assert.equal(await fetchBeacon(9, (async () => good(9)) as any), FAKE_BEACON);
  let n = 0;
  assert.equal(await fetchBeacon(9, (async () => good(9, (n++ % 2 ? 'cd' : 'ab').repeat(32))) as any), null, 'relays disagree');
  assert.equal(await fetchBeacon(9, (async () => good(8)) as any), null, 'wrong round');
  assert.equal(await fetchBeacon(9, (async () => ({ ok: false })) as any), null, 'not published yet');
  assert.equal(await fetchBeacon(9, (async () => { throw new Error('offline'); }) as any), null);
  assert.equal(await fetchBeacon(9, (async () => good(9, 'xyz')) as any), null, 'not a 32-byte value');
  let calls = 0;
  assert.equal(await fetchBeacon(9, (async () => (calls++ ? good(9) : { ok: false })) as any), null, 'one relay missing');
});

const launches = (f: ReturnType<typeof pool>) => { f.chain.launch = async () => ({ marketPda: Keypair.generate().publicKey.toBase58(), signature: 'launch' }); };
const T0 = Date.UTC(2026, 11, 4, 12);

test('a new race is tied to the round published as it starts, and its beacon is fetched only then', async () => {
  const asked: number[] = [];
  const f = pool(false, async (round) => { asked.push(round); return FAKE_BEACON; });
  launches(f);
  await f.service.race('game:ana', true);
  await f.service.tick();
  const row = f.store.lastMarketBy('house:race')!;
  assert.equal(row.marketEnd, T0 + 450_000);
  assert.equal(row.race!.round, drandRound(raceStart(row.marketEnd)));
  f.wait(95_000);
  await f.service.tick();
  f.wait(205_000);
  await f.service.tick();
  assert.deepEqual(asked, [], 'nothing is asked while bets are open');
  assert.equal(f.store.lastMarketBy('house:race')!.race!.beacon, undefined);
  f.wait(116_000);
  await f.service.tick();
  assert.deepEqual(asked, [row.race!.round]);
  const started = f.store.lastMarketBy('house:race')!.race!;
  assert.equal(started.beacon, FAKE_BEACON);
  assert.ok(specRun(started));
});

test('a test race that cannot get its beacon in time goes ahead from the resort seed and says so', async () => {
  const f = pool(false, async () => null);
  launches(f);
  await f.service.race('game:ana', true);
  await f.service.tick();
  const id = f.store.lastMarketBy('house:race')!.id;
  f.wait(95_000);
  await f.service.tick();
  f.wait(330_000);
  await f.service.tick();
  assert.equal(f.store.lastMarketBy('house:race')!.race!.beacon, undefined, 'still within the wait');
  f.wait(11_000);
  await f.service.tick();
  const row = f.store.lastMarketBy('house:race')!;
  assert.equal(row.id, id);
  assert.deepEqual([row.race!.beacon, row.race!.fallback], [NO_BEACON, true]);
  assert.ok(specRun(row.race!), 'the race now has a result');
});

test('a real-money race never falls back: with no beacon it is called off', async () => {
  const f = pool(true, async () => null);
  const spec = { ...drawRace(), round: 11 };
  f.store.saveMarket({
    id: 'real1', vault: Keypair.generate().publicKey.toBase58(), market: Keypair.generate().publicKey.toBase58(), kind: 'race', question: raceQuestion(spec), creator: 'house:race', createdAt: T0 - 450_000,
    commitEnd: T0 - 1, marketEnd: T0 + 100_000, phase: 'trading', proposed: null, disputeUntil: null, disputedBy: null, disputeReason: null,
    voteUntil: null, outcome: null, price: null, race: spec, closedAt: null,
  } as any);
  f.wait(95_000);
  await f.service.tick();
  assert.equal(f.store.market('real1')!.race!.beacon, undefined, 'no fallback seed is ever written');
  assert.equal(f.store.market('real1')!.outcome, null, 'the market is still open');
  f.wait(30_000);
  await f.service.tick();
  const row = f.store.market('real1')!;
  assert.deepEqual([row.race!.beacon, row.race!.fallback, row.outcome], [undefined, undefined, 'void']);
});

test('a real-money race runs only while its switch is on, and has no house cover', async () => {
  let on = false;
  const f = pool(true, undefined, () => on);
  await assert.rejects(() => f.service.race('game:ana', true), /test money only/);
  on = true;
  await f.service.race('game:ana', true);
  await f.service.tick();
  const seen = await f.service.race('game:ana', true);
  assert.ok(seen.race && seen.market, 'the race opens');
  assert.equal(f.staked.length, 0, 'the resort puts no money of its own on a real race');
  assert.deepEqual(await f.service.list('game:ana'), [], 'and it stays out of the hall');
  on = false;
  await assert.rejects(() => f.service.race('game:ana', true), /test money only/);
  await f.service.tick();
  assert.equal(f.store.lastMarketBy('house:race')!.id, seen.race!.id, 'no new race opens once the switch is off');
});
