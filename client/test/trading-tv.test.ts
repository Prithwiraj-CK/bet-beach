import test from 'node:test';
import assert from 'node:assert/strict';
import { agoText, paintSuiteScreen, screenAt, SUITE_SCREENS } from '../src/game/tradingTVCanvas';
import { GRAND_SUITE, RESORT_ROOMS } from '@afterlife/shared';
import type { PerpsTVState, PredictTVState } from '../src/net/trading';

const NOW = 1_800_000_000_000;
function labels(kind: Parameters<typeof paintSuiteScreen>[0], state: PredictTVState | PerpsTVState | null, error: string | null = null) {
  const out: string[] = [];
  const ctx = new Proxy({ fillText: (v: string) => out.push(v), measureText: (v: string) => ({ width: v.length * 9 }) }, { get: (t, k) => (k in t ? t[k as keyof typeof t] : () => {}), set: () => true }) as unknown as CanvasRenderingContext2D;
  paintSuiteScreen(kind, ctx, { state, error }, NOW, undefined, state?.hall ?? 'predict');
  return out.join('\n');
}
const base = { presenter: null, alsoAtDesk: [], trading: true, events: [{ name: 'Rahul', line: 'staked 20.00 USDC: YES on Nuggets', at: NOW - 3000 }] };
const predict = (over: Partial<PredictTVState> = {}): PredictTVState => ({
  ...base, hall: 'predict',
  markets: [{ eventId: 'E1', title: 'Nuggets vs. 76ers', category: 'sports', volumeUsd: 5000, volume24hUsd: 900, closeTime: null, isLive: true, markets: [{ marketId: 'M1', title: 'Nuggets', yes: 0.72, buyYesUsd: 0.72, buyNoUsd: 0.29 }] }],
  forecast: { eventId: 'B1', title: 'Bitcoin Up/Down (15m)', openTime: NOW - 300_000, closeTime: NOW + 600_000,
    up: { marketId: 'B1-UP', title: 'Up', status: 'open', provider: 'bisonfi', yes: 0.54, buyYesUsd: 0.54, buyNoUsd: 0, sellYesUsd: 0.53, sellNoUsd: 0, closeTime: null, volumeUsd: 0, tradable: true },
    down: { marketId: 'B1-DOWN', title: 'Down', status: 'open', provider: 'bisonfi', yes: 0.47, buyYesUsd: 0.47, buyNoUsd: 0, sellYesUsd: 0.46, sellNoUsd: 0, closeTime: null, volumeUsd: 0, tradable: true } },
  trades: [{ at: NOW - 60_000, marketTitle: 'Over', eventTitle: 'Chelsea vs. Palace', side: 'yes', action: 'bought', usd: 98.59 }],
  ...over,
});
const perps = (over: Partial<PerpsTVState> = {}): PerpsTVState => ({
  ...base, hall: 'perps', events: [{ name: 'Chand', line: 'opened a 5× long on SOL', at: NOW - 4000 }],
  markets: [
    { asset: 'SOL', price: 72.72, change24hPct: -0.78, high24h: 74.15, low24h: 71.86, volume24hUsd: 115_700_000, longUtilizationPct: 10.3, shortUtilizationPct: 59.8, longBorrowRatePct: 0.0015, shortBorrowRatePct: 0.0006, openFeePct: 0.06 },
    { asset: 'BTC', price: 59761, change24hPct: 1.2, high24h: 61428, low24h: 59476, volume24hUsd: 40_600_000, longUtilizationPct: 36.2, shortUtilizationPct: 59.8, longBorrowRatePct: 0.0017, shortBorrowRatePct: 0.0006, openFeePct: 0.06 },
  ],
  jlp: { aumUsd: 672_800_000, aprPct: 20.55, priceUsd: 3.68 },
  topTraders: [{ trader: 'DyU6…Hoex', pnlUsd: 18052, volumeUsd: 45_000_000 }],
  ...over,
});

test('eight screens per hall, four of them trading TVs side by side, each inside its hall and facing into it', () => {
  assert.equal(SUITE_SCREENS.length, 16);
  for (const hall of ['predict', 'perps'] as const) {
    const room = RESORT_ROOMS.find((r) => r.id === hall)!.box;
    const cx = (room.minX + room.maxX) / 2, cz = (room.minZ + room.maxZ) / 2;
    const mine = SUITE_SCREENS.filter((s) => s.hall === hall);
    assert.equal(mine.length, 8);
    // The four TVs share a wall, do not overlap, and TV 1 is leftmost as a player facing them sees it.
    const tvs = mine.filter((s) => s.kind.startsWith('tv'));
    assert.deepEqual(tvs.map((s) => s.kind), ['tv1', 'tv2', 'tv3', 'tv4']);
    for (let i = 1; i < tvs.length; i++) {
      assert.ok(Math.abs(tvs[i].z - tvs[i - 1].z) > tvs[i].width, 'a gap between neighbours');
      // Facing the wall (-normal), a player's right is (cos ry, -sin ry) along (x, z).
      assert.ok((tvs[i].z - tvs[i - 1].z) * -Math.sin(tvs[i].ry) > 0, `${hall} ${tvs[i].kind} is to the right of the one before`);
    }
    for (const s of mine) {
      const alongX = Math.abs(Math.sin(s.ry)) < 0.5, half = s.width / 2;
      assert.ok(s.x - (alongX ? half : 0) > room.minX && s.x + (alongX ? half : 0) < room.maxX, `${hall} ${s.kind}`);
      assert.ok(s.z - (alongX ? 0 : half) > room.minZ && s.z + (alongX ? 0 : half) < room.maxZ, `${hall} ${s.kind}`);
      assert.ok(s.y - s.height / 2 > 0.4 && s.y + s.height / 2 < GRAND_SUITE.height, `${hall} ${s.kind}`);
      assert.ok(Math.sin(s.ry) * (cx - s.x) + Math.cos(s.ry) * (cz - s.z) > 0, `${hall} ${s.kind} faces in`);
    }
  }
  assert.equal(agoText(0, 5_000), 'just now');
  assert.equal(agoText(0, 7_200_000), '2 h ago');
});

test('a TV is offered in front of it as far back as its sofa, in either hall; the boards are not terminals', () => {
  // TV 1 is at the south end of the Prediction Hall and at the north end of the Perps Arena.
  for (const [z, west, east] of [[-6.25, 'tv1', 'tv4'], [-18.75, 'tv2', 'tv3'], [-31.25, 'tv3', 'tv2'], [-43.75, 'tv4', 'tv1']] as const) {
    for (const x of [-50, -44.6]) {
      assert.deepEqual([screenAt(x, z)?.hall, screenAt(x, z)?.kind], ['predict', west]);
      assert.deepEqual([screenAt(-x, z)?.hall, screenAt(-x, z)?.kind], ['perps', east]);
    }
  }
  // Between two TVs the nearer one wins.
  assert.equal(screenAt(-48, -12)?.kind, 'tv1');
  assert.equal(screenAt(-48, -13)?.kind, 'tv2');
  // The odds board, the starter board and the portrait panels only show information.
  for (const [x, z] of [[-39, -53], [-39, 3], [-29, -35.1], [-29, -14.85]]) assert.equal(screenAt(x, z), null, `${x},${z}`);
  for (const [x, z] of [[-31, -25], [-41, -25], [-25, -35.1], [0, -25], [31, -25]]) assert.equal(screenAt(x, z), null, `${x},${z}`);
});

test('Prediction Hall main screen: the live BTC round with its countdown, the desk, trades and trending odds', () => {
  const text = labels('desk', predict());
  for (const v of ['PREDICTION HALL', 'LIVE · Jupiter Prediction', '⚡ BTC · 15 MIN ROUND', 'Will Bitcoin close UP or DOWN?', '10:00', 'UP 54¢', 'DOWN 47¢', 'Nobody is trading right', 'Rahul', 'staked 20.00 USDC: YES on Nuggets', 'Nuggets vs. 76ers', 'Nuggets YES 72%', 'LIVE ON JUPITER'])
    assert.ok(text.includes(v), v);
});

test('before a BTC round opens, the screens count down to it and show no made-up price', () => {
  const r = predict().forecast!;
  const waiting = predict({ forecast: { ...r, openTime: NOW + 2 * 3_600_000, closeTime: NOW + 2 * 3_600_000 + 900_000, up: { ...r.up!, buyYesUsd: 0 }, down: { ...r.down!, buyYesUsd: 0 } } });
  const desk = labels('desk', waiting);
  assert.ok(desk.includes('Next round opens in 2:00:00'));
  assert.ok(!/UP \d+¢/.test(desk));
  const ticker = labels('ticker', waiting);
  assert.ok(ticker.includes('2:00:00') && ticker.includes('price when the round opens') && ticker.includes('—'));
});

test('Prediction Hall: leaderboard, Jupiter’s trade feed and the how-to screen', () => {
  const board = labels('pools', predict({ leaders: [{ name: 'billi', pnlUsd: 12.4, wins: 3, bets: 4 }, { name: 'Rahul', pnlUsd: -5, wins: 0, bets: 1 }] }));
  for (const v of ['LEADERBOARD', 'LIVE · test money', 'billi', '+$12.40', 'won 3 of 4', 'Rahul', '−$5.00']) assert.ok(board.includes(v), v);
  assert.ok(labels('pools', predict({ leaders: [] })).includes('No finished bets yet'));
  const feed = labels('activity', predict());
  for (const v of ['LIVE ON JUPITER', '★ Rahul', 'bought YES', '$98.59', 'Over · Chelsea vs. Palace']) assert.ok(feed.includes(v), v);
  const guide = labels('guide', predict());
  for (const v of ['BET IN UNDER A MINUTE', 'BRING A FRIEND', 'Real USDC on Solana. 18+. You can lose what you stake.']) assert.ok(guide.includes(v), v);
});

test('Perps Arena: live prices and ranges, the pool, top traders and the SOL panel', () => {
  const desk = labels('desk', perps());
  for (const v of ['PERPS ARENA', 'LIVE · Jupiter Perps', 'SOL', '$72.72', '-0.78%', '$59,761', '+1.20%', '$71.86', '$74.15', 'Chand', 'opened a 5× long on SOL', 'SOL LONG', '10.3% used']) assert.ok(desk.includes(v), v);
  assert.ok(desk.includes('ETH') && desk.includes('—'), 'a missing market shows a dash, not a made-up price');
  const pool = labels('pools', perps());
  for (const v of ['LONG vs SHORT', 'LONGS', 'SHORTS', '59.8%', '0.0015%/h', 'JLP pool $672.8M · 20.6% APR']) assert.ok(pool.includes(v), v);
  const top = labels('ticker', perps());
  for (const v of ['TOP TRADERS', 'DyU6…Hoex', '+$18k']) assert.ok(top.includes(v), v);
  const sol = labels('activity', perps());
  for (const v of ['SOL-PERP', '$72.72', '-0.78% 24h', 'Chand']) assert.ok(sol.includes(v), v);
  assert.match(labels('guide', perps()), /TRADE PERPS IN A MINUTE[\s\S]*Leverage cuts both ways/);
});

test('offline, trading off, and screens in use', () => {
  const off = labels('desk', null, 'The trading desk is not running on this server yet.');
  assert.ok(off.includes('OFFLINE') && off.includes('The trading desk is not running on this server yet.'));
  assert.ok(labels('desk', predict({ trading: false })).includes('Real trading is off on this server: browsing only'));
  assert.ok(labels('guide', perps({ trading: false })).includes('Real trading is off on this server: browsing only'));
  const busy = perps({ stations: { pools: { name: 'Alice', line: 'is setting up a trade' }, guide: { private: true } } });
  assert.match(labels('pools', busy), /POOL SCREEN[\s\S]*IN USE[\s\S]*Alice\nis setting up a trade/);
  assert.match(labels('guide', busy), /Private session/);
  assert.ok(!labels('guide', busy).includes('Alice'));
  assert.match(labels('desk', busy), /At other screens: Alice/);
});
