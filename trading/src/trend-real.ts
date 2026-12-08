/**
 * The Trend bot on the REAL-money Perps desk. Experimental, opt-in, and off unless the owner switches it on
 * (`trendRealEnabled` in the private file, or TREND_REAL_ENABLED=true). While it is off, every route answers 404.
 *
 * It makes no trades of its own kind. Each open and close goes through the same quote, safety check
 * (the guard reads and simulates the transaction), Privy signing, daily limit, audit log and desk fee as a trade the
 * player makes by hand; the only difference is that the player's consent here stands in for a fresh sign-in.
 *
 * The rules are the demo bot's: once per finished UTC day, long above the 50-day average and short below, SOL only,
 * about 1x (Jupiter's own API needs more than 1.0, so it asks for 1.1x), collateral capped per player, closed at a loss
 * of 25% of the collateral. The stop is checked on every poll and only protects while this service is running: there
 * is no stop on the chain.
 *
 * It fails closed. A request is saved before it is sent, never sent twice, and if anything about sending it is
 * unclear, or Jupiter's keeper has not filled it in time, that player's bot is frozen with no retry until the
 * owner looks at it.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { botMarket, botReport, realBotTrades, type BotOrder, type BotReport } from './bot-report.js';
import { readiness, type TradingConfig } from './config.js';
import type { Jupiter } from './jupiter.js';
import type { TradingService } from './service.js';
import { TradingError } from './service.js';
import type { TradingStore } from './store.js';
import { dailyCloses, hitStop, trendSignal, TREND, utcDay, type Side } from './trend.js';

export const REAL_TREND = {
  asset: 'SOL' as const,
  /** Jupiter's API refuses exactly 1.0, so the bot asks for the closest value it accepts. */
  leverage: 1.1,
  minCollateralUsd: 10,
  /** How long Jupiter's keeper gets to fill a request before the player's bot is frozen. */
  timeoutMs: 120_000,
  /** A change to the consent text bumps this, so nobody is held to an old version. */
  consentVersion: 1,
  /** Quote-stage failures (nothing was sent) are retried this many times for one day's trade. */
  quoteTries: 3,
  /** After that many refused quotes the bot waits this long before asking again. */
  retryAfterMs: 10 * 60_000,
};

type State = 'idle' | 'opening' | 'open' | 'closing' | 'frozen';
type Reason = 'stop' | 'flip' | 'off' | 'kill';

interface Row {
  user_id: string;
  enabled: number;
  consent_at: number | null;
  collateral_micro: number;
  state: State;
  side: Side | null;
  since: number | null;
  want: Side | null;
  reason: Reason | null;
  last_day: string | null;
  last_signal: Side | null;
  note: string | null;
  tries: number;
  quote_id: string | null;
  want_day: string | null;
}

export interface TrendRealDeps {
  service: TradingService;
  store: TradingStore;
  jupiter: Jupiter;
  config: () => TradingConfig;
  now: () => number;
  closes?: (asset: 'SOL' | 'ETH' | 'BTC') => Promise<number[]>;
  timeoutMs?: number;
  /** Where alerts go besides the audit log. Defaults to the service log. */
  alert?: (message: string) => void;
}

const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

export class TrendReal {
  private ticking = false;
  private readonly timeoutMs: number;

  constructor(private readonly d: TrendRealDeps) {
    this.timeoutMs = d.timeoutMs ?? REAL_TREND.timeoutMs;
    d.store.db.exec(`
      CREATE TABLE IF NOT EXISTS trend_real (
        user_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, consent_at INTEGER, collateral_micro INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'idle', side TEXT, since INTEGER, want TEXT, reason TEXT,
        last_day TEXT, last_signal TEXT, note TEXT, tries INTEGER NOT NULL DEFAULT 0, quote_id TEXT, want_day TEXT);
    `);
    // The table already exists on a running server that predates this column.
    try { d.store.db.exec('ALTER TABLE trend_real ADD COLUMN want_day TEXT'); } catch { /* already there */ }
  }

  private get cfg() { return this.d.config(); }

  /** The owner's global stop: TREND_REAL_KILL=true, or a file named trend-real.kill in the trading data folder. */
  killed(): boolean {
    if ((process.env.TREND_REAL_KILL ?? '').trim().replace(/^(['"])(.*)\1$/, '$2') === 'true') return true;
    const dir = this.cfg.dataDir;
    return !!dir && existsSync(path.join(dir, 'trend-real.kill'));
  }

  private requireOn() {
    if (!this.cfg.trendRealEnabled) throw new TradingError('Not found.', 404);
  }

  private row(userId: string): Row | undefined {
    return this.d.store.db.prepare('SELECT * FROM trend_real WHERE user_id = ?').get(userId) as Row | undefined;
  }

  private save(userId: string, change: Partial<Omit<Row, 'user_id'>>) {
    const keys = Object.keys(change) as (keyof typeof change)[];
    if (!keys.length) return;
    this.d.store.db.prepare(`UPDATE trend_real SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE user_id = ?`).run(...keys.map((k) => change[k] ?? null) as never[], userId);
  }

  private audit(userId: string, action: string, status: string, details?: Record<string, unknown>) {
    this.d.store.audit({ at: this.d.now(), user_id: userId, action, status, details });
  }

  // ---------- what a player sees and does ----------

  /** The bot's own buys and sells. Null when Jupiter does not answer, so the screen keeps what it had. */
  private async report(userId: string, address: string): Promise<BotReport | null> {
    const rows = this.d.store.db.prepare("SELECT at, action, details FROM audit WHERE user_id = ? AND action IN ('trend-real-open', 'trend-real-close') ORDER BY id DESC LIMIT 200")
      .all(userId) as unknown as { at: number; action: string; details: string | null }[];
    if (!rows.length) return botReport([]);
    const orders: BotOrder[] = rows.map((x) => {
      const d = JSON.parse(x.details ?? '{}');
      return { at: x.at, action: x.action === 'trend-real-open' ? 'open' : 'close', side: d.side, reason: d.reason };
    });
    try { return botReport(realBotTrades(orders, await this.d.jupiter.perpTrades(address), REAL_TREND.asset)); } catch { return null; }
  }

  async status(userId: string) {
    this.requireOn();
    const r = this.row(userId);
    let live: { side: Side; pnlUsd: number; pnlPct: number; sizeUsd: number; collateralUsd: number; entryPrice: number; markPrice: number; liquidationPrice: number; leverage: number } | null = null;
    const acct = this.d.store.account(userId);
    if (r && acct && r.side && (r.state === 'open' || r.state === 'closing')) {
      try {
        const p = (await this.d.jupiter.perpPositions(acct.address, true)).find((x) => x.asset === REAL_TREND.asset && x.side === r.side);
        if (p) live = { side: p.side, pnlUsd: p.pnlUsd, pnlPct: p.pnlPct, sizeUsd: p.sizeUsd, collateralUsd: p.collateralUsd, entryPrice: p.entryPrice, markPrice: p.markPrice, liquidationPrice: p.liquidationPrice, leverage: p.leverage };
      } catch { /* the next refresh tries again */ }
    }
    const report = r && acct ? await this.report(userId, acct.address) : botReport([]);
    const market = await this.closes().then((c) => botMarket(c, this.d.now()), () => null);
    return {
      asset: REAL_TREND.asset,
      capUsd: this.cfg.trendRealCapUsd,
      minUsd: REAL_TREND.minCollateralUsd,
      smaLength: TREND.smaLength,
      stopLossPercent: TREND.stopLossPercent,
      consentVersion: REAL_TREND.consentVersion,
      paused: this.killed(),
      enabled: r?.enabled === 1,
      state: r?.state ?? 'idle',
      side: r?.side ?? null,
      collateralUsd: r ? r.collateral_micro / 1e6 : null,
      lastSignal: r?.last_signal ?? null,
      lastDay: r?.last_day ?? null,
      // An old failure is not shown once the bot is off again; a stop for safety and a position still closing are.
      note: r && (r.enabled || r.state !== 'idle') ? r.note : null,
      live,
      report,
      market,
    };
  }

  /** The player's explicit opt-in. Needs their consent, a fresh Privy login and an amount within the cap. */
  async enable(userId: string, body: { consent?: unknown; consentVersion?: unknown; collateralUsd?: unknown; privyToken?: unknown }) {
    this.requireOn();
    if (this.killed()) throw new TradingError('The trend bot is paused by the resort.', 409);
    const a = this.d.store.account(userId);
    if (!a) throw new TradingError('Link your wallet first.', 409);
    if (!a.adult_at || !a.risk_at) throw new TradingError('Confirm your age and read the risk notice first.', 409);
    if (body.consent !== true || body.consentVersion !== REAL_TREND.consentVersion) throw new TradingError('Read the notice and tick the box to switch the bot on.');
    const usd = Number(body.collateralUsd);
    const cap = this.cfg.trendRealCapUsd;
    if (!Number.isFinite(usd) || usd < REAL_TREND.minCollateralUsd || usd > cap) throw new TradingError(`Choose an amount between ${REAL_TREND.minCollateralUsd} and ${cap} USDC.`);
    await this.d.service.assertPrivyOwner(userId, body.privyToken);
    // Not switched on unless it could actually trade: the player holds the money.
    const w = await this.d.service.wallet(userId);
    const held = BigInt(w.usdcMicro);
    const need = BigInt(Math.round(usd * 1e6)) + 100_000n;
    if (held < need) throw new TradingError(`You need at least ${(Number(need) / 1e6).toFixed(2)} USDC in your game wallet first (you have ${(Number(held) / 1e6).toFixed(2)}). Send USDC to your wallet address in the Wallet tab, then switch the bot on.`);
    if (BigInt(w.solLamports) < 10_000_000n) throw new TradingError('Your game wallet needs about 0.01 SOL for network costs. Send a little SOL to it first.');
    const prev = this.row(userId);
    if (prev?.state === 'frozen') throw new TradingError('Your trend bot was stopped for safety. The resort has to check it before it can run again.', 409);
    const micro = Math.round(usd * 1e6);
    const now = this.d.now();
    // Switching on again with nothing open starts fresh: today's reading is taken at the next poll.
    if (prev) this.save(userId, { enabled: 1, consent_at: now, collateral_micro: micro, tries: 0, note: null, ...(prev.state === 'idle' ? { last_day: null, want: null, want_day: null, since: null } : {}) });
    else this.d.store.db.prepare('INSERT INTO trend_real (user_id, enabled, consent_at, collateral_micro) VALUES (?, 1, ?, ?)').run(userId, now, micro);
    this.audit(userId, 'trend-real-enable', 'ok', { collateralMicro: micro, consentVersion: REAL_TREND.consentVersion });
    return this.status(userId);
  }

  /** The player's own OFF button. Closes the bot's position and stops. Needs no fresh login, so it is always easy. */
  async disable(userId: string) {
    this.requireOn();
    const r = this.row(userId);
    if (r && r.enabled) {
      this.save(userId, { enabled: 0, want: null });
      this.audit(userId, 'trend-real-disable', 'ok');
      try { await this.step(this.row(userId)!); } catch { /* the next poll tries again */ }
    }
    return this.status(userId);
  }

  /** For the owner after checking a frozen bot (and for tests). Not reachable from the network. */
  clearFrozen(userId: string) {
    this.save(userId, { state: 'idle', note: null, tries: 0, since: null, quote_id: null });
  }

  // ---------- the poll ----------

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const rows = this.d.store.db.prepare("SELECT * FROM trend_real WHERE enabled = 1 OR state IN ('opening', 'open', 'closing')").all() as unknown as Row[];
      if (!rows.length || !readiness(this.cfg).trading) return;
      const off = !this.cfg.trendRealEnabled || this.killed();
      for (const row of rows) {
        try {
          if (off && row.enabled) {
            this.save(row.user_id, { enabled: 0, want: null, note: this.killed() ? 'Paused by the resort.' : 'Switched off by the resort.' });
            this.audit(row.user_id, 'trend-real-kill', 'ok');
          }
          await this.step(this.row(row.user_id)!, off ? 'kill' : undefined);
        } catch (e) {
          console.error('[trend-real] poll failed:', (e as Error)?.name ?? typeof e);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async closes(): Promise<number[]> {
    return (this.d.closes ?? ((a) => dailyCloses(a, this.d.now())))(REAL_TREND.asset);
  }

  /** One pass over one player's bot. Each branch saves its state before it sends anything. */
  private async step(row: Row, offReason?: Reason) {
    if (row.state === 'frozen') return;
    const acct = this.d.store.account(row.user_id);
    if (!acct) return;
    const now = this.d.now(), today = utcDay(now);
    let positions;
    try { positions = (await this.d.jupiter.perpPositions(acct.address, true)).filter((p) => p.asset === REAL_TREND.asset); } catch { return; }
    const mine = () => (row.side ? positions.find((p) => p.side === row.side) : undefined);
    const set = (change: Partial<Omit<Row, 'user_id'>>) => { this.save(row.user_id, change); Object.assign(row, change); };

    if (row.state === 'opening') {
      if (mine()) set({ state: 'open', since: null, want: null, tries: 0 });
      else if (now - (row.since ?? 0) > this.timeoutMs) return this.freeze(row, 'Jupiter did not fill the opening request in time.');
      else return;
    }
    if (row.state === 'closing') {
      if (!mine()) set({ state: 'idle', side: null, since: null });
      else if (now - (row.since ?? 0) > this.timeoutMs) return this.freeze(row, 'Jupiter did not fill the closing request in time. The position may still be open.');
      else return;
    }

    if (row.state === 'open') {
      const p = mine();
      if (!p) { set({ state: 'idle', side: null, want: null, last_day: today, note: 'Your position is closed.' }); return; }
      if (!row.enabled) return this.closeBot(row, p.positionPubkey, offReason ?? 'off', set);
      if (hitStop(p.pnlUsd, p.collateralUsd)) return this.closeBot(row, p.positionPubkey, 'stop', set);
      if (row.last_day !== today) {
        let signal: Side | null;
        try { signal = trendSignal(await this.closes()); } catch { return; }
        if (!signal) return;
        set({ last_signal: signal });
        if (signal === row.side) { set({ last_day: today, want: null }); return; }
        set({ want: signal });
        return this.closeBot(row, p.positionPubkey, 'flip', set);
      }
      return;
    }

    // Idle: nothing open and nothing pending.
    if (!row.enabled) { if (row.want) set({ want: null, want_day: null }); return; }
    // After a few refused quotes the bot waits ten minutes (nothing was sent, so waiting is safe) rather than giving up the day.
    if (row.since && now < row.since) return;
    if (row.want && row.want_day !== today) set({ want: null, want_day: null });
    if (!row.want && row.last_day !== today) {
      let signal: Side | null;
      try { signal = trendSignal(await this.closes()); } catch { return; }
      if (!signal) return;
      set({ last_signal: signal, want: signal, want_day: today });
    }
    if (row.want) await this.openBot(row, row.want, positions.some((p) => p.side === row.want), today, set);
  }

  private async openBot(row: Row, side: Side, alreadyThere: boolean, today: string, set: (c: Partial<Omit<Row, 'user_id'>>) => void) {
    if (alreadyThere) {
      // Jupiter keeps one position per side, so opening would add to the player's own trade. Leave it alone.
      set({ want: null, last_day: today, note: `You already have a SOL ${side} of your own, so the bot left it alone today.` });
      return;
    }
    const usdc = (row.collateral_micro / 1e6).toString();
    let quote;
    try {
      quote = await this.d.service.quote(row.user_id, { kind: 'perpsOpen', requestId: `tro-${hash(row.user_id)}-${today}-${side}-${row.tries}`, asset: REAL_TREND.asset, side, usdc, leverage: REAL_TREND.leverage });
      if (quote.status !== 'quoted') throw new TradingError('That quote is no longer open.');
    } catch (e) {
      // Nothing was signed or sent, so trying again later is safe.
      const tries = row.tries + 1;
      const note = `The bot could not open yet: ${(e as Error).message}`.slice(0, 200);
      set(tries >= REAL_TREND.quoteTries ? { tries: 0, since: this.d.now() + REAL_TREND.retryAfterMs, note } : { tries, note });
      return;
    }
    // Saved before anything is signed or sent.
    set({ state: 'opening', side, since: this.d.now(), quote_id: quote.quoteId, note: null, tries: 0 });
    this.audit(row.user_id, 'trend-real-open', 'pending', { side, quoteId: quote.quoteId });
    try {
      const done = await this.d.service.confirmForBot(row.user_id, quote.quoteId);
      if (done.status !== 'confirmed') throw new Error('The order was ' + done.status);
    } catch (e) {
      return this.freeze(row, `The opening order did not go through: ${(e as Error).message}`.slice(0, 200));
    }
    set({ want: null, last_day: today, tries: 0 });
  }

  private async closeBot(row: Row, position: string, reason: Reason, set: (c: Partial<Omit<Row, 'user_id'>>) => void) {
    let quote;
    try {
      quote = await this.d.service.quote(row.user_id, { kind: 'perpsClose', requestId: `trc-${hash(row.user_id)}-${this.d.now()}`, position });
      if (quote.status !== 'quoted') throw new TradingError('That quote is no longer open.');
    } catch (e) {
      // Nothing was sent. The next poll asks again, and this keeps asking until the position is closed.
      const tries = row.tries + 1;
      set({ tries, note: `The bot could not close the position yet: ${(e as Error).message}`.slice(0, 200) });
      if (tries === 5) this.alert(row, 'The bot cannot close a position that needs closing (' + reason + ').');
      return;
    }
    set({ state: 'closing', reason, since: this.d.now(), quote_id: quote.quoteId, note: null });
    this.audit(row.user_id, 'trend-real-close', 'pending', { reason, quoteId: quote.quoteId });
    try {
      const done = await this.d.service.confirmForBot(row.user_id, quote.quoteId);
      if (done.status !== 'confirmed') throw new Error('The order was ' + done.status);
    } catch (e) {
      return this.freeze(row, `The closing order did not go through: ${(e as Error).message}. The position may still be open.`.slice(0, 220));
    }
    if (reason !== 'flip') set({ last_day: utcDay(this.d.now()), want: null });
    set({ tries: 0 });
  }

  /** No retries: the bot stops, the owner is told, and the player sees that it is stopped. */
  private freeze(row: Row, why: string) {
    this.save(row.user_id, { state: 'frozen', enabled: 0, note: 'Stopped for safety. ' + why });
    row.state = 'frozen';
    this.alert(row, why);
  }

  private alert(row: Row, message: string) {
    this.audit(row.user_id, 'trend-real-alert', 'ALERT', { message, state: row.state, side: row.side, quoteId: row.quote_id });
    (this.d.alert ?? ((m: string) => console.error('[trend-real] ALERT ' + m)))(`player ${hash(row.user_id)}: ${message}`);
  }
}
