/**
 * The "trend bot": an experimental, opt-in auto-trader for the demo Perps account.
 *
 * Once per completed UTC day it looks at the last daily close of an asset: above its 50-day average it
 * goes (or stays) long, otherwise short. The position is `leverage` times the money set aside for it
 * (1x by default, never more than 3x) and it is closed at a loss of 25% of its collateral.
 *
 * Everything here is pure, so the rules can be tested without a network. The only network call is the
 * daily-close download at the bottom.
 */

export type Side = 'long' | 'short';

export const TREND = {
  smaLength: 50,
  defaultLeverage: 1,
  maxLeverage: 3,
  /** Closed when the loss (after fees and borrowing) reaches this share of the collateral. */
  stopLossPercent: 25,
  /** Smallest collateral a bot position opens with, in micro-USDC. */
  minStakeMicro: 1_000_000,
} as const;

/** Simple average of the last `n` values; null until `n` values exist. */
export function sma(values: readonly number[], n: number): number | null {
  if (!Number.isInteger(n) || n <= 0 || values.length < n) return null;
  let sum = 0;
  for (let i = values.length - n; i < values.length; i++) sum += values[i];
  return sum / n;
}

/** Long when the last completed close is above its average, short otherwise. Null without enough history. */
export function trendSignal(closes: readonly number[], n: number = TREND.smaLength): Side | null {
  const average = sma(closes, n);
  if (average === null) return null;
  return closes[closes.length - 1] > average ? 'long' : 'short';
}

/** Leverage is 1x unless asked for something between 1x and 3x. Anything else (NaN, 0, 50) becomes a safe value. */
export function clampLeverage(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return TREND.defaultLeverage;
  return Math.min(TREND.maxLeverage, Math.round(n * 10) / 10);
}

/** True once the loss has reached the stop-loss share of the collateral. `pnl` already includes fees and borrowing. */
export function hitStop(pnl: number, collateral: number, percent: number = TREND.stopLossPercent): boolean {
  return collateral > 0 && pnl <= -(percent / 100) * collateral;
}

const DAY_MS = 86_400_000;
export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const dayStart = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS;

/** Closes of finished UTC days only, oldest first: today's partly traded candle is dropped. */
export function completedCloses(candles: readonly { openTime: number; close: number }[], now: number): number[] {
  const today = dayStart(now);
  return candles
    .filter((c) => Number.isFinite(c.close) && c.close > 0 && c.openTime < today)
    .sort((a, b) => a.openTime - b.openTime)
    .map((c) => c.close);
}

const SYMBOL: Record<string, string> = { SOL: 'SOLUSDT', ETH: 'ETHUSDT', BTC: 'BTCUSDT' };
const cache = new Map<string, { at: number; closes: number[] }>();

/** Daily closes from Binance's public market-data mirror. Cached for an hour; a failure throws so the caller tries again later. */
export async function dailyCloses(asset: string, now: number = Date.now(), fetcher: typeof fetch = fetch): Promise<number[]> {
  const symbol = SYMBOL[asset];
  if (!symbol) throw new Error('No price history for that asset.');
  const hit = cache.get(asset);
  if (hit && now - hit.at < 3_600_000) return hit.closes;
  const res = await fetcher(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1d&limit=120`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error('Price history is not available right now.');
  const rows = (await res.json()) as unknown[];
  if (!Array.isArray(rows)) throw new Error('Price history is not available right now.');
  const closes = completedCloses(rows.map((r) => ({ openTime: Number((r as unknown[])[0]), close: Number((r as unknown[])[4]) })), now);
  cache.set(asset, { at: now, closes });
  return closes;
}
