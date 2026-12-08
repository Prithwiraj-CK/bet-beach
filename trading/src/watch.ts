import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { newPool, price, swap, type Pool } from './watch-math.js';
import { RateLimiter } from './ratelimit.js';
import { TradingError } from './service.js';

/**
 * Watch-party markets, with demo money only.
 *
 * A host (the game owner) opens a short question while an event is on the big screen ("Goal in the next 5
 * minutes?"). Everyone watching backs YES or NO from their demo balance. The price comes from a pm-AMM curve
 * (see watch-math.ts), so it moves faster as the deadline nears. The host settles it with YES, NO or VOID
 * (everyone's money back). Nothing here touches real money or a wallet: it uses the same demo cash as the demo desk.
 */
export const WATCH = {
  /** What the house puts behind each question, per side, in demo micro-USDC. */
  depthMicro: 300_000_000,
  minMinutes: 1, maxMinutes: 30, defaultMinutes: 5,
  minStakeUsd: 1, maxStakeUsd: 50, maxPerMarketUsd: 250,
  /** A question left unsettled this long after its deadline is voided and everyone is paid back. */
  autoVoidMs: 30 * 60_000,
} as const;

export interface Ledger { cash(userId: string): number; pay(userId: string, micro: number): void; atomic<T>(run: () => T): T }
interface Deps { db: DatabaseSync; ledger: Ledger; now: () => number; hosts: () => string[] }
interface MarketRow { id: string; question: string; event: string | null; created_by: string; opens_at: number; closes_at: number; status: 'open' | 'resolved' | 'void'; outcome: string | null; pool: string; resolved_at: number | null }
interface PosRow { market_id: string; user_id: string; yes: number; no: number; spent: number; sold: number; payout: number | null }

const clean = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export class WatchParty {
  private rate = new RateLimiter();
  constructor(private readonly d: Deps) {
    d.db.exec(`
      CREATE TABLE IF NOT EXISTS watch_markets (id TEXT PRIMARY KEY, question TEXT NOT NULL, event TEXT, created_by TEXT NOT NULL, opens_at INTEGER NOT NULL,
        closes_at INTEGER NOT NULL, status TEXT NOT NULL, outcome TEXT, pool TEXT NOT NULL, resolved_at INTEGER);
      CREATE TABLE IF NOT EXISTS watch_positions (market_id TEXT NOT NULL, user_id TEXT NOT NULL, yes INTEGER NOT NULL DEFAULT 0, no INTEGER NOT NULL DEFAULT 0,
        spent INTEGER NOT NULL DEFAULT 0, sold INTEGER NOT NULL DEFAULT 0, payout INTEGER, PRIMARY KEY (market_id, user_id));
    `);
  }

  isHost(userId: string) { return this.d.hosts().includes(userId); }
  private limit(userId: string, bucket: string, max: number) {
    if (!this.rate.allow(`${bucket}:${userId}`, max)) throw new TradingError('Too many requests. Wait a moment and try again.', 429);
  }
  private market(id: unknown): MarketRow {
    const m = typeof id === 'string' ? this.d.db.prepare('SELECT * FROM watch_markets WHERE id = ?').get(id) as unknown as MarketRow | undefined : undefined;
    if (!m) throw new TradingError('That question is not open any more.', 404);
    return m;
  }
  private pos(marketId: string, userId: string): PosRow {
    this.d.db.prepare('INSERT OR IGNORE INTO watch_positions (market_id, user_id) VALUES (?, ?)').run(marketId, userId);
    return this.d.db.prepare('SELECT * FROM watch_positions WHERE market_id = ? AND user_id = ?').get(marketId, userId) as unknown as PosRow;
  }

  /** Everything a screen needs: the open question, the last settled one, and this player's stake in each. */
  view(userId: string) {
    const now = this.d.now();
    const open = this.d.db.prepare("SELECT * FROM watch_markets WHERE status = 'open' ORDER BY opens_at DESC LIMIT 1").get() as unknown as MarketRow | undefined;
    const last = this.d.db.prepare("SELECT * FROM watch_markets WHERE status != 'open' ORDER BY resolved_at DESC LIMIT 1").get() as unknown as MarketRow | undefined;
    const recent = this.d.db.prepare("SELECT question, outcome, status, resolved_at FROM watch_markets WHERE status != 'open' ORDER BY resolved_at DESC LIMIT 5").all() as unknown as { question: string; outcome: string | null; status: string; resolved_at: number }[];
    return {
      now,
      host: this.isHost(userId),
      cashMicro: this.d.ledger.cash(userId),
      market: open ? this.describe(open, userId, now) : null,
      last: last ? this.describe(last, userId, now) : null,
      recent: recent.map((r) => ({ question: r.question, outcome: r.status === 'void' ? 'void' : r.outcome, at: r.resolved_at })),
    };
  }

  private describe(m: MarketRow, userId: string, now: number) {
    const pool = JSON.parse(m.pool) as Pool;
    const p = m.status === 'open' ? price(pool, Math.min(now, m.closes_at)) : m.outcome === 'yes' ? 1 : m.outcome === 'no' ? 0 : price(pool, m.closes_at);
    const crowd = this.d.db.prepare('SELECT COALESCE(SUM(yes > 0), 0) AS yesPlayers, COALESCE(SUM(no > 0), 0) AS noPlayers, COALESCE(SUM(spent - sold), 0) AS staked FROM watch_positions WHERE market_id = ?').get(m.id) as unknown as { yesPlayers: number; noPlayers: number; staked: number };
    const mine = this.d.db.prepare('SELECT * FROM watch_positions WHERE market_id = ? AND user_id = ?').get(m.id, userId) as unknown as PosRow | undefined;
    const live = m.status === 'open' && now < m.closes_at;
    return {
      id: m.id, question: m.question, event: m.event, opensAt: m.opens_at, closesAt: m.closes_at,
      state: m.status === 'open' ? (live ? 'open' : 'closed') : m.status, outcome: m.outcome, resolvedAt: m.resolved_at,
      chance: p, yesPlayers: crowd.yesPlayers, noPlayers: crowd.noPlayers, stakedMicro: crowd.staked,
      mine: mine && (mine.yes > 0 || mine.no > 0 || mine.spent > 0 || mine.payout !== null)
        ? { yesShares: mine.yes, noShares: mine.no, spentMicro: mine.spent, soldMicro: mine.sold, payoutMicro: mine.payout, worthMicro: Math.round(mine.yes * p + mine.no * (1 - p)) }
        : null,
    };
  }

  // ---------- the host ----------

  open(userId: string, body: { question?: unknown; minutes?: unknown; event?: unknown }) {
    if (!this.isHost(userId)) throw new TradingError('Only the host can open a question.', 403);
    this.limit(userId, 'watch-open', 20);
    const question = clean(body?.question, 90);
    if (question.length < 8) throw new TradingError('Write the question, at least 8 characters.');
    const minutes = body?.minutes === undefined || body.minutes === '' ? WATCH.defaultMinutes : Number(body.minutes);
    if (!Number.isFinite(minutes) || minutes < WATCH.minMinutes || minutes > WATCH.maxMinutes) throw new TradingError(`Pick between ${WATCH.minMinutes} and ${WATCH.maxMinutes} minutes.`);
    const now = this.d.now(), end = now + Math.round(minutes * 60_000);
    return this.d.ledger.atomic(() => {
      if (this.d.db.prepare("SELECT 1 FROM watch_markets WHERE status = 'open'").get()) throw new TradingError('Settle the open question first.', 409);
      const id = randomUUID().replace(/-/g, '').slice(0, 16);
      this.d.db.prepare('INSERT INTO watch_markets (id, question, event, created_by, opens_at, closes_at, status, pool) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, question, clean(body?.event, 60) || null, userId, now, end, 'open', JSON.stringify(newPool(WATCH.depthMicro, now, end)));
      return this.view(userId);
    });
  }

  resolve(userId: string, body: { id?: unknown; outcome?: unknown }) {
    if (!this.isHost(userId)) throw new TradingError('Only the host can settle a question.', 403);
    this.limit(userId, 'watch-resolve', 30);
    const outcome = body?.outcome;
    if (outcome !== 'yes' && outcome !== 'no' && outcome !== 'void') throw new TradingError('Settle it as YES, NO or VOID.');
    this.d.ledger.atomic(() => this.settle(this.market(body?.id), outcome));
    return this.view(userId);
  }

  /** Pays everyone and closes the question. Winning shares pay 1 each; a void gives back what each player has put in. */
  private settle(m: MarketRow, outcome: 'yes' | 'no' | 'void') {
    if (m.status !== 'open') throw new TradingError('That question is already settled.', 409);
    const rows = this.d.db.prepare('SELECT * FROM watch_positions WHERE market_id = ?').all(m.id) as unknown as PosRow[];
    for (const r of rows) {
      const payout = outcome === 'yes' ? r.yes : outcome === 'no' ? r.no : Math.max(0, r.spent - r.sold);
      if (payout > 0) this.d.ledger.pay(r.user_id, payout);
      this.d.db.prepare('UPDATE watch_positions SET payout = ? WHERE market_id = ? AND user_id = ?').run(payout, m.id, r.user_id);
    }
    this.d.db.prepare('UPDATE watch_markets SET status = ?, outcome = ?, resolved_at = ? WHERE id = ?').run(outcome === 'void' ? 'void' : 'resolved', outcome === 'void' ? null : outcome, this.d.now(), m.id);
  }

  /** A question the host walked away from is voided, so nobody's money stays stuck. */
  tick() {
    const stale = this.d.db.prepare("SELECT * FROM watch_markets WHERE status = 'open' AND closes_at < ?").all(this.d.now() - WATCH.autoVoidMs) as unknown as MarketRow[];
    for (const m of stale) this.d.ledger.atomic(() => this.settle(m, 'void'));
  }

  // ---------- the players ----------

  buy(userId: string, body: { id?: unknown; side?: unknown; usdc?: unknown }) {
    this.limit(userId, 'watch-trade', 40);
    if (body?.side !== 'yes' && body?.side !== 'no') throw new TradingError('Pick YES or NO.');
    const usd = Number(body.usdc);
    if (!Number.isFinite(usd) || usd < WATCH.minStakeUsd) throw new TradingError(`The smallest stake is ${WATCH.minStakeUsd} demo USDC.`);
    if (usd > WATCH.maxStakeUsd) throw new TradingError(`The most for one bet is ${WATCH.maxStakeUsd} demo USDC.`);
    const stake = Math.round(usd * 1e6), side = body.side;
    this.d.ledger.atomic(() => {
      const m = this.market(body.id), now = this.d.now();
      if (m.status !== 'open' || now >= m.closes_at) throw new TradingError('Betting on this question has closed.', 409);
      const p = this.pos(m.id, userId);
      if (p.spent - p.sold + stake > WATCH.maxPerMarketUsd * 1e6) throw new TradingError(`You can put in at most ${WATCH.maxPerMarketUsd} demo USDC on one question.`);
      if (stake > this.d.ledger.cash(userId)) throw new TradingError('Not enough demo cash. Open the Perps or Predictions desk to start again with $1,000.');
      const { out, pool } = swap(JSON.parse(m.pool) as Pool, side === 'yes' ? 'usdcToYes' : 'usdcToNo', stake, now);
      if (out <= 0) throw new TradingError('That bet did not fill. Try again.');
      this.d.ledger.pay(userId, -stake);
      this.d.db.prepare('UPDATE watch_markets SET pool = ? WHERE id = ?').run(JSON.stringify(pool), m.id);
      this.d.db.prepare(`UPDATE watch_positions SET ${side} = ${side} + ?, spent = spent + ? WHERE market_id = ? AND user_id = ?`).run(out, stake, m.id, userId);
    });
    return this.view(userId);
  }

  /** Cash out all of one side at the price now. */
  sell(userId: string, body: { id?: unknown; side?: unknown }) {
    this.limit(userId, 'watch-trade', 40);
    if (body?.side !== 'yes' && body?.side !== 'no') throw new TradingError('Pick YES or NO.');
    const side = body.side;
    this.d.ledger.atomic(() => {
      const m = this.market(body.id), now = this.d.now();
      if (m.status !== 'open' || now >= m.closes_at) throw new TradingError('Betting on this question has closed.', 409);
      const p = this.pos(m.id, userId), shares = side === 'yes' ? p.yes : p.no;
      if (shares <= 0) throw new TradingError(`You hold no ${side.toUpperCase()} here.`);
      const { out, pool } = swap(JSON.parse(m.pool) as Pool, side === 'yes' ? 'yesToUsdc' : 'noToUsdc', shares, now);
      this.d.ledger.pay(userId, out);
      this.d.db.prepare('UPDATE watch_markets SET pool = ? WHERE id = ?').run(JSON.stringify(pool), m.id);
      this.d.db.prepare(`UPDATE watch_positions SET ${side} = 0, sold = sold + ? WHERE market_id = ? AND user_id = ?`).run(out, m.id, userId);
    });
    return this.view(userId);
  }
}
