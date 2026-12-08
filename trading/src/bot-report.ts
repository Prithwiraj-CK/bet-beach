/**
 * What the Trade bot screen shows: the bot's own buys and sells, what they made, and the price it is reading.
 * Everything here only reads. Nothing in this file decides or places a trade.
 */
import { sma, TREND, dayStart, type Side } from './trend.js';

export type BotReason = 'flip' | 'stop' | 'off' | 'kill' | 'you' | 'liquidated';

/** One buy or sell the bot's position went through. */
export interface BotTrade {
  id: string;
  asset: string;
  side: Side;
  action: 'open' | 'close';
  at: number;
  price: number | null;
  sizeUsd: number | null;
  /** Only on a close. */
  pnlUsd: number | null;
  /** Why it was closed. */
  reason: BotReason | null;
}

export interface BotReport {
  /** Profit or loss of every position the bot has closed. */
  realizedUsd: number;
  closed: number;
  wins: number;
  losses: number;
  /** Newest first. */
  trades: BotTrade[];
}

const SHOWN = 20;

export function botReport(trades: BotTrade[]): BotReport {
  const closes = trades.filter((t) => t.action === 'close' && t.pnlUsd !== null);
  return {
    realizedUsd: closes.reduce((sum, t) => sum + t.pnlUsd!, 0),
    closed: closes.length,
    wins: closes.filter((t) => t.pnlUsd! > 0).length,
    losses: closes.filter((t) => t.pnlUsd! < 0).length,
    // A flip closes and opens in the same instant: the new position is the later of the two.
    trades: [...trades].sort((a, b) => b.at - a.at || Number(b.action === 'open') - Number(a.action === 'open')).slice(0, SHOWN),
  };
}

/** One order the real-money bot sent, from the audit log. */
export interface BotOrder { at: number; action: 'open' | 'close'; side?: Side; reason?: string }

const EARLY = 60_000, LATE = 5 * 60_000;

/**
 * Finds the bot's own fills in the wallet's Jupiter trade list, which also holds the player's own trades.
 * Jupiter fills a request in a later transaction, so a fill is matched to the bot's order by side and time:
 * the first increase just after the bot asked to open, then the first decrease of that side after it.
 * An order Jupiter never filled shows nothing.
 */
export function realBotTrades(orders: readonly BotOrder[], fills: readonly any[], asset: string): BotTrade[] {
  const list = fills
    .filter((f) => f && String(f.positionName ?? '').replace(/-PERP$/, '') === asset)
    .map((f) => ({ f, at: Number(f.createdTime ?? 0) * 1000, side: (f.side === 'short' ? 'short' : 'long') as Side, up: f.action === 'Increase' }))
    .filter((x) => x.at > 0)
    .sort((a, b) => a.at - b.at);
  const opens = orders.filter((o) => o.action === 'open' && o.side).sort((a, b) => a.at - b.at);
  const closes = orders.filter((o) => o.action === 'close');
  const used = new Set<number>();
  const num = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
  const out: BotTrade[] = [];
  opens.forEach((order, n) => {
    const i = list.findIndex((x, k) => !used.has(k) && x.up && x.side === order.side && x.at >= order.at - EARLY && x.at <= order.at + LATE);
    if (i < 0) return;
    used.add(i);
    const entry = list[i];
    out.push({ id: `open-${order.at}`, asset, side: entry.side, action: 'open', at: entry.at, price: num(entry.f.price), sizeUsd: num(entry.f.size), pnlUsd: null, reason: null });
    const next = opens[n + 1]?.at ?? Infinity;
    const j = list.findIndex((x, k) => k > i && !used.has(k) && !x.up && x.side === entry.side && x.at <= next + LATE);
    if (j < 0) return;
    used.add(j);
    const exit = list[j];
    const asked = closes.find((c) => c.at >= exit.at - LATE && c.at <= exit.at + EARLY);
    const reason: BotReason = exit.f.orderType === 'Liquidation' ? 'liquidated' : (asked?.reason as BotReason | undefined) ?? 'you';
    out.push({ id: `close-${order.at}`, asset, side: entry.side, action: 'close', at: exit.at, price: num(exit.f.price), sizeUsd: num(exit.f.size), pnlUsd: num(exit.f.pnl), reason });
  });
  return out;
}

/** The daily closes the bot reads, with the average it compares them to. */
export interface BotMarket { close: number; average: number; points: { t: number; p: number }[] }

export function botMarket(closes: readonly number[], now: number): BotMarket | null {
  const average = sma(closes, TREND.smaLength);
  if (average === null) return null;
  // The last close belongs to yesterday; each earlier one to the day before it.
  const today = dayStart(now), shown = closes.slice(-60);
  return { close: closes[closes.length - 1], average, points: shown.map((p, i) => ({ t: today - (shown.length - i) * 86_400_000, p })) };
}
