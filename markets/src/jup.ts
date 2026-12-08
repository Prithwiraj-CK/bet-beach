/**
 * Jupiter's public 5-minute "Solana Up or Down" rounds. Call It Arena only reads them: it times its own
 * pm-AMM rounds to the same windows and settles each one from Jupiter's result. Nothing here trades on
 * Jupiter or signs anything.
 */
export const JUP_ROUND_MS = 300_000;
const API = 'https://api.jup.ag/prediction/v1';

export interface JupLive { start: number; marketId: string; upChance: number | null }
export interface JupResult { result: 'yes' | 'no' | 'void' | null }
export interface JupRounds {
  /** The SOL window Jupiter is running right now, or null. */
  live(): Promise<JupLive | null>;
  /** YES means SOL went up. `null` until Jupiter has decided. */
  result(marketId: string): Promise<JupResult>;
}

const micro = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) / 1e6 : 0);

/** Picks the SOL window running at `now` from Jupiter's list of live 5-minute events. */
export function parseLive(body: any, now: number): JupLive | null {
  for (const e of Array.isArray(body?.data) ? body.data : []) {
    const slug = /^sol-updown-5m-(\d{9,11})$/.exec(String(e?.metadata?.slug ?? ''));
    if (!slug) continue;
    const start = Number(slug[1]) * 1000;
    if (now < start || now >= start + JUP_ROUND_MS) continue;
    const up = (Array.isArray(e.markets) ? e.markets : []).find((m: any) => String(m?.title).toLowerCase() === 'up');
    if (!up || typeof up.marketId !== 'string' || !/^[A-Za-z0-9_-]{3,120}$/.test(up.marketId)) continue;
    const p = up.pricing ?? {};
    const buy = micro(p.buyYesPriceUsd), sell = micro(p.sellYesPriceUsd);
    const chance = buy > 0 ? buy : sell > 0 ? sell : null;
    return { start, marketId: up.marketId, upChance: chance === null ? null : Math.min(1, chance) };
  }
  return null;
}

/** The decision on the "Up" market. Anything other than a clear up or down is a void round. */
export function parseResult(market: any): JupResult['result'] {
  const r = String(market?.result ?? '').toLowerCase();
  if (!r || r === 'pending' || r === 'null') return null;
  if (r === 'yes' || r === 'up') return 'yes';
  if (r === 'no' || r === 'down') return 'no';
  return 'void';
}

/** Shared, short-lived reads: Jupiter allows only a few requests without a key. */
export class Jupiter5m implements JupRounds {
  private cache = new Map<string, { at: number; value: Promise<any> }>();
  constructor(private readonly apiKey = '', private readonly now: () => number = Date.now) {}

  private get(path: string, ttlMs: number): Promise<any> {
    const hit = this.cache.get(path);
    if (hit && this.now() - hit.at < ttlMs) return hit.value;
    const value = fetch(API + path, { headers: this.apiKey ? { 'x-api-key': this.apiKey } : {}, signal: AbortSignal.timeout(8_000) })
      .then((r) => { if (!r.ok) throw new Error(`Jupiter answered ${r.status}`); return r.json(); });
    // A failed read is kept for the same short time, so a Jupiter outage is not hammered.
    value.catch(() => undefined);
    this.cache.set(path, { at: this.now(), value });
    for (const [k, v] of this.cache) if (this.now() - v.at > 120_000) this.cache.delete(k);
    return value;
  }

  async live(): Promise<JupLive | null> {
    return parseLive(await this.get('/events?category=crypto&filter=live&tags=5m&includeMarkets=true&sortBy=beginAt&sortDirection=desc&start=0&end=40', 10_000), this.now());
  }

  async result(marketId: string): Promise<JupResult> {
    return { result: parseResult(await this.get('/markets/' + encodeURIComponent(marketId), 10_000)) };
  }
}
