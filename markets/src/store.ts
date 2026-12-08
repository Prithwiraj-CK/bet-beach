import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { MarketRecord, Outcome, Phase } from './logic.js';

/**
 * Local state in SQLite under `.tools/markets` (outside git): the markets the resort created, who
 * staked or traded through it, votes and the activity feed. Money itself lives on
 * chain; this holds no keys.
 */
export interface Stake { who: string; side: 'yes' | 'no'; usdc: number; sig: string; at: number }
/** `kind` is 'info' for news, 'win' when someone was paid more than they put in (`who` is their name). */
export interface Activity { id: number; at: number; market_id: string | null; text: string; kind: string; who: string | null; usdc: number | null }
export interface Payout { market_id: string; who: string; kind: string; usdc: number; at: number }
export interface Player { key: string; name: string; last_faucet: number | null }
export interface MarketRow extends MarketRecord { closedAt: number | null }

export class Store {
  readonly db: DatabaseSync;

  constructor(dataDir: string | null) {
    if (dataDir) mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(dataDir ? path.join(dataDir, 'markets.sqlite') : ':memory:');
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS markets (
        id TEXT PRIMARY KEY, vault TEXT NOT NULL, market TEXT, kind TEXT NOT NULL, question TEXT NOT NULL,
        creator TEXT NOT NULL, created_at INTEGER NOT NULL, commit_end INTEGER NOT NULL, market_end INTEGER NOT NULL,
        phase TEXT NOT NULL, proposed TEXT, dispute_until INTEGER, disputed_by TEXT, dispute_reason TEXT,
        vote_until INTEGER, outcome TEXT, price TEXT, closed_at INTEGER);
      CREATE TABLE IF NOT EXISTS stakes (market_id TEXT NOT NULL, who TEXT NOT NULL, side TEXT NOT NULL, usdc REAL NOT NULL, sig TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS trades (market_id TEXT NOT NULL, who TEXT NOT NULL, direction TEXT NOT NULL, usdc REAL NOT NULL, received REAL NOT NULL, sig TEXT NOT NULL, at INTEGER NOT NULL, fee REAL NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS payouts (market_id TEXT NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, usdc REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (market_id, who, kind));
      CREATE TABLE IF NOT EXISTS votes (market_id TEXT NOT NULL, who TEXT NOT NULL, choice TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (market_id, who));
      CREATE TABLE IF NOT EXISTS claims (market_id TEXT NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, sig TEXT, at INTEGER NOT NULL, PRIMARY KEY (market_id, who, kind));
      CREATE TABLE IF NOT EXISTS players (key TEXT PRIMARY KEY, name TEXT NOT NULL, last_faucet INTEGER);
      CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, market_id TEXT, text TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'info', who TEXT, usdc REAL);
      CREATE TABLE IF NOT EXISTS usdc_grants (key TEXT NOT NULL, usdc REAL NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sol_grants (key TEXT NOT NULL, sol REAL NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS lp_ledger (market_id TEXT NOT NULL, who TEXT NOT NULL, kind TEXT NOT NULL, usdc REAL NOT NULL, leftover REAL NOT NULL, shares TEXT, sig TEXT, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS requests (who TEXT NOT NULL, request_id TEXT NOT NULL, result TEXT, at INTEGER NOT NULL, PRIMARY KEY (who, request_id));
    `);
    // Added for pool races; databases made before them gain the column here.
    if (!this.db.prepare('PRAGMA table_info(markets)').all().some((c) => (c as { name: string }).name === 'race')) this.db.exec('ALTER TABLE markets ADD COLUMN race TEXT');
    // Databases made before the arena lack these columns.
    const add = (table: string, column: string, type: string) => {
      const has = (this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column);
      if (!has) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    };
    add('trades', 'fee', 'REAL NOT NULL DEFAULT 0');
    add('activity', 'kind', "TEXT NOT NULL DEFAULT 'info'");
    add('activity', 'who', 'TEXT');
    add('activity', 'usdc', 'REAL');
  }

  saveMarket(m: MarketRow) {
    this.db.prepare(`INSERT INTO markets (id, vault, market, kind, question, creator, created_at, commit_end, market_end, phase, proposed,
      dispute_until, disputed_by, dispute_reason, vote_until, outcome, price, closed_at, race)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET market=excluded.market, phase=excluded.phase, proposed=excluded.proposed, dispute_until=excluded.dispute_until,
      disputed_by=excluded.disputed_by, dispute_reason=excluded.dispute_reason, vote_until=excluded.vote_until, outcome=excluded.outcome,
      market_end=excluded.market_end, price=excluded.price, closed_at=excluded.closed_at, race=excluded.race`).run(
      m.id, m.vault, m.market, m.kind, m.question, m.creator, m.createdAt, m.commitEnd, m.marketEnd, m.phase, m.proposed,
      m.disputeUntil, m.disputedBy, m.disputeReason, m.voteUntil, m.outcome, m.price ? JSON.stringify(m.price) : null, m.closedAt, m.race ? JSON.stringify(m.race) : null);
  }

  private toMarket(r: any): MarketRow {
    return {
      id: r.id, vault: r.vault, market: r.market, kind: r.kind, question: r.question, creator: r.creator, createdAt: r.created_at,
      commitEnd: r.commit_end, marketEnd: r.market_end, phase: r.phase as Phase, proposed: r.proposed as Outcome | null,
      disputeUntil: r.dispute_until, disputedBy: r.disputed_by, disputeReason: r.dispute_reason, voteUntil: r.vote_until,
      outcome: r.outcome as Outcome | null, price: r.price ? JSON.parse(r.price) : null, race: r.race ? JSON.parse(r.race) : null, closedAt: r.closed_at,
    };
  }

  market(id: string): MarketRow | null { const r = this.db.prepare('SELECT * FROM markets WHERE id = ?').get(id); return r ? this.toMarket(r) : null; }
  openMarkets(): MarketRow[] { return this.db.prepare("SELECT * FROM markets WHERE phase != 'closed' ORDER BY created_at DESC").all().map((r) => this.toMarket(r)); }
  /** The hall's questions. Pool races are left out so a night of racing never pushes them off the list. */
  recentMarkets(limit = 40, without = ''): MarketRow[] { return this.db.prepare("SELECT * FROM markets WHERE kind != 'race' AND creator != ? ORDER BY created_at DESC LIMIT ?").all(without, limit).map((r) => this.toMarket(r)); }
  marketsBy(creator: string, limit: number): MarketRow[] { return this.db.prepare('SELECT * FROM markets WHERE creator = ? ORDER BY created_at DESC LIMIT ?').all(creator, limit).map((r) => this.toMarket(r)); }
  lastMarketBy(creator: string): MarketRow | null { const r = this.db.prepare('SELECT * FROM markets WHERE creator = ? ORDER BY created_at DESC LIMIT 1').get(creator); return r ? this.toMarket(r) : null; }

  addStake(marketId: string, s: Stake) { this.db.prepare('INSERT INTO stakes VALUES (?, ?, ?, ?, ?, ?)').run(marketId, s.who, s.side, s.usdc, s.sig, s.at); }
  stakes(marketId: string): Stake[] { return this.db.prepare('SELECT who, side, usdc, sig, at FROM stakes WHERE market_id = ? ORDER BY at').all(marketId) as unknown as Stake[]; }
  addTrade(marketId: string, who: string, direction: string, usdc: number, received: number, sig: string, at: number, fee = 0) {
    this.db.prepare('INSERT INTO trades (market_id, who, direction, usdc, received, sig, at, fee) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(marketId, who, direction, usdc, received, sig, at, fee);
  }
  trades(marketId: string): { who: string; direction: string; usdc: number; received: number }[] {
    return this.db.prepare('SELECT who, direction, usdc, received FROM trades WHERE market_id = ?').all(marketId) as unknown as { who: string; direction: string; usdc: number; received: number }[];
  }

  addPayout(p: Payout) { this.db.prepare('INSERT OR IGNORE INTO payouts VALUES (?, ?, ?, ?, ?)').run(p.market_id, p.who, p.kind, p.usdc, p.at); }
  payouts(marketId: string): Payout[] { return this.db.prepare('SELECT * FROM payouts WHERE market_id = ?').all(marketId) as unknown as Payout[]; }
  closedMarkets(): MarketRow[] { return this.db.prepare("SELECT * FROM markets WHERE phase = 'closed' ORDER BY closed_at").all().map((r) => this.toMarket(r)); }

  /** Totals for the public numbers page: everything here happened on Solana devnet. */
  totals() {
    const one = (sql: string) => this.db.prepare(sql).get() as Record<string, number | null>;
    // The resort's own wallets ('house', 'house:arena', 'house:race') are not players.
    const stakes = one("SELECT COUNT(*) AS n, COALESCE(SUM(usdc), 0) AS usdc, COUNT(DISTINCT who) AS people FROM stakes WHERE who NOT LIKE 'house%'");
    const trades = one("SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN direction LIKE 'usdcTo%' THEN usdc ELSE received END), 0) AS usdc, COALESCE(SUM(fee), 0) AS fee, COUNT(DISTINCT who) AS people FROM trades WHERE who NOT LIKE 'house%'");
    const payouts = one("SELECT COUNT(*) AS n, COALESCE(SUM(usdc), 0) AS usdc FROM payouts WHERE who NOT LIKE 'house%' AND kind != 'fee'");
    const arenaFees = one("SELECT COUNT(*) AS n, COALESCE(-SUM(usdc), 0) AS usdc FROM payouts WHERE kind = 'fee'");
    const markets = one("SELECT COUNT(*) AS n, SUM(CASE WHEN market IS NOT NULL THEN 1 ELSE 0 END) AS launched, SUM(CASE WHEN phase = 'closed' THEN 1 ELSE 0 END) AS closed FROM markets");
    const arena = one("SELECT COUNT(*) AS n, SUM(CASE WHEN market IS NOT NULL THEN 1 ELSE 0 END) AS launched, SUM(CASE WHEN outcome IN ('yes', 'no') THEN 1 ELSE 0 END) AS settled FROM markets WHERE creator = 'house:arena'");
    const players = one("SELECT COUNT(*) AS n FROM players WHERE key LIKE 'game:%'");
    const traders = one("SELECT COUNT(DISTINCT who) AS n FROM (SELECT who FROM stakes UNION SELECT who FROM trades) WHERE who NOT LIKE 'house%'");
    const onchain = one("SELECT (SELECT COUNT(*) FROM stakes WHERE sig IS NOT NULL) + (SELECT COUNT(*) FROM trades WHERE sig IS NOT NULL) + (SELECT COUNT(*) FROM claims WHERE sig IS NOT NULL) AS n");
    return {
      players: players.n ?? 0, traders: traders.n ?? 0, markets: markets.n ?? 0, launched: markets.launched ?? 0, closed: markets.closed ?? 0,
      arena: { rounds: arena.n ?? 0, launched: arena.launched ?? 0, settled: arena.settled ?? 0 },
      onchainTx: onchain.n ?? 0,
      stakes: { count: stakes.n ?? 0, usdc: stakes.usdc ?? 0 }, trades: { count: trades.n ?? 0, usdc: trades.usdc ?? 0, fees: trades.fee ?? 0 },
      payouts: { count: payouts.n ?? 0, usdc: payouts.usdc ?? 0 }, arenaFees: { count: arenaFees.n ?? 0, usdc: arenaFees.usdc ?? 0 },
    };
  }
  /** The latest signatures, so anyone can check them on the explorer. */
  recentSignatures(limit = 12): { kind: string; sig: string; at: number; usdc: number | null }[] {
    return this.db.prepare(`SELECT kind, sig, at, usdc FROM (
      SELECT CASE WHEN who = 'house' THEN 'house cover' ELSE 'stake' END AS kind, sig, at, usdc FROM stakes
      UNION ALL SELECT CASE WHEN direction LIKE 'usdcTo%' THEN 'buy' ELSE 'sell' END, sig, at, usdc FROM trades
      UNION ALL SELECT kind, sig, at, NULL FROM claims WHERE sig IS NOT NULL
    ) ORDER BY at DESC LIMIT ?`).all(limit) as unknown as { kind: string; sig: string; at: number; usdc: number | null }[];
  }
  /** The side a player last bought on this market's pm-AMM. */
  bought(marketId: string, who: string): 'yes' | 'no' | null {
    const r = this.db.prepare("SELECT direction FROM trades WHERE market_id = ? AND who = ? AND direction IN ('usdcToYes', 'usdcToNo') ORDER BY at DESC LIMIT 1").get(marketId, who) as { direction: string } | undefined;
    return r ? (r.direction === 'usdcToYes' ? 'yes' : 'no') : null;
  }
  traders(marketId: string): string[] { return (this.db.prepare('SELECT DISTINCT who FROM trades WHERE market_id = ?').all(marketId) as { who: string }[]).map((r) => r.who); }

  /** The Bookie Booth's record: money put in (`deposit`) and money taken out (`withdraw`, with the value of any odd tokens left over). */
  addLp(marketId: string, who: string, kind: 'deposit' | 'withdraw', usdc: number, leftover: number, shares: string | null, sig: string, at: number) {
    this.db.prepare('INSERT INTO lp_ledger VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(marketId, who, kind, usdc, leftover, shares, sig, at);
  }
  lpLedger(): { market_id: string; who: string; kind: 'deposit' | 'withdraw'; usdc: number; leftover: number; at: number }[] {
    return this.db.prepare('SELECT market_id, who, kind, usdc, leftover, at FROM lp_ledger ORDER BY at').all() as any;
  }
  /** Who has ever put liquidity into this market. */
  lpBookies(marketId: string): string[] { return (this.db.prepare("SELECT DISTINCT who FROM lp_ledger WHERE market_id = ? AND kind = 'deposit'").all(marketId) as { who: string }[]).map((r) => r.who); }
  /** Every (market, bookie) pair that has put money in: the positions the board has to value. */
  lpPairs(): { market_id: string; who: string }[] { return this.db.prepare("SELECT DISTINCT market_id, who FROM lp_ledger WHERE kind = 'deposit'").all() as any; }

  vote(marketId: string, who: string, choice: Outcome, at: number) {
    this.db.prepare('INSERT INTO votes VALUES (?, ?, ?, ?) ON CONFLICT(market_id, who) DO UPDATE SET choice = excluded.choice, at = excluded.at').run(marketId, who, choice, at);
  }
  votes(marketId: string): { who: string; choice: Outcome }[] { return this.db.prepare('SELECT who, choice FROM votes WHERE market_id = ?').all(marketId) as unknown as { who: string; choice: Outcome }[]; }

  claimed(marketId: string, who: string, kind: string): boolean { return !!this.db.prepare('SELECT 1 FROM claims WHERE market_id = ? AND who = ? AND kind = ?').get(marketId, who, kind); }
  markClaimed(marketId: string, who: string, kind: string, sig: string | null, at: number) {
    this.db.prepare('INSERT OR IGNORE INTO claims VALUES (?, ?, ?, ?, ?)').run(marketId, who, kind, sig, at);
  }

  player(key: string): Player | null { return (this.db.prepare('SELECT * FROM players WHERE key = ?').get(key) as unknown as Player) ?? null; }
  seen(key: string, name: string) {
    this.db.prepare('INSERT INTO players (key, name) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET name = excluded.name').run(key, name.slice(0, 40));
  }
  /** Free devnet SOL the resort wallet handed out since `since`: all players, and one player. */
  solGranted(since: number, key?: string): number {
    const row = (key
      ? this.db.prepare('SELECT COALESCE(SUM(sol), 0) AS total FROM sol_grants WHERE at > ? AND key = ?').get(since, key)
      : this.db.prepare('SELECT COALESCE(SUM(sol), 0) AS total FROM sol_grants WHERE at > ?').get(since)) as { total: number };
    return row.total;
  }
  /** Test USDC the resort wallet handed out since `since` (when the public faucet could not): all players, or one. */
  usdcGranted(since: number, key?: string): number {
    const row = (key
      ? this.db.prepare('SELECT COALESCE(SUM(usdc), 0) AS total FROM usdc_grants WHERE at > ? AND key = ?').get(since, key)
      : this.db.prepare('SELECT COALESCE(SUM(usdc), 0) AS total FROM usdc_grants WHERE at > ?').get(since)) as { total: number };
    return row.total;
  }
  recordUsdcGrant(key: string, usdc: number, at: number) { this.db.prepare('INSERT INTO usdc_grants VALUES (?, ?, ?)').run(key, usdc, at); }
  recordSolGrant(key: string, sol: number, at: number) { this.db.prepare('INSERT INTO sol_grants VALUES (?, ?, ?)').run(key, sol, at); }
  setFaucet(key: string, at: number) { this.db.prepare('UPDATE players SET last_faucet = ? WHERE key = ?').run(at, key); }
  name(key: string): string { return this.player(key)?.name ?? 'someone'; }


  log(marketId: string | null, text: string, at = Date.now(), extra: { kind?: string; who?: string; usdc?: number } = {}) {
    this.db.prepare('INSERT INTO activity (at, market_id, text, kind, who, usdc) VALUES (?, ?, ?, ?, ?, ?)').run(at, marketId, text.slice(0, 200), extra.kind ?? 'info', extra.who ?? null, extra.usdc ?? null);
  }
  /** The hall's news. The pool tells its own, on its board. */
  activity(after = 0, limit = 30): Activity[] { return this.db.prepare("SELECT * FROM activity WHERE id > ? AND (market_id IS NULL OR market_id NOT IN (SELECT id FROM markets WHERE kind = 'race')) ORDER BY id DESC LIMIT ?").all(after, limit) as unknown as Activity[]; }

  /** Returns the earlier result if this request already ran, so a retried tap never stakes twice. */
  request(who: string, requestId: string): { done: boolean; result: unknown } {
    const r = this.db.prepare('SELECT result FROM requests WHERE who = ? AND request_id = ?').get(who, requestId) as { result: string | null } | undefined;
    if (r) return { done: true, result: r.result ? JSON.parse(r.result) : { pending: true } };
    this.db.prepare('INSERT INTO requests (who, request_id, result, at) VALUES (?, ?, NULL, ?)').run(who, requestId, Date.now());
    return { done: false, result: null };
  }
  finishRequest(who: string, requestId: string, result: unknown) { this.db.prepare('UPDATE requests SET result = ? WHERE who = ? AND request_id = ?').run(JSON.stringify(result), who, requestId); }
  forgetRequest(who: string, requestId: string) { this.db.prepare('DELETE FROM requests WHERE who = ? AND request_id = ?').run(who, requestId); }
}
