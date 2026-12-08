/**
 * Jupiter's public APIs for the two halls:
 *
 *  - Prediction Hall: Jupiter's Prediction Market API (https://api.jup.ag/prediction/v1). Binary
 *    YES/NO markets from Polymarket (sports, politics, crypto, economics) and Jupiter Forecast's
 *    15-minute BTC up/down rounds. Contracts pay $1; prices are in micro USD.
 *  - Perps Arena: Jupiter Perpetuals (https://perps-api.jup.ag/v1), the API jup.ag itself uses.
 *    SOL, ETH and BTC longs and shorts against the JLP pool.
 *
 * Both build unsigned transactions for the player's wallet; the server checks them (guard.ts),
 * Privy signs, and they are submitted back through Jupiter's execute endpoints.
 *
 * Screen data is cached so every player in a hall shares one request. Without an API key Jupiter
 * allows 0.5 requests a second, so reads are spaced and cached for 20–60 s.
 */
export const PREDICTION_API = 'https://api.jup.ag/prediction/v1';
export const PERPS_API = 'https://perps-api.jup.ag/v1';
export const SWAP_API = 'https://lite-api.jup.ag/swap/v1';
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

export const PERP_MARKETS = {
  SOL: { mint: WSOL_MINT, decimals: 9 },
  ETH: { mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', decimals: 8 },
  BTC: { mint: '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh', decimals: 8 },
} as const;
export type PerpAsset = keyof typeof PERP_MARKETS;
export const isPerpAsset = (v: unknown): v is PerpAsset => typeof v === 'string' && v in PERP_MARKETS;

export class JupiterError extends Error {
  constructor(message: string, public readonly status = 502, public readonly code?: string) {
    super(message);
    this.name = 'JupiterError';
  }
}

export type FetchJson = (url: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => Promise<any>;

// ---------- prediction ----------

export interface PredictionMarket {
  marketId: string;
  title: string;
  status: string;
  provider: string;
  /** 0..1 chance of YES, from the buy-YES price. */
  yes: number;
  buyYesUsd: number;
  buyNoUsd: number;
  sellYesUsd: number;
  sellNoUsd: number;
  closeTime: number | null;
  volumeUsd: number;
  tradable: boolean;
  /** Polymarket's id for the Yes side: what its price history is looked up by. */
  token?: string;
  /** Set once the market is decided: 'yes', 'no', or anything else when it was cancelled. */
  result: string | null;
}
export interface PredictionEvent {
  interval?: '5m'|'15m'|null;
  eventId: string;
  title: string;
  category: string;
  imageUrl: string | null;
  volumeUsd: number;
  volume24hUsd: number;
  closeTime: number | null;
  isLive: boolean;
  markets: PredictionMarket[];
}
export interface ForecastRound {
  eventId: string;
  title: string;
  openTime: number;
  closeTime: number;
  up: PredictionMarket | null;
  down: PredictionMarket | null;
}
export interface PredictionTrade { at: number; marketTitle: string; eventTitle: string; side: 'yes' | 'no'; action: string; usd: number }

const micro = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n / 1e6 : 0;
};
const secs = (v: unknown) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1e12 ? n : n * 1000;
};
const iso = (v: unknown) => {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

export function toMarket(m: any): PredictionMarket | null {
  if (!m || typeof m.marketId !== 'string') return null;
  const p = m.pricing ?? {};
  const buyYesUsd = micro(p.buyYesPriceUsd), buyNoUsd = micro(p.buyNoPriceUsd);
  return {
    marketId: m.marketId,
    title: String(m.title ?? m.marketId).slice(0, 80),
    status: String(m.status ?? 'unknown'),
    provider: String(m.provider ?? ''),
    yes: buyYesUsd > 0 ? Math.min(1, buyYesUsd) : buyNoUsd > 0 ? Math.max(0, 1 - buyNoUsd) : 0.5,
    buyYesUsd, buyNoUsd, sellYesUsd: micro(p.sellYesPriceUsd), sellNoUsd: micro(p.sellNoPriceUsd),
    closeTime: secs(m.closeTime),
    volumeUsd: micro(p.volume ?? m.volume ?? 0),
    tradable: m.status === 'open' && m.tradable !== false,
    token: Array.isArray(m.clobTokenIds) && /^[0-9]{10,100}$/.test(String(m.clobTokenIds[0])) ? String(m.clobTokenIds[0]) : undefined,
    result: typeof m.result === 'string' && m.result && m.result !== 'pending' ? m.result.toLowerCase() : null,
  };
}

export function toEvent(e: any): PredictionEvent | null {
  if (!e || typeof e.eventId !== 'string') return null;
  const markets = (Array.isArray(e.markets) ? e.markets : []).map(toMarket).filter((m: PredictionMarket | null): m is PredictionMarket => !!m);
  return {
    interval: Array.isArray(e.tags)&&e.tags.includes('5m')?'5m':Array.isArray(e.tags)&&e.tags.includes('15m')?'15m':null,
    eventId: e.eventId,
    title: String(e.metadata?.title ?? e.eventId).slice(0, 90),
    category: String(e.category ?? 'other'),
    imageUrl: typeof e.metadata?.imageUrl === 'string' && /^https:\/\//.test(e.metadata.imageUrl) ? e.metadata.imageUrl : null,
    volumeUsd: micro(e.volumeUsd),
    volume24hUsd: micro(e.volume24hr),
    closeTime: iso(e.metadata?.closeTime) ?? markets.reduce((end:number|null,m:PredictionMarket)=>m.closeTime!==null?Math.min(end??Infinity,m.closeTime):end,null),
    isLive: !!(e.isLive || e.metadata?.isLive),
    markets,
  };
}

/** The live Forecast round: the BTC up/down event whose window contains now (or the next one). */
export function currentRound(events: PredictionEvent[], raw: any[], now: number): ForecastRound | null {
  const rounds = raw.map((e) => {
    const markets = (Array.isArray(e?.markets) ? e.markets : []);
    const open = Math.min(...markets.map((m: any) => secs(m.openTime) ?? Infinity));
    const close = Math.max(...markets.map((m: any) => secs(m.closeTime) ?? 0));
    const ev = events.find((x) => x.eventId === e?.eventId);
    if (!ev || !Number.isFinite(open) || !close) return null;
    return {
      eventId: ev.eventId, title: ev.title, openTime: open, closeTime: close,
      up: ev.markets.find((m) => /-UP$/.test(m.marketId)) ?? null,
      down: ev.markets.find((m) => /-DOWN$/.test(m.marketId)) ?? null,
    } as ForecastRound;
  }).filter((r): r is ForecastRound => !!r && r.closeTime > now).sort((a, b) => a.openTime - b.openTime);
  return rounds.find((r) => r.openTime <= now) ?? rounds[0] ?? null;
}

/**
 * Jupiter's own 15-minute Bitcoin rounds are not always running. The live crypto list carries
 * another 15-minute Bitcoin round, which stands in for it so the tab is never left empty.
 */
export function liveBitcoinRound(events: PredictionEvent[], now: number): ForecastRound | null {
  const rounds = events.flatMap((e): ForecastRound[] => {
    const up = e.markets.find((m) => /^up$/i.test(m.title)), down = e.markets.find((m) => /^down$/i.test(m.title));
    const close = up?.closeTime;
    if (e.interval !== '15m' || !/^bitcoin up or down/i.test(e.title) || !up || !down || !close || close <= now) return [];
    return [{ eventId: e.eventId, title: e.title, openTime: close - 15 * 60_000, closeTime: close, up, down }];
  });
  return rounds.sort((a, b) => a.closeTime - b.closeTime)[0] ?? null;
}

// ---------- perps ----------

export interface PerpMarket {
  asset: PerpAsset;
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  volume24hUsd: number;
  longUtilizationPct: number;
  shortUtilizationPct: number;
  longBorrowRatePct: number;
  shortBorrowRatePct: number;
  openFeePct: number;
}
export interface PerpPosition {
  /** Opened by the demo trend bot rather than by the player. */
  bot?: boolean;
  positionPubkey: string;
  asset: string;
  side: 'long' | 'short';
  sizeUsd: number;
  collateralUsd: number;
  entryPrice: number;
  markPrice: number;
  liquidationPrice: number;
  leverage: number;
  pnlUsd: number;
  pnlPct: number;
}
export interface TopTrader { owner: string; pnlUsd: number; volumeUsd: number }

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function toPosition(p: any): PerpPosition | null {
  if (!p || typeof p.positionPubkey !== 'string') return null;
  // Jupiter's positions answer: dollar amounts are plain strings ("215830.74"), except `collateralUsd`, which is in micro-dollars.
  const mint = p.marketMint ?? p.assetMint;
  const asset = Object.entries(PERP_MARKETS).find(([, m]) => m.mint === mint)?.[0] ?? String(p.asset ?? '?').slice(0, 8);
  return {
    positionPubkey: p.positionPubkey,
    asset,
    side: p.side === 'short' ? 'short' : 'long',
    sizeUsd: num(p.size) || micro(p.sizeUsdDelta) || num(p.sizeUsd),
    collateralUsd: micro(p.collateralUsd) || num(p.collateral),
    entryPrice: num(p.entryPrice ?? p.entryPriceUsd),
    markPrice: num(p.markPrice ?? p.markPriceUsd),
    liquidationPrice: num(p.liquidationPrice ?? p.liquidationPriceUsd),
    leverage: num(p.leverage),
    pnlUsd: num(p.pnlAfterFeesUsd),
    pnlPct: num(p.pnlChangePctAfterFees ?? p.pnlAfterFeesPct),
  };
}

// ---------- client ----------

interface Cached<T> { at: number; value: T }

export class Jupiter {
  private cache = new Map<string, Cached<unknown>>();
  private pending = new Map<string, Promise<unknown>>();
  private lastPredictionCall = 0;
  /** Event titles by market, remembered from listings: a single market only carries its own name. */
  private readonly events = new Map<string, string>();

  constructor(private readonly apiKey: () => string = () => '', private readonly fetchJson: FetchJson = defaultFetch, private readonly now: () => number = Date.now) {}

  private headers(): Record<string, string> {
    const k = this.apiKey();
    return k ? { 'x-api-key': k } : {};
  }

  /** Shares one request between callers and keeps the last good value when Jupiter is down. */
  private async cached<T>(key: string, ttlMs: number, load: () => Promise<T>, staleMs = Infinity): Promise<T> {
    const hit = this.cache.get(key) as Cached<T> | undefined;
    if (hit && this.now() - hit.at < ttlMs) return hit.value;
    let p = this.pending.get(key) as Promise<T> | undefined;
    if (!p) {
      p = load().finally(() => this.pending.delete(key));
      this.pending.set(key, p);
    }
    try {
      const value = await p;
      this.cache.set(key, { at: this.now(), value });
      if (this.cache.size > 200) this.cache.clear();
      return value;
    } catch (e) {
      if (hit && this.now() - hit.at < staleMs) return hit.value;
      throw e;
    }
  }

  eventTitle(marketId: string): string | null {
    return this.events.get(marketId) ?? null;
  }

  private remember(list: PredictionEvent[]) {
    if (this.events.size > 5000) this.events.clear();
    for (const e of list) for (const m of e.markets) this.events.set(m.marketId, e.title);
    return list;
  }

  /** Keyless Prediction API calls are spaced to stay under 0.5 a second. */
  private async prediction(path: string, init?: Parameters<FetchJson>[1]): Promise<any> {
    if (!this.apiKey()) {
      const wait = this.lastPredictionCall + 2100 - Date.now();
      this.lastPredictionCall = Date.now() + Math.max(0, wait);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    return this.fetchJson(PREDICTION_API + path, { ...init, headers: { ...this.headers(), ...(init?.headers ?? {}) } });
  }

  // Prediction reads

  /** The resting bids on both sides of a market, as it stands now. */
  orderbook(marketId: string): Promise<{ yes: unknown; no: unknown } | null> {
    return this.cached('book:' + marketId, 10_000, async () => {
      const d = await this.prediction(`/orderbook/${encodeURIComponent(marketId)}`);
      return d && typeof d === 'object' ? { yes: d.yes, no: d.no } : null;
    }, 60_000);
  }

  trending(limit = 12): Promise<PredictionEvent[]> {
    return this.cached('trending', 60_000, async () => {
      const d = await this.prediction(`/events?filter=trending&includeMarkets=true&start=0&end=${limit}`);
      return this.remember((Array.isArray(d?.data) ? d.data : []).map(toEvent).filter((e: PredictionEvent | null): e is PredictionEvent => !!e && e.markets.some((m) => m.tradable)));
    });
  }

  category(category: string, limit = 12): Promise<PredictionEvent[]> {
    const live=['crypto-live','5m','15m'].includes(category);
    const c = ['sports', 'politics', 'crypto', 'economics', 'culture', 'esports', 'tech'].includes(category) ? category : 'crypto';
    return this.cached('cat:' + category, live?15_000:90_000, async () => {
      const params=new URLSearchParams({category:c,includeMarkets:'true',start:'0',end:String(limit)});
      if(live){params.set('filter','live');params.set('sortBy','beginAt');params.set('sortDirection','desc');}
      if(category==='5m'||category==='15m')params.set('tags',category);
      const d = await this.prediction('/events?'+params);
      return this.remember((Array.isArray(d?.data) ? d.data : []).map(toEvent).filter((e: PredictionEvent | null): e is PredictionEvent => !!e && e.markets.some((m) => m.tradable && (!m.closeTime || m.closeTime>this.now()))));
    });
  }

  forecast(): Promise<ForecastRound | null> {
    return this.cached('forecast', 20_000, async () => {
      const d = await this.prediction('/events?provider=bisonfi&category=crypto&tag=15m&includeMarkets=true');
      const raw = Array.isArray(d?.data) ? d.data : [];
      const own = currentRound(this.remember(raw.map(toEvent).filter(Boolean) as PredictionEvent[]), raw, this.now());
      return own ?? liveBitcoinRound(await this.category('15m'), this.now());
    });
  }

  /** Fresh prices for one market, right before an order. Not cached. */
  async market(marketId: string): Promise<PredictionMarket> {
    if (!/^[A-Za-z0-9_-]{3,120}$/.test(marketId)) throw new JupiterError('Unknown market.', 400);
    const m = toMarket(await this.prediction('/markets/' + encodeURIComponent(marketId)));
    if (!m) throw new JupiterError('Jupiter does not list that market.', 404);
    // A position bought on this price can be valued from it at once, without another spaced call.
    this.cache.set('market:' + marketId, { at: this.now(), value: m });
    return m;
  }

  /** A market's recent state, for valuing positions. Orders use `market`, which is never cached. */
  marketCached(marketId: string, ttlMs = 20_000): Promise<PredictionMarket> {
    return this.cached('market:' + marketId, ttlMs, () => this.market(marketId));
  }

  trades(): Promise<PredictionTrade[]> {
    return this.cached('trades', 30_000, async () => {
      const d = await this.prediction('/trades');
      const list = Array.isArray(d?.data) ? d.data : Array.isArray(d) ? d : [];
      // Wallet addresses in Jupiter's feed are never passed on to the screens.
      return list.slice(0, 12).map((t: any) => ({
        at: secs(t.timestamp) ?? this.now(),
        marketTitle: String(t.marketTitle ?? '').slice(0, 60),
        eventTitle: String(t.eventTitle ?? '').slice(0, 60),
        side: t.side === 'no' ? 'no' : 'yes',
        action: t.action === 'sell' ? 'sold' : 'bought',
        usd: micro(t.amountUsd),
      })).filter((t: PredictionTrade) => t.marketTitle || t.eventTitle);
    });
  }

  positions(owner: string): Promise<any[]> {
    return this.prediction('/positions?ownerPubkey=' + encodeURIComponent(owner)).then((d) => (Array.isArray(d?.data) ? d.data : []));
  }

  /** One wallet's past orders, claims and losses, as Jupiter lists them. */
  history(owner: string): Promise<any[]> {
    return this.cached('history:' + owner, 10_000, async () => {
      const d = await this.prediction('/history?ownerPubkey=' + encodeURIComponent(owner) + '&start=0&end=200');
      return Array.isArray(d?.data) ? d.data : [];
    });
  }

  // Prediction writes

  buildOrder(body: { ownerPubkey: string; marketId: string; isYes: boolean; isBuy: boolean; depositAmount?: string; positionPubkey?: string; contractsMicro?: string }) {
    return this.prediction('/orders', { method: 'POST', body: { ...body, depositMint: USDC_MINT } });
  }

  buildClaim(positionPubkey: string, ownerPubkey: string) {
    return this.prediction(`/positions/${encodeURIComponent(positionPubkey)}/claim`, { method: 'POST', body: { ownerPubkey } });
  }

  executePrediction(signedTransaction: string, context: unknown) {
    return this.prediction('/execute', { method: 'POST', body: { signedTransaction, context } });
  }

  // Perps reads

  perpMarkets(): Promise<PerpMarket[]> {
    return this.cached('perps', 3_000, async () => {
      // All three markets at once; one failing must not blank the others.
      const rows = await Promise.all((Object.entries(PERP_MARKETS) as [PerpAsset, (typeof PERP_MARKETS)[PerpAsset]][]).map(async ([asset, m]) => {
        const [s, p] = await Promise.all([this.fetchJson(`${PERPS_API}/market-stats?mint=${m.mint}`).catch(() => null), this.fetchJson(`${PERPS_API}/pool-info?mint=${m.mint}`).catch(() => null)]);
        if (!s || !(num(s?.price) > 0)) return null;
        return {
          asset, price: num(s?.price), change24hPct: num(s?.priceChange24H), high24h: num(s?.priceHigh24H), low24h: num(s?.priceLow24H), volume24hUsd: num(s?.volume),
          longUtilizationPct: num(p?.longUtilizationPercent), shortUtilizationPct: num(p?.shortUtilizationPercent),
          longBorrowRatePct: num(p?.longBorrowRatePercent), shortBorrowRatePct: num(p?.shortBorrowRatePercent), openFeePct: num(p?.openFeePercent),
        } as PerpMarket;
      }));
      const out = rows.filter((r): r is PerpMarket => !!r);
      if (!out.length) throw new JupiterError('Jupiter perps market data is unavailable.');
      return out;
    });
  }

  /** One asset's price, at most three seconds old. */
  perpPrice(asset: PerpAsset): Promise<number> {
    return this.cached('price:' + asset, 3000, async () => {
      const price = num((await this.fetchJson(`${PERPS_API}/market-stats?mint=${PERP_MARKETS[asset].mint}`))?.price);
      if (!(price > 0)) throw new JupiterError('Jupiter has no price for ' + asset + ' right now.');
      return price;
    }, 30_000);
  }

  jlp(): Promise<{ aumUsd: number; aprPct: number; priceUsd: number }> {
    return this.cached('jlp', 120_000, async () => {
      const d = await this.fetchJson(`${PERPS_API}/jlp-info`);
      return { aumUsd: num(d?.aumUsdFormatted), aprPct: num(d?.jlpAprPct), priceUsd: num(d?.jlpPriceUsdFormatted) };
    });
  }

  topTraders(asset: PerpAsset = 'SOL'): Promise<TopTrader[]> {
    return this.cached('top:' + asset, 600_000, async () => {
      const now = new Date(this.now());
      const jan1 = Date.UTC(now.getUTCFullYear(), 0, 1);
      const week = Math.max(1, Math.ceil(((now.getTime() - jan1) / 86_400_000 + new Date(jan1).getUTCDay() + 1) / 7));
      // The newest week may be refused ("future week") or empty early on, so fall back to the weeks before it.
      let d: any = null;
      for (const w of [week, week - 1, week - 2]) {
        if (w < 1) break;
        try {
          d = await this.fetchJson(`${PERPS_API}/top-traders?marketMint=${PERP_MARKETS[asset].mint}&year=${now.getUTCFullYear()}&week=${w}`);
        } catch { d = null; }
        if (d?.topTradersByPnl?.length) break;
      }
      return (Array.isArray(d?.topTradersByPnl) ? d.topTradersByPnl : []).slice(0, 8).map((t: any) => ({ owner: String(t.owner), pnlUsd: micro(t.totalPnlUsd), volumeUsd: micro(t.totalVolumeUsd) }));
    });
  }

  /** A wallet's open positions. Screens may see an answer up to two seconds old; anything that acts on them asks for `fresh`. */
  perpPositions(owner: string, fresh = false): Promise<PerpPosition[]> {
    return this.cached('perp-pos:' + owner, fresh ? 0 : 2_000, async () => {
      const d = await this.fetchJson(`${PERPS_API}/positions?walletAddress=${encodeURIComponent(owner)}`);
      return (Array.isArray(d?.dataList) ? d.dataList : []).map(toPosition).filter((p: PerpPosition | null): p is PerpPosition => !!p);
    }, fresh ? 0 : 10_000); // a failure is an error for anything that acts on positions
  }

  perpTrades(owner: string): Promise<any[]> {
    return this.cached('perp-trades:' + owner, 10_000, async () => {
      const d = await this.fetchJson(`${PERPS_API}/trades?walletAddress=${encodeURIComponent(owner)}&start=0&end=100`);
      return Array.isArray(d?.dataList) ? d.dataList : [];
    });
  }

  // Perps writes

  buildIncrease(body: { walletAddress: string; asset: PerpAsset; side: 'long' | 'short'; usdcMicro: bigint; leverage: number }) {
    const market = PERP_MARKETS[body.asset].mint;
    return this.fetchJson(`${PERPS_API}/positions/increase`, {
      method: 'POST',
      body: {
        walletAddress: body.walletAddress, marketMint: market, inputMint: USDC_MINT,
        // Longs are backed by the asset itself, shorts by USDC, as on jup.ag.
        collateralMint: body.side === 'long' ? market : USDC_MINT,
        collateralTokenDelta: body.usdcMicro.toString(), leverage: body.leverage.toFixed(1), maxSlippageBps: '200', side: body.side,
      },
    });
  }

  buildClose(walletAddress: string, positionPubkey: string) {
    return this.fetchJson(`${PERPS_API}/positions/decrease`, {
      method: 'POST',
      body: { walletAddress, positionPubkey, receiveToken: 'USDC', entirePosition: true, maxSlippageBps: '200' },
    });
  }

  executePerps(action: 'increase-position' | 'decrease-position', serializedTxBase64: string) {
    return this.fetchJson(`${PERPS_API}/transaction/execute`, { method: 'POST', body: { action, serializedTxBase64 } });
  }

  // Swap: SOL → USDC so players can fund trades

  async swapToUsdc(owner: string, lamports: bigint, slippageBps = 100): Promise<{ transaction: string; outUsdcMicro: bigint; lastValidBlockHeight: number }> {
    const q = await this.fetchJson(`${SWAP_API}/quote?inputMint=${WSOL_MINT}&outputMint=${USDC_MINT}&amount=${lamports}&slippageBps=${slippageBps}`);
    if (!q?.outAmount) throw new JupiterError('Jupiter could not price that swap.');
    const s = await this.fetchJson(`${SWAP_API}/swap`, { method: 'POST', body: { quoteResponse: q, userPublicKey: owner, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true } });
    if (typeof s?.swapTransaction !== 'string') throw new JupiterError('Jupiter did not return a swap transaction.');
    return { transaction: s.swapTransaction, outUsdcMicro: BigInt(String(q.otherAmountThreshold ?? q.outAmount)), lastValidBlockHeight: Number(s.lastValidBlockHeight ?? 0) };
  }
}

async function defaultFetch(url: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }): Promise<any> {
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: { accept: 'application/json', ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(init?.headers ?? {}) },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    const code = typeof data?.code === 'string' ? data.code : undefined;
    // Jupiter's own messages are short and player-safe ("Collateral size must be at least $10").
    const message = typeof data?.message === 'string' && data.message.length < 200 ? data.message : `Jupiter answered ${res.status}.`;
    throw new JupiterError(code === 'unsupported_region' ? 'Jupiter does not allow prediction trading from this server’s region.' : message, res.status >= 500 ? 502 : 400, code);
  }
  return data;
}
