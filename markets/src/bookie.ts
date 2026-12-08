/**
 * The Bookie Booth: any player can put USDC into a launched pm-AMM market as liquidity (be "the house"), watch what
 * the position is worth, and take it out again. Nothing here does I/O, so the maths is tested directly.
 *
 * What a bookie really earns, from the pm-AMM SDK itself: the 2% swap fee does NOT go to liquidity providers (half goes to the
 * protocol, half to the market's creator). A provider's pool is released back to them as YES and NO tokens as the market runs
 * down (the paper's continuous "dC_t"), and the paper's expected cost is that a provider ends with about half of what they put in
 * over a market's whole life, spread evenly instead of arriving at the end. The Booth therefore shows value, profit and loss and
 * the expected daily cost, and never promises "fee income".
 */
import type { LpPositionAccount, MarketAccount } from './sdk.js';
import { math } from './sdk.js';
import { marketState } from './quotes.js';
import { RuleError } from './logic.js';

const { i80f48ToNumber, lpPositionPnl, poolValue, expectedDailyLvr, simulateLpDeposit } = math;
const USDC = 1_000_000;

export const BOOKIE = {
  minUsdc: 1,
  maxUsdc: 100,
  /** A market with less than this left is too close to its end to put liquidity in. */
  minSecondsLeft: 180,
} as const;

/** A rule the player broke; the HTTP layer shows its message as a plain 400. */
export class BookieError extends RuleError {}

export function checkDeposit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new BookieError('Enter an amount of USDC.');
  const usdc = Math.round(n * 100) / 100;
  if (usdc < BOOKIE.minUsdc) throw new BookieError(`Put in at least ${BOOKIE.minUsdc} USDC.`);
  if (usdc > BOOKIE.maxUsdc) throw new BookieError(`Put in at most ${BOOKIE.maxUsdc} USDC at a time.`);
  return usdc;
}

/** Share of a position to take out: 1 to 100 per cent. */
export function checkPercent(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n < 1 || n > 100) throw new BookieError('Choose how much to take out, from 1% to 100%.');
  return n;
}

export interface PoolFacts {
  /** The pool's size in USDC (what the pool would be worth if everything were sold now). */
  poolUsdc: number;
  /** What a bookie expects to lose a day, as a share of what they put in, per the paper. */
  dailyCostPct: number;
  /**
   * What a bookie expects to lose between now and the market's end, as a share of what they put in. Short markets (a 5-minute
   * round) have a huge per-day rate but end within minutes, so this, not the daily rate, is the figure to show; per the paper it
   * stays near half.
   */
  costToEndPct: number;
  secondsLeft: number;
  open: boolean;
}

/** What the market looks like to someone thinking of putting money in. */
export function poolFacts(m: MarketAccount, now = Math.floor(Date.now() / 1000)): PoolFacts {
  const s = marketState(m, now);
  const open = !m.resolved && !s.expired;
  const poolRaw = s.lEff > 0 ? poolValue(Math.min(0.9999, Math.max(0.0001, s.price)), s.lEff) : 0;
  const daily = open && poolRaw > 0 ? expectedDailyLvr(Math.min(0.9999, Math.max(0.0001, s.price)), s.lEff, s.secondsLeft) : 0;
  const dailyCostPct = poolRaw > 0 ? (daily / poolRaw) * 100 : 0;
  const costToEndPct = Math.min(100, dailyCostPct * (Math.max(0, s.secondsLeft) / 86_400));
  return { poolUsdc: poolRaw / USDC, dailyCostPct, costToEndPct, secondsLeft: s.secondsLeft, open };
}

/** The most useful single number for a depositor: how many shares and what share of the pool this much buys. */
export function previewDeposit(m: MarketAccount, usdc: number, now = Math.floor(Date.now() / 1000)) {
  const s = marketState(m, now);
  const totalShares = i80f48ToNumber(m.totalLpShares);
  const sim = simulateLpDeposit(usdc * USDC, Math.min(0.9999, Math.max(0.0001, s.price)), s.lEff, totalShares, s.secondsLeft, i80f48ToNumber(m.lZero));
  return { poolSharePct: sim.poolSharePct, expectedAtEnd: usdc / 2, estDailyCost: (usdc * Math.max(0, poolFacts(m, now).dailyCostPct)) / 100 };
}

export interface Position {
  shares: number;
  deposited: number;
  value: number;
  pnl: number;
  pnlPct: number;
  poolSharePct: number;
  /** YES and NO tokens the pool has already released to this bookie (not yet in their wallet), valued at the market price. */
  releasedValue: number;
  releasedYes: number;
  releasedNo: number;
  /** What the position pays in total if YES wins and if NO wins (pool share plus released tokens). */
  ifYes: number;
  ifNo: number;
}

/** A bookie's stake in a market, worked out the way the SDK does. YES and NO tokens already in their wallet are not counted here. */
export function position(m: MarketAccount, lp: LpPositionAccount | null, now = Math.floor(Date.now() / 1000)): Position | null {
  if (!lp) return null;
  const shares = i80f48ToNumber(lp.shares);
  if (!(shares > 0)) return null;
  const s = marketState(m, now);
  const price = Math.min(0.9999, Math.max(0.0001, s.price));
  const cumYes = i80f48ToNumber(m.cumYesPerShare), cumNo = i80f48ToNumber(m.cumNoPerShare);
  const atYes = i80f48ToNumber(lp.yesPerShareCheckpoint), atNo = i80f48ToNumber(lp.noPerShareCheckpoint);
  const r = lpPositionPnl(shares, i80f48ToNumber(m.totalLpShares), lp.collateralDeposited.toNumber(), price, s.lEff, cumYes, cumNo, atYes, atNo, 0, 0, s.x, s.y);
  // The entry-side surplus the program owes this bookie is paid out in tokens too.
  const excessYes = lp.excessYes ? lp.excessYes.toNumber() : 0, excessNo = lp.excessNo ? lp.excessNo.toNumber() : 0;
  const releasedYes = Math.max(0, cumYes - atYes) * shares + excessYes, releasedNo = Math.max(0, cumNo - atNo) * shares + excessNo;
  const value = r.currentValue + excessYes * price + excessNo * (1 - price);
  const deposited = lp.collateralDeposited.toNumber();
  return {
    shares, deposited: deposited / USDC, value: value / USDC, pnl: (value - deposited) / USDC, pnlPct: deposited > 0 ? ((value - deposited) / deposited) * 100 : 0,
    poolSharePct: r.poolSharePct, releasedValue: (releasedYes * price + releasedNo * (1 - price)) / USDC, releasedYes: releasedYes / USDC, releasedNo: releasedNo / USDC,
    ifYes: (r.totalYes + excessYes) / USDC, ifNo: (r.totalNo + excessNo) / USDC,
  };
}

// ---------- the leaderboard ----------

export interface LedgerRow { market_id: string; who: string; kind: 'deposit' | 'withdraw'; usdc: number; leftover: number; at: number }
export interface OpenValue { who: string; marketId: string; value: number }
export interface BoardRow { who: string; deposited: number; returned: number; open: number; pnl: number; pnlPct: number }

/**
 * Profit and loss per bookie: what came back to them (USDC, plus any odd YES or NO tokens valued when they took the money out),
 * plus what is still in the pools right now, minus what they put in. Only bookies who have put money in are ranked.
 */
export function leaderboard(ledger: LedgerRow[], open: OpenValue[]): BoardRow[] {
  const rows = new Map<string, BoardRow>();
  const row = (who: string) => { let r = rows.get(who); if (!r) rows.set(who, r = { who, deposited: 0, returned: 0, open: 0, pnl: 0, pnlPct: 0 }); return r; };
  for (const l of ledger) {
    const r = row(l.who);
    if (l.kind === 'deposit') r.deposited += l.usdc; else r.returned += l.usdc + l.leftover;
  }
  for (const o of open) if (rows.has(o.who)) row(o.who).open += o.value;
  const out = [...rows.values()].filter((r) => r.deposited > 0);
  for (const r of out) {
    r.pnl = r.returned + r.open - r.deposited;
    r.pnlPct = (r.pnl / r.deposited) * 100;
  }
  return out.sort((a, b) => b.pnlPct - a.pnlPct || b.deposited - a.deposited || a.who.localeCompare(b.who));
}
