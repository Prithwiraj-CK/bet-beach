/**
 * Chart data for the prediction desk.
 *
 *  - A market's chance of "Yes" over time comes from Polymarket's public price history (the markets Jupiter lists
 *    carry the Polymarket token they trade). Jupiter itself has no price history.
 *  - The BTC / ETH / SOL up-or-down rounds are charted from the coin's own price, minute by minute (Binance's public
 *    market-data mirror), with the round's opening price as a reference line.
 *
 * Every answer is cached for a short while, so a crowd looking at the same market costs one upstream request.
 */

export interface ChartPoint { t: number; p: number }
export type ChartRange = '1h' | '6h' | '1d' | '1w' | 'max';

const RANGES: Record<ChartRange, { interval: string; fidelity: number }> = {
  '1h': { interval: '1h', fidelity: 1 },
  '6h': { interval: '6h', fidelity: 5 },
  '1d': { interval: '1d', fidelity: 15 },
  '1w': { interval: '1w', fidelity: 60 },
  max: { interval: 'max', fidelity: 720 },
};
export const isChartRange = (v: unknown): v is ChartRange => typeof v === 'string' && v in RANGES;

/** Polymarket token ids are long decimal numbers; nothing else is ever put in a URL. */
export const isToken = (v: unknown): v is string => typeof v === 'string' && /^[0-9]{10,100}$/.test(v);

const SYMBOL: Record<string, string> = { BTC: 'BTCUSDT', ETH: 'ETHUSDT', SOL: 'SOLUSDT' };
export const isSpotAsset = (v: unknown): v is 'BTC' | 'ETH' | 'SOL' => typeof v === 'string' && v in SYMBOL;

type Fetcher = typeof fetch;
const cache = new Map<string, { at: number; value: unknown }>();

async function memo<T>(key: string, ttlMs: number, now: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.value as T;
  const value = await load();
  if (cache.size > 400) cache.clear();
  cache.set(key, { at: now, value });
  return value;
}

/** The chance of Yes (0..1) at each moment, oldest first. */
export function marketHistory(token: string, range: ChartRange, now: number = Date.now(), fetcher: Fetcher = fetch): Promise<ChartPoint[]> {
  return memo(`m:${token}:${range}`, 45_000, now, async () => {
    const r = RANGES[range];
    const res = await fetcher(`https://clob.polymarket.com/prices-history?market=${token}&interval=${r.interval}&fidelity=${r.fidelity}`, { signal: AbortSignal.timeout(8000), headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error('Price history is not available right now.');
    const d = (await res.json()) as { history?: { t: number; p: number }[] };
    return (Array.isArray(d?.history) ? d.history : [])
      .filter((x) => Number.isFinite(x?.t) && Number.isFinite(x?.p))
      .map((x) => ({ t: x.t * 1000, p: Math.min(1, Math.max(0, x.p)) }));
  });
}

/** A coin's price each minute for the last `minutes` (at most 720), oldest first. */
export function spotHistory(asset: string, minutes: number, now: number = Date.now(), fetcher: Fetcher = fetch): Promise<ChartPoint[]> {
  const symbol = SYMBOL[asset];
  if (!symbol) return Promise.reject(new Error('No price history for that coin.'));
  const n = Math.max(5, Math.min(720, Math.round(minutes) || 60));
  return memo(`s:${asset}:${n}`, 8_000, now, async () => {
    const res = await fetcher(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1m&limit=${n}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('Price history is not available right now.');
    const rows = (await res.json()) as unknown[];
    if (!Array.isArray(rows)) throw new Error('Price history is not available right now.');
    return rows
      .map((r) => ({ t: Number((r as unknown[])[0]), p: Number((r as unknown[])[4]) }))
      .filter((x) => Number.isFinite(x.t) && Number.isFinite(x.p) && x.p > 0);
  });
}

/** The coin a round is about, from its title ("Bitcoin Up or Down - ..."), or null. */
export function roundCoin(title: string): 'BTC' | 'ETH' | 'SOL' | null {
  const t = title.toLowerCase();
  if (t.includes('bitcoin') || /\bbtc\b/.test(t)) return 'BTC';
  if (t.includes('ethereum') || /\beth\b/.test(t)) return 'ETH';
  if (t.includes('solana') || /\bsol\b/.test(t)) return 'SOL';
  return null;
}

/** One side's resting bids as [cents, contracts], grouped by price, best price first. */
export function bookLevels(side: unknown, depth = 10): [number, number][] {
  if (!Array.isArray(side)) return [];
  const by = new Map<number, number>();
  for (const l of side) {
    if (!Array.isArray(l)) continue;
    const c = Number(l[0]), size = Number(l[1]);
    if (Number.isFinite(c) && Number.isFinite(size) && size > 0) by.set(c, (by.get(c) ?? 0) + size);
  }
  return [...by.entries()].sort((a, b) => b[0] - a[0]).slice(0, depth).map(([c, s]) => [c, Math.round(s)]);
}
