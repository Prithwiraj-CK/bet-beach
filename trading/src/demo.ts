import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ClosedTrade } from './closed.js';
import type { TradingConfig } from './config.js';
import { formatUsdc, parseUsdc, usdcFee } from './fees.js';
import { isPerpAsset, type Jupiter, type PerpAsset, type PerpPosition, type PredictionMarket } from './jupiter.js';
import { RateLimiter } from './ratelimit.js';
import { botMarket, botReport, type BotReason, type BotTrade } from './bot-report.js';
import { clampLeverage, dailyCloses, hitStop, TREND, trendSignal, utcDay, type Side } from './trend.js';
import { TradingError, type QuoteRequest, type QuoteSummary } from './service.js';

/**
 * Demo accounts for the Prediction Hall and Perps Arena: $1,000 of play money, traded at Jupiter's
 * live prices and kept only in the local database. This desk is built without a wallet provider or a
 * chain connection, so nothing here can sign, send or spend anything real.
 */
export const DEMO_START_MICRO = 1_000_000_000;
const QUOTE_MS = 30_000;
/** Positions one demo player may hold open in each hall; every one is priced from Jupiter. */
const MAX_OPEN = 10;
/** Margin left when a demo perps position is liquidated, as a share of its size. */
const MAINTENANCE = 0.002;
/** How far a price may move against the player between the quote and the confirm. */
const SLIPPAGE = 0.02;
/** Contracts are priced in cents, so a prediction also gets room in cents. A 5 or 15 minute round moves several cents in seconds,
 *  so it gets up to ten, but never more than half the price: a 4¢ contract that reaches 14¢ is a different bet. */
const TICK_ROOM = 0.01, ROUND_ROOM = 0.1;
const room = (price: number, m: { provider: string }) => Math.max(price * SLIPPAGE, TICK_ROOM, m.provider === 'bisonfi' ? Math.min(ROUND_ROOM, price / 2) : 0) + 1e-9;
const cents = (price: number) => `${Math.round(price * 100)}¢`;
/** What the player is told when a demo prediction fills at a different price from the one on the quote. */
const filled = (verb: 'filled' | 'sold', price: number, quoted: number) =>
  Math.round(price * 100) === Math.round(quoted * 100) ? undefined : `Demo trade ${verb} at ${cents(price)} a contract, not ${cents(quoted)}: the price moved before you confirmed.`;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;

interface Deps {
  db: DatabaseSync;
  jupiter: Jupiter;
  config: () => TradingConfig;
  now: () => number;
  /** Completed daily closes of an asset, oldest first. Tests supply their own. */
  closes?: (asset: PerpAsset) => Promise<number[]>;
}

interface PredictData { marketId: string; title: string; eventTitle: string; side: 'yes' | 'no'; label: string; contracts: number; closeTime: number | null }
interface PerpData { asset: PerpAsset; side: 'long' | 'short'; size: number; margin: number; entry: number; leverage: number; feeRate: number; borrowPct: number; bot?: boolean }

interface Row { id: string; user_id: string; kind: 'predict' | 'perps'; data: string; cost: number; opened_at: number; closed_at: number | null; proceeds: number | null; outcome: string | null }
interface QuoteRow { id: string; user_id: string; payload: string; summary: string; expires: number; status: string; error: string | null }

type Payload =
  | { kind: 'predictBuy'; data: PredictData; stake: number; fee: number; price: number }
  | { kind: 'predictSell'; position: string; price: number }
  | { kind: 'perpsOpen'; data: PerpData; stake: number; fee: number }
  | { kind: 'perpsClose'; position: string; price: number };

export class DemoDesk {
  private readonly rate: RateLimiter;
  private ticking = false;

  constructor(private readonly d: Deps) {
    this.rate = new RateLimiter(d.now);
    d.db.exec(`
      CREATE TABLE IF NOT EXISTS demo_accounts (user_id TEXT PRIMARY KEY, cash INTEGER NOT NULL, created_at INTEGER NOT NULL, resets INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS demo_positions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
        cost INTEGER NOT NULL, opened_at INTEGER NOT NULL, closed_at INTEGER, proceeds INTEGER, outcome TEXT);
      CREATE TABLE IF NOT EXISTS demo_quotes (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, request_id TEXT NOT NULL, payload TEXT NOT NULL,
        summary TEXT NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL, error TEXT, UNIQUE(user_id, request_id));
      CREATE TABLE IF NOT EXISTS demo_trend_bots (user_id TEXT NOT NULL, asset TEXT NOT NULL, enabled INTEGER NOT NULL, leverage REAL NOT NULL,
        last_day TEXT, last_signal TEXT, PRIMARY KEY (user_id, asset));
      CREATE TABLE IF NOT EXISTS demo_names (user_id TEXT PRIMARY KEY, name TEXT NOT NULL);
    `);
  }

  // ---------- the account ----------

  private cash(userId: string): number {
    this.d.db.prepare('INSERT OR IGNORE INTO demo_accounts (user_id, cash, created_at) VALUES (?, ?, ?)').run(userId, DEMO_START_MICRO, this.d.now());
    return (this.d.db.prepare('SELECT cash FROM demo_accounts WHERE user_id = ?').get(userId) as { cash: number }).cash;
  }

  private pay(userId: string, micro: number) {
    this.d.db.prepare('UPDATE demo_accounts SET cash = cash + ? WHERE user_id = ?').run(micro, userId);
  }

  /** Cash plus what the open positions would return now. */
  async account(userId: string) {
    const [bets, perps] = await Promise.all([this.predictPositions(userId), this.perpsPositions(userId)]);
    const open = bets.filter((p) => !p.claimed).reduce((n, p) => n + p.valueUsd, 0) + perps.reduce((n, p) => n + Math.max(0, p.collateralUsd + p.pnlUsd), 0);
    const cash = this.cash(userId), openMicro = Math.round(open * 1e6);
    return { startMicro: String(DEMO_START_MICRO), cashMicro: String(cash), openValueMicro: String(openMicro), equityMicro: String(cash + openMicro), history: this.history(userId) };
  }

  /** The latest closed positions, so a liquidation or a lost bet never just vanishes. */
  private history(userId: string) {
    const rows = this.d.db.prepare('SELECT * FROM demo_positions WHERE user_id = ? AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 8').all(userId) as unknown as Row[];
    return rows.map((r) => {
      const d = JSON.parse(r.data);
      const title = r.kind === 'perps' ? `${d.leverage}× ${d.side} ${d.asset}` : `${d.label} · ${d.eventTitle}`;
      return { title, outcome: r.outcome!, costMicro: String(r.cost), backMicro: String(r.proceeds ?? 0), at: r.closed_at! };
    });
  }

  /** Every finished demo trade of one hall, newest first, for the Closed tab. */
  async closed(userId: string, kind: Row['kind']): Promise<ClosedTrade[]> {
    // A round that has just ended, or a liquidation, is settled first so it is already listed. Without prices, the older list still shows.
    await (kind === 'predict' ? this.predictPositions(userId) : this.perpsPositions(userId)).catch(() => {});
    const rows = this.d.db.prepare('SELECT * FROM demo_positions WHERE user_id = ? AND kind = ? AND closed_at IS NOT NULL ORDER BY closed_at DESC LIMIT 200').all(userId, kind) as unknown as Row[];
    return rows.map((r) => {
      const d = JSON.parse(r.data);
      const paid = r.cost / 1e6, back = (r.proceeds ?? 0) / 1e6;
      return {
        id: r.id,
        title: kind === 'perps' ? `${d.asset} ${d.side} ${d.leverage}×` : String(d.eventTitle || d.title),
        detail: kind === 'perps' ? (d.bot ? 'Trade bot' : '') : String(d.label ?? d.side).toUpperCase(),
        outcome: r.outcome!, paidUsd: paid, backUsd: back, pnlUsd: back - paid, at: r.closed_at!,
      };
    });
  }

  // ---------- the leaderboard ----------

  /** Kept in the database, so the board still has names after a restart. */
  setName(userId: string, name: string) {
    this.d.db.prepare('INSERT INTO demo_names (user_id, name) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET name = excluded.name').run(userId, name);
  }

  /** Players ranked by what their finished test-money trades of one hall made. Refunds count for nothing. */
  leaders(kind: Row['kind']) {
    return this.d.db.prepare(`SELECT p.user_id AS userId, n.name AS name, SUM(COALESCE(p.proceeds, 0) - p.cost) AS micro,
        SUM(COALESCE(p.proceeds, 0) > p.cost) AS wins, COUNT(*) AS total
      FROM demo_positions p JOIN demo_names n ON n.user_id = p.user_id
      WHERE p.kind = ? AND p.closed_at IS NOT NULL AND p.outcome != 'refunded'
      GROUP BY p.user_id ORDER BY micro DESC, wins DESC LIMIT 60`).all(kind) as unknown as { userId: string; name: string; micro: number; wins: number; total: number }[];
  }

  /** Starts again with $1,000: every open demo position is dropped. */
  reset(userId: string) {
    this.limit(userId, 'reset', 6);
    this.cash(userId);
    this.atomic(() => {
      this.d.db.prepare('DELETE FROM demo_positions WHERE user_id = ?').run(userId);
      this.d.db.prepare('DELETE FROM demo_quotes WHERE user_id = ?').run(userId);
      this.d.db.prepare('DELETE FROM demo_trend_bots WHERE user_id = ?').run(userId);
      this.d.db.prepare('UPDATE demo_accounts SET cash = ?, resets = resets + 1 WHERE user_id = ?').run(DEMO_START_MICRO, userId);
    });
    return { cashMicro: String(DEMO_START_MICRO) };
  }

  // ---------- positions ----------

  private open(userId: string, kind: Row['kind']): Row[] {
    return this.d.db.prepare('SELECT * FROM demo_positions WHERE user_id = ? AND kind = ? AND closed_at IS NULL ORDER BY opened_at DESC').all(userId, kind) as unknown as Row[];
  }

  private mine(userId: string, id: unknown, kind: Row['kind']): Row {
    const row = this.d.db.prepare('SELECT * FROM demo_positions WHERE id = ? AND user_id = ? AND kind = ? AND closed_at IS NULL').get(String(id), userId, kind) as unknown as Row | undefined;
    if (!row) throw new TradingError('That is not one of your open demo positions.', 404);
    return row;
  }

  /** Closes a position once and credits what it returns. False when something else closed it first. */
  private finish(row: Row, proceeds: number, outcome: string): boolean {
    return this.atomic(() => this.close(row, proceeds, outcome));
  }

  /** A market with a result pays $1 a winning contract by itself; a cancelled one returns the stake. */
  private settle(row: Row, m: PredictionMarket): boolean {
    if (!m.result) return false;
    const p = JSON.parse(row.data) as PredictData;
    if (m.result !== 'yes' && m.result !== 'no') return this.finish(row, row.cost, 'refunded');
    const won = m.result === p.side;
    return this.finish(row, won ? Math.floor(p.contracts * 1e6) : 0, won ? 'won' : 'lost');
  }

  async predictPositions(userId: string) {
    const rows = this.open(userId, 'predict');
    const markets = await Promise.all(rows.map((r) => this.d.jupiter.marketCached((JSON.parse(r.data) as PredictData).marketId).catch(() => null)));
    rows.forEach((r, i) => { if (markets[i]) this.settle(r, markets[i]!); });
    const all = this.d.db.prepare('SELECT * FROM demo_positions WHERE user_id = ? AND kind = ? ORDER BY closed_at IS NOT NULL, COALESCE(closed_at, opened_at) DESC LIMIT ?').all(userId, 'predict', MAX_OPEN + 5) as unknown as Row[];
    return all.map((r) => {
      const p = JSON.parse(r.data) as PredictData;
      const m = markets[rows.findIndex((x) => x.id === r.id)];
      const bid = m ? (p.side === 'yes' ? m.sellYesUsd : m.sellNoUsd) : 0;
      const closed = r.closed_at !== null;
      // Without a live price the stake is shown, not a made-up loss.
      const value = closed ? r.proceeds! / 1e6 : bid > 0 ? p.contracts * bid : r.cost / 1e6;
      return {
        position: r.id, marketId: p.marketId, title: p.title, eventTitle: p.eventTitle, side: p.side, label: p.label,
        contracts: p.contracts, costUsd: r.cost / 1e6, valueUsd: value, pnlUsd: value - r.cost / 1e6,
        claimable: false, claimed: closed, outcome: r.outcome,
        waiting: !closed && !(bid > 0 && m?.tradable),
      };
    });
  }

  private mark(p: PerpData, openedAt: number, price: number) {
    const move = (p.side === 'long' ? price - p.entry : p.entry - price) / p.entry;
    const borrow = p.size * (p.borrowPct / 100) * Math.max(0, this.d.now() - openedAt) / 3_600_000;
    const closeFee = p.size * p.feeRate;
    const pnl = p.size * move - borrow - closeFee;
    const spare = p.margin - borrow - closeFee - p.size * MAINTENANCE;
    const liquidation = p.entry * (p.side === 'long' ? 1 - spare / p.size : 1 + spare / p.size);
    return { pnl, value: p.margin + pnl, liquidation, liquidated: p.margin + pnl <= p.size * MAINTENANCE };
  }

  async perpsPositions(userId: string): Promise<PerpPosition[]> {
    const out: PerpPosition[] = [];
    for (const r of this.open(userId, 'perps')) {
      const p = JSON.parse(r.data) as PerpData;
      const price = await this.d.jupiter.perpPrice(p.asset);
      const m = this.mark(p, r.opened_at, price);
      if (m.liquidated) { this.finish(r, 0, 'liquidated'); continue; }
      out.push({
        bot: p.bot === true, positionPubkey: r.id, asset: p.asset, side: p.side, sizeUsd: p.size / 1e6, collateralUsd: p.margin / 1e6, entryPrice: p.entry,
        markPrice: price, liquidationPrice: m.liquidation, leverage: p.leverage, pnlUsd: m.pnl / 1e6, pnlPct: (m.pnl / p.margin) * 100,
      });
    }
    return out;
  }

  /** Liquidations and results are applied even when nobody is looking. */
  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const rows = this.d.db.prepare('SELECT * FROM demo_positions WHERE closed_at IS NULL ORDER BY opened_at').all() as unknown as Row[];
      for (const r of rows) {
        try {
          if (r.kind === 'perps') {
            const p = JSON.parse(r.data) as PerpData;
            const m = this.mark(p, r.opened_at, await this.d.jupiter.perpPrice(p.asset));
            if (m.liquidated) this.finish(r, 0, 'liquidated');
            // A trend-bot position is always protected: it closes at a loss of a quarter of its collateral.
            else if (p.bot && hitStop(m.pnl, p.margin)) this.finish(r, Math.max(0, Math.floor(m.value) - Number(usdcFee(BigInt(p.size), this.d.config().perpsFeeBps))), 'stop-loss');
          } else {
            const p = JSON.parse(r.data) as PredictData;
            // Only markets past their close can have a result.
            if (p.closeTime === null || p.closeTime <= this.d.now()) this.settle(r, await this.d.jupiter.marketCached(p.marketId, 60_000));
          }
        } catch { /* Jupiter did not answer; the next tick tries again */ }
      }
      await this.trendRun();
    } finally {
      this.ticking = false;
    }
  }

  // ---------- the trend bot (experimental, demo account only) ----------

  /** Each asset's bot setting for this player. */
  trendStatus(userId: string) {
    const rows = this.d.db.prepare('SELECT * FROM demo_trend_bots WHERE user_id = ?').all(userId) as unknown as { asset: string; enabled: number; leverage: number; last_day: string | null; last_signal: string | null }[];
    return {
      smaLength: TREND.smaLength, maxLeverage: TREND.maxLeverage, stopLossPercent: TREND.stopLossPercent,
      assets: (['SOL', 'ETH', 'BTC'] as const).map((asset) => {
        const r = rows.find((x) => x.asset === asset);
        return { asset, enabled: r?.enabled === 1, leverage: r?.leverage ?? TREND.defaultLeverage, lastDay: r?.last_day ?? null, lastSignal: r?.last_signal ?? null };
      }),
    };
  }

  /** The settings plus what the Trade bot screen draws: the bot's buys and sells, and the prices it reads. */
  async trendView(userId: string) {
    const status = this.trendStatus(userId);
    // A liquidation is applied first so it is already listed. Without prices, the older list still shows.
    const open = (await this.perpsPositions(userId).catch(() => [] as PerpPosition[])).filter((p) => p.bot);
    const rows = this.d.db.prepare("SELECT * FROM demo_positions WHERE user_id = ? AND kind = 'perps' ORDER BY opened_at DESC LIMIT 200").all(userId) as unknown as Row[];
    const trades: BotTrade[] = [];
    const why: Record<string, BotReason> = { 'trend flip': 'flip', 'stop-loss': 'stop', liquidated: 'liquidated' };
    for (const r of rows) {
      const d = JSON.parse(r.data) as PerpData;
      if (!d.bot) continue;
      const both = { asset: d.asset, side: d.side, sizeUsd: d.size / 1e6 };
      trades.push({ ...both, id: 'open-' + r.id, action: 'open', at: r.opened_at, price: d.entry, pnlUsd: null, reason: null });
      if (r.closed_at !== null && r.closed_at !== undefined) trades.push({ ...both, id: 'close-' + r.id, action: 'close', at: r.closed_at, price: null, pnlUsd: ((r.proceeds ?? 0) - r.cost) / 1e6, reason: why[r.outcome ?? ''] ?? 'you' });
    }
    const closes = this.d.closes ?? ((a: PerpAsset) => dailyCloses(a, this.d.now()));
    const markets = await Promise.all(status.assets.map(async (a) => ({ ...a, market: await closes(a.asset).then((c) => botMarket(c, this.d.now()), () => null) })));
    return { ...status, assets: markets, open, report: botReport(trades) };
  }

  /** Turns one asset's bot on or off. Turning it off stops new trades; an open position stays until the player closes it or its stop is hit. */
  trendSet(userId: string, body: { asset?: unknown; enabled?: unknown; leverage?: unknown }) {
    this.limit(userId, 'trend', 20);
    if (!isPerpAsset(body?.asset)) throw new TradingError('Pick SOL, ETH or BTC.');
    if (typeof body.enabled !== 'boolean') throw new TradingError('Say whether the bot is on or off.');
    this.cash(userId);
    this.d.db.prepare('INSERT INTO demo_trend_bots (user_id, asset, enabled, leverage) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, asset) DO UPDATE SET enabled = excluded.enabled, leverage = excluded.leverage')
      .run(userId, body.asset, body.enabled ? 1 : 0, clampLeverage(body.leverage));
    return this.trendStatus(userId);
  }

  /** Once per completed UTC day and asset: read the trend, then move each opted-in account to the side it asks for. */
  private async trendRun() {
    const today = utcDay(this.d.now());
    const due = this.d.db.prepare('SELECT * FROM demo_trend_bots WHERE enabled = 1 AND (last_day IS NULL OR last_day != ?)').all(today) as unknown as { user_id: string; asset: PerpAsset; leverage: number }[];
    for (const bot of due) {
      try {
        const side = trendSignal(await (this.d.closes ?? ((a) => dailyCloses(a, this.d.now())))(bot.asset));
        if (!side) continue;
        await this.trendMove(bot.user_id, bot.asset, side, bot.leverage, await this.d.jupiter.perpPrice(bot.asset));
        this.d.db.prepare('UPDATE demo_trend_bots SET last_day = ?, last_signal = ? WHERE user_id = ? AND asset = ?').run(today, side, bot.user_id, bot.asset);
      } catch { /* prices or history did not answer; the next tick tries again */ }
    }
  }

  private async trendMove(userId: string, asset: PerpAsset, side: Side, leverage: number, price: number) {
    const mine = this.open(userId, 'perps').filter((r) => { const d = JSON.parse(r.data) as PerpData; return d.bot === true && d.asset === asset; });
    if (mine.some((r) => (JSON.parse(r.data) as PerpData).side === side)) return;
    const c = this.d.config();
    for (const row of mine) {
      const d = JSON.parse(row.data) as PerpData, m = this.mark(d, row.opened_at, price);
      this.finish(row, m.liquidated ? 0 : Math.max(0, Math.floor(m.value) - Number(usdcFee(BigInt(d.size), c.perpsFeeBps))), m.liquidated ? 'liquidated' : 'trend flip');
    }
    // The account's free cash is shared between this player's bots that are waiting to open.
    const waiting = (this.d.db.prepare('SELECT asset FROM demo_trend_bots WHERE user_id = ? AND enabled = 1').all(userId) as unknown as { asset: string }[])
      .filter((b) => b.asset === asset || !this.open(userId, 'perps').some((r) => { const d = JSON.parse(r.data) as PerpData; return d.bot === true && d.asset === b.asset; })).length;
    const cash = this.cash(userId);
    const stake = Math.floor(cash / Math.max(1, waiting) / (1 + (leverage * c.perpsFeeBps) / 1e4));
    if (stake < TREND.minStakeMicro) return;
    const info = (await this.d.jupiter.perpMarkets()).find((x) => x.asset === asset);
    const size = Math.round(stake * leverage), feeRate = (info?.openFeePct || 0.06) / 100;
    const fee = Number(usdcFee(BigInt(size), c.perpsFeeBps));
    const data: PerpData = { asset, side, size, margin: stake - Math.round(size * feeRate), entry: price, leverage, feeRate, borrowPct: (side === 'long' ? info?.longBorrowRatePct : info?.shortBorrowRatePct) ?? 0, bot: true };
    this.atomic(() => {
      if (stake + fee > this.cash(userId)) throw new TradingError('Not enough demo cash for the trend bot.');
      this.pay(userId, -(stake + fee));
      this.d.db.prepare('INSERT INTO demo_positions (id, user_id, kind, data, cost, opened_at) VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID().replace(/-/g, ''), userId, 'perps', JSON.stringify(data), stake + fee, this.d.now());
    });
  }

  // ---------- quotes ----------

  private limit(userId: string, bucket: string, max: number) {
    if (!this.rate.allow(`${bucket}:${userId}`, max)) throw new TradingError('Too many requests. Wait a minute and try again.', 429);
  }

  async quote(userId: string, req: QuoteRequest) {
    this.limit(userId, 'quote', 30);
    if (!req || typeof req.requestId !== 'string' || !REQUEST_ID.test(req.requestId)) throw new TradingError('Bad request.');
    const again = this.d.db.prepare('SELECT * FROM demo_quotes WHERE user_id = ? AND request_id = ?').get(userId, req.requestId) as unknown as QuoteRow | undefined;
    if (again) return this.result(again);
    const c = this.d.config(), j = this.d.jupiter, cash = this.cash(userId);
    const details: Record<string, string> = {}, warnings: string[] = [];
    let payload: Payload, title: string, description: string, poolName: string, hall: 'predict' | 'perps';
    let spend = 0, fee = 0, basis = 'No desk fee', basisMicro = 0, jupiterUsd: string | undefined;

    const stakeOf = (raw: string, min: number, what: string) => {
      const v = parseUsdc(raw);
      if (!v) throw new TradingError(`Enter the ${what} as a number, for example ${min * 2}.`);
      if (v < BigInt(min) * 1_000_000n) throw new TradingError(`The smallest ${what} is ${min} demo USDC.`);
      if (v > BigInt(c.limits.maxTradeUsd) * 1_000_000n) throw new TradingError(`The most for one trade here is ${c.limits.maxTradeUsd} USDC.`);
      return Number(v);
    };
    const afford = (need: number) => {
      if (need > cash) throw new TradingError(`Your demo account has ${formatUsdc(BigInt(cash))} USDC; this needs ${formatUsdc(BigInt(need))}.`);
    };
    const room = (kind: Row['kind']) => {
      if (this.open(userId, kind).length >= MAX_OPEN) throw new TradingError(`A demo account holds at most ${MAX_OPEN} open positions in a hall. Close one first.`);
    };

    switch (req.kind) {
      case 'predictBuy': {
        hall = 'predict';
        room('predict');
        const stake = stakeOf(req.usdc, 1, 'stake');
        if (req.side !== 'yes' && req.side !== 'no') throw new TradingError('Pick YES or NO.');
        const m = await j.market(String(req.marketId));
        const price = req.side === 'yes' ? m.buyYesUsd : m.buyNoUsd;
        if (!this.live(m) || !(price > 0 && price < 1)) throw new TradingError('That market is not taking orders right now.');
        fee = Number(usdcFee(BigInt(stake), c.predictFeeBps));
        afford(stake + fee);
        const label = m.provider === 'bisonfi' ? (/-DOWN$/.test(m.marketId) ? 'DOWN' : 'UP') : req.side.toUpperCase();
        const eventTitle = j.eventTitle(m.marketId) ?? m.title;
        const contracts = Math.floor((stake / price)) / 1e6;
        spend = stake; basisMicro = stake; basis = `${c.predictFeeBps / 100}% of the stake, as with real money`;
        poolName = m.title;
        title = `Buy ${label} on ${m.title}`;
        description = `Stake ${formatUsdc(BigInt(stake))} demo USDC on ${label} for “${eventTitle}” at about $${price.toFixed(2)} a contract. A winning contract pays $1.`;
        details.contracts = contracts.toFixed(2);
        details.price = price.toFixed(3);
        payload = { kind: 'predictBuy', stake, fee, price, data: { marketId: m.marketId, title: m.title, eventTitle, side: req.side, label, contracts, closeTime: m.closeTime } };
        break;
      }
      case 'predictSell': {
        hall = 'predict';
        const row = this.mine(userId, req.position, 'predict');
        const p = JSON.parse(row.data) as PredictData;
        const m = await j.market(p.marketId);
        const price = p.side === 'yes' ? m.sellYesUsd : m.sellNoUsd;
        if (!this.live(m) || !(price > 0)) throw new TradingError('Nobody is buying that right now. It settles by itself when the result is in.');
        poolName = p.title;
        title = `Sell your ${p.label} on ${p.title}`;
        description = `Sell all ${p.contracts.toFixed(2)} demo contracts at about $${price.toFixed(2)}: about ${(p.contracts * price).toFixed(2)} demo USDC.`;
        payload = { kind: 'predictSell', position: row.id, price };
        break;
      }
      case 'perpsOpen': {
        hall = 'perps';
        room('perps');
        if (!isPerpAsset(req.asset)) throw new TradingError('Pick SOL, ETH or BTC.');
        if (req.side !== 'long' && req.side !== 'short') throw new TradingError('Pick long or short.');
        const stake = stakeOf(req.usdc, 1, 'collateral');
        const leverage = Math.round(Number(req.leverage) * 10) / 10;
        if (!Number.isFinite(leverage) || leverage < 1.1 || leverage > c.limits.maxLeverage) throw new TradingError(`Choose leverage between 1.1× and ${c.limits.maxLeverage}×.`);
        const [markets, price] = await Promise.all([j.perpMarkets(), j.perpPrice(req.asset)]);
        const info = markets.find((x) => x.asset === req.asset);
        const size = Math.round(stake * leverage);
        const feeRate = (info?.openFeePct || 0.06) / 100;
        const jupFee = Math.round(size * feeRate);
        fee = Number(usdcFee(BigInt(size), c.perpsFeeBps));
        afford(stake + fee);
        const data: PerpData = { asset: req.asset, side: req.side, size, margin: stake - jupFee, entry: price, leverage, feeRate, borrowPct: (req.side === 'long' ? info?.longBorrowRatePct : info?.shortBorrowRatePct) ?? 0 };
        const now = this.mark(data, this.d.now(), price);
        spend = stake; basisMicro = size; basis = `${c.perpsFeeBps / 100}% of the position size, as with real money`;
        jupiterUsd = (jupFee / 1e6).toFixed(4);
        poolName = `${req.asset}-PERP`;
        title = `Open a ${leverage}× ${req.side} on ${req.asset}`;
        description = `${req.side === 'long' ? 'Long' : 'Short'} ${req.asset} with ${formatUsdc(BigInt(stake))} demo USDC at ${leverage}×: a $${formatUsdc(BigInt(size))} position.`;
        details.entry = price.toFixed(2);
        details.liquidation = now.liquidation.toFixed(2);
        details.size = formatUsdc(BigInt(size));
        payload = { kind: 'perpsOpen', data, stake, fee };
        break;
      }
      case 'perpsClose': {
        hall = 'perps';
        const row = this.mine(userId, req.position, 'perps');
        const p = JSON.parse(row.data) as PerpData;
        const price = await j.perpPrice(p.asset);
        const m = this.mark(p, row.opened_at, price);
        fee = Number(usdcFee(BigInt(p.size), c.perpsFeeBps));
        basisMicro = p.size; basis = `${c.perpsFeeBps / 100}% of the position size, as with real money`;
        poolName = `${p.asset}-PERP`;
        title = `Close your ${p.asset} ${p.side}`;
        description = `Close the whole ${p.leverage.toFixed(1)}× ${p.asset} ${p.side} and receive about ${formatUsdc(BigInt(Math.max(0, Math.floor(m.value) - fee)))} demo USDC. P&L now: ${m.pnl >= 0 ? '+' : '−'}$${(Math.abs(m.pnl) / 1e6).toFixed(2)}.`;
        payload = { kind: 'perpsClose', position: row.id, price };
        break;
      }
      default:
        throw new TradingError('That is only for real-money wallets.');
    }

    const summary: QuoteSummary = {
      demo: true, kind: req.kind, hall, title, poolName, description,
      fee: { totalMicro: String(fee), treasuryMicro: '0', referrerMicro: '0', basis, basisMicro: String(basisMicro), jupiterUsd },
      spendMicro: String(spend), spendLamports: '0', details, expiresAt: this.d.now() + QUOTE_MS, warnings,
    };
    const id = randomUUID();
    this.d.db.prepare('DELETE FROM demo_quotes WHERE expires < ?').run(this.d.now() - 3_600_000);
    this.d.db.prepare("INSERT OR IGNORE INTO demo_quotes (id, user_id, request_id, payload, summary, expires, status) VALUES (?, ?, ?, ?, ?, ?, 'quoted')")
      .run(id, userId, req.requestId, JSON.stringify(payload), JSON.stringify(summary), summary.expiresAt);
    return this.result(this.d.db.prepare('SELECT * FROM demo_quotes WHERE user_id = ? AND request_id = ?').get(userId, req.requestId) as unknown as QuoteRow);
  }

  /** Fills a quote exactly once, at the live price; a retry returns the first result. */
  async confirm(userId: string, body: { quoteId?: unknown }) {
    this.limit(userId, 'confirm', 30);
    const find = () => this.d.db.prepare('SELECT * FROM demo_quotes WHERE id = ? AND user_id = ?').get(String(body.quoteId ?? ''), userId) as unknown as QuoteRow | undefined;
    const q = find();
    if (!q) throw new TradingError('Quote not found.', 404);
    if (q.status !== 'quoted' || q.expires <= this.d.now()) return this.result(q);
    this.d.db.prepare("UPDATE demo_quotes SET status = 'signing' WHERE id = ? AND status = 'quoted'").run(q.id);
    try {
      const fill = await this.prepare(userId, JSON.parse(q.payload) as Payload);
      this.atomic(() => {
        // A reset while the price was being fetched drops the quote.
        if (find()?.status !== 'signing') throw new TradingError('Your demo account was reset. Get a new quote.');
        const note = fill() ?? null;
        this.d.db.prepare("UPDATE demo_quotes SET status = 'confirmed', error = ? WHERE id = ?").run(note, q.id);
      });
    } catch (e) {
      const message = e instanceof TradingError || (e as Error).name === 'JupiterError' ? (e as Error).message : 'Something went wrong. Get a new quote.';
      this.d.db.prepare("UPDATE demo_quotes SET status = 'failed', error = ? WHERE id = ?").run(message, q.id);
      throw new TradingError(message, e instanceof TradingError ? e.status : 502);
    }
    return this.result(find()!);
  }

  /** Reads the live price, then returns the synchronous step that moves the demo money. */
  private async prepare(userId: string, p: Payload): Promise<() => string | void> {
    const j = this.d.jupiter;
    const moved = () => new TradingError('The price moved. Get a new quote.', 409);
    const debit = (need: number) => {
      const cash = this.cash(userId);
      if (need > cash) throw new TradingError('Your demo account no longer has enough for this.');
      this.pay(userId, -need);
    };
    const add = (kind: Row['kind'], data: PredictData | PerpData, cost: number) => {
      if (this.open(userId, kind).length >= MAX_OPEN) throw new TradingError(`A demo account holds at most ${MAX_OPEN} open positions in a hall.`);
      this.d.db.prepare('INSERT INTO demo_positions (id, user_id, kind, data, cost, opened_at) VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID().replace(/-/g, ''), userId, kind, JSON.stringify(data), cost, this.d.now());
    };
    switch (p.kind) {
      case 'predictBuy': {
        const m = await j.market(p.data.marketId);
        const price = p.data.side === 'yes' ? m.buyYesUsd : m.buyNoUsd;
        if (!this.live(m) || !(price > 0 && price < 1)) throw new TradingError('That market is not taking orders right now.');
        if (price > p.price + room(p.price, m)) throw moved();
        const data = { ...p.data, contracts: Math.floor(p.stake / price) / 1e6 };
        return () => { debit(p.stake + p.fee); add('predict', data, p.stake + p.fee); return filled('filled', price, p.price); };
      }
      case 'predictSell': {
        const row = this.mine(userId, p.position, 'predict');
        const d = JSON.parse(row.data) as PredictData;
        const m = await j.market(d.marketId);
        const price = d.side === 'yes' ? m.sellYesUsd : m.sellNoUsd;
        if (!this.live(m) || !(price > 0)) throw new TradingError('Nobody is buying that right now.');
        if (price < p.price - room(p.price, m)) throw moved();
        return () => { if (!this.close(row, Math.floor(d.contracts * price * 1e6), 'sold')) throw new TradingError('That position is already closed.', 409); return filled('sold', price, p.price); };
      }
      case 'perpsOpen': {
        const price = await j.perpPrice(p.data.asset);
        const worse = p.data.side === 'long' ? price / p.data.entry - 1 : p.data.entry / price - 1;
        if (worse > SLIPPAGE) throw moved();
        return () => { debit(p.stake + p.fee); add('perps', { ...p.data, entry: price }, p.stake + p.fee); };
      }
      case 'perpsClose': {
        const row = this.mine(userId, p.position, 'perps');
        const d = JSON.parse(row.data) as PerpData;
        const price = await j.perpPrice(d.asset);
        const worse = d.side === 'long' ? 1 - price / p.price : price / p.price - 1;
        if (worse > SLIPPAGE) throw moved();
        const m = this.mark(d, row.opened_at, price);
        const fee = Number(usdcFee(BigInt(d.size), this.d.config().perpsFeeBps));
        const back = m.liquidated ? 0 : Math.max(0, Math.floor(m.value) - fee);
        return () => { if (!this.close(row, back, m.liquidated ? 'liquidated' : 'closed')) throw new TradingError('That position is already closed.', 409); };
      }
    }
  }

  /** `finish`, for use inside a transaction that is already open. */
  private close(row: Row, proceeds: number, outcome: string): boolean {
    const done = this.d.db.prepare('UPDATE demo_positions SET closed_at = ?, proceeds = ?, outcome = ? WHERE id = ? AND closed_at IS NULL').run(this.d.now(), proceeds, outcome, row.id);
    if (Number(done.changes) !== 1) return false;
    this.pay(row.user_id, proceeds);
    return true;
  }

  private live(m: PredictionMarket) {
    return m.tradable && !m.result && (m.closeTime === null || m.closeTime > this.d.now());
  }

  /** The demo cash, for other demo games (the watch party), so one balance runs through the whole resort. */
  ledger() {
    return { cash: (userId: string) => this.cash(userId), pay: (userId: string, micro: number) => this.pay(userId, micro), atomic: <T>(run: () => T) => this.atomic(run) };
  }

  private atomic<T>(run: () => T): T {
    this.d.db.exec('BEGIN IMMEDIATE');
    try {
      const out = run();
      this.d.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.d.db.exec('ROLLBACK');
      throw e;
    }
  }

  private result(q: QuoteRow) {
    const status = q.status === 'quoted' && q.expires <= this.d.now() ? 'expired' : q.status;
    return { quoteId: q.id, status, summary: JSON.parse(q.summary) as QuoteSummary, error: q.error ?? undefined };
  }
}
