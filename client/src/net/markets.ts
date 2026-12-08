import { inPmAmmHall } from '@afterlife/shared';
import {privyAccessToken,tradingApi,type TradingStatus} from './trading';
import { create } from 'zustand';
import { isReal, useAccountMode } from './accountMode';
import { useUI } from '../game/store';

/**
 * Friends' prediction markets: YES/NO questions asked in the pm-AMM Hall and traded on pm-AMM.
 * A demo account uses the devnet markets service and its test USDC (`/demo-markets/*`); a real-money
 * player uses `/markets/*`, where the server signs with their Privy wallet. The game session proves
 * which player is asking.
 */
export type MarketPhase = 'betting' | 'trading' | 'awaiting' | 'proposed' | 'voting' | 'decided' | 'refunding' | 'practice' | 'closed';
export type Outcome = 'yes' | 'no' | 'void';
export type TradeAction = 'buyYes' | 'buyNo' | 'sellYes' | 'sellNo';

export interface MarketView {
  id: string;
  kind: 'friends' | 'price';
  question: string;
  phase: MarketPhase;
  outcome: Outcome | null;
  creator: string;
  mineCreated: boolean;
  commitEnd: number;
  marketEnd: number;
  disputeUntil: number | null;
  voteUntil: number | null;
  proposed: Outcome | null;
  disputeReason: string | null;
  disputedBy: string | null;
  price: { symbol: string; threshold: number } | null;
  stakes: { yes: number; no: number; pot: number; people: number };
  chanceYes: number;
  my: { side: 'yes' | 'no' | null; staked: number; isStaker: boolean; vote: Outcome | null; canPropose: boolean; canDispute: boolean; canVote: boolean };
  votes: number;
  links: { vault: string; market: string | null };
  launched: boolean;
  tradable: boolean;
}
export interface MarketStatus {sharedWallet:boolean;network:'mainnet-beta'|'devnet';ready:boolean}
export interface MarketQuote {quoteId:string;expiresAt:number;summary:{title:string;description:string;fee:string;spendUsdc:number;expectedOut?:number}}
export interface MarketWallet { address: string; explorer: string; usdc: number; sol: number; network: string }
export interface Holding { id: string; question: string; yes: number; no: number }
export interface Activity { id: number; at: number; market_id: string | null; text: string }

export async function marketsApi<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const token = useUI.getState().session?.token;
  const real = isReal();
  if(real && method==='POST'){
    if(!useMarkets.getState().marketStatus?.sharedWallet)throw new Error('Real-money pm-AMM markets are not available on this server.');
    const status=await tradingApi<TradingStatus>('GET','status');
    const privyToken=status.privyAppId?await privyAccessToken(status.privyAppId):null;
    if(!privyToken)throw new Error('Sign in to your shared Privy wallet first.');
    body={...(body as Record<string,unknown>),privyToken};
  }
  const res = await fetch((real ? '/markets/' : '/demo-markets/') + path, {
    method,
    headers: { authorization: 'Bearer ' + (token ?? ''), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).catch(() => null);
  if (!res) throw new Error('The markets service is not reachable right now.');
  if (!String(res.headers.get('content-type') ?? '').includes('application/json')) throw new Error('Prediction markets are not running on this server yet.');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Request failed.');
  return data as T;
}

export const requestId = () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);

/** Interior screen on the north wall of the pm-AMM Hall, facing the entrance. */
export const MARKETS_BOARD = { x: 0, y: 3.27, z: -89.5, ry: 0, width: 10.8, height: 6.075 } as const;
export const nearMarketsBoard = (zone: string, x: number, z: number, range = 4) =>
  zone === 'sol-resort' && inPmAmmHall(x,z) && (x - MARKETS_BOARD.x) ** 2 + (z - MARKETS_BOARD.z) ** 2 <= range * range;

export const phaseLabel = (m: MarketView): string => {
  switch (m.phase) {
    case 'betting': return 'Staking open';
    case 'trading': return 'Trading live';
    case 'awaiting': return m.kind === 'price' ? 'Settling from Pyth' : 'Waiting for result';
    case 'proposed': return `Reported ${m.proposed?.toUpperCase()}`;
    case 'voting': return 'Disputed · voting';
    case 'decided': return `${m.outcome?.toUpperCase()} · paying out`;
    case 'refunding': return 'Refunding stakes';
    case 'practice': return 'Practice round · stakes returned';
    case 'closed': return `Closed · ${m.outcome?.toUpperCase() ?? ''}`;
  }
};

export const timeLeft = (until: number | null | undefined, now = Date.now()): string => {
  const s = Math.max(0, Math.round(((until ?? 0) - now) / 1000));
  if (s >= 86_400) return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  if (s >= 60) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${s}s`;
};

/** The deadline that matters right now for a market, if any. */
export const nextDeadline = (m: MarketView): number | null =>
  m.phase === 'betting' ? m.commitEnd : m.phase === 'trading' ? m.marketEnd : m.phase === 'proposed' ? m.disputeUntil : m.phase === 'voting' ? m.voteUntil : null;

interface LiveMarkets {
  markets: MarketView[];
  wallet: MarketWallet | null;
  marketStatus: MarketStatus | null;
  error: string;
  offline: boolean;
  lastFeed: number;
  updatedAt: number;
  set: (patch: Partial<LiveMarkets>) => void;
}

/** One shared poll feeds the panel, the odds board and the announcements. */
export const useMarkets = create<LiveMarkets>((set) => ({
  markets: [], wallet: null, marketStatus: null, error: '', offline: false, lastFeed: -1, updatedAt: 0,
  set: (patch) => set(patch),
}));

/** Switching between demo and real money drops everything read with the other one. */
useAccountMode.subscribe((now, before) => {
  if ((now.mode === 'real') !== (before.mode === 'real')) useMarkets.getState().set({ markets: [], wallet: null, marketStatus: null, error: '', offline: false, lastFeed: -1, updatedAt: 0 });
});

/** An answer that arrives after the player switched accounts belongs to the other one: ignore it. */
const stillIn = (real: boolean) => isReal() === real;

/** Call It Arena's rounds share the test-money service. They belong to that building, not to this hall. */
const arenaRounds = new Set<string>();

export async function refreshMarkets() {
  const real = isReal();
  try {
    // Only the real-money service reports a status; the devnet one has none.
    const marketStatus = real ? await marketsApi<MarketStatus>('GET', 'status').catch(() => null) : null;
    if (!stillIn(real)) return;
    useMarkets.getState().set({ marketStatus });
    const all = await marketsApi<(MarketView & { house?: boolean })[]>('GET', 'list');
    for (const m of all) if (m.house) arenaRounds.add(m.id);
    const markets = all.filter((m) => !m.house);
    if (stillIn(real)) useMarkets.getState().set({ markets, error: '', offline: false, updatedAt: Date.now() });
  } catch (e) {
    const message = (e as Error).message;
    if (stillIn(real)) useMarkets.getState().set({ error: message, offline: /not running|not reachable/.test(message) });
  }
}

export async function refreshWallet() {
  const real = isReal();
  try {
    const wallet = await marketsApi<MarketWallet>('GET', 'wallet');
    if (stillIn(real)) useMarkets.getState().set({ wallet });
  } catch { if (stillIn(real)) useMarkets.getState().set({ wallet: null }); }
}

/**
 * Announcements: new activity is shown to players near the board, and to anyone with a stake in
 * that market wherever they are in the resort.
 */
export async function pollFeed(isNearby: () => boolean) {
  const s = useMarkets.getState();
  let items: Activity[];
  const real = isReal();
  try { items = await marketsApi<Activity[]>('GET', 'feed?after=' + Math.max(0, s.lastFeed)); } catch { return; }
  if (!stillIn(real)) return;
  if (!items.length) { if (s.lastFeed < 0) s.set({ lastFeed: 0 }); return; }
  const newest = Math.max(...items.map((a) => a.id));
  if (s.lastFeed >= 0) {
    const mine = new Set(s.markets.filter((m) => m.my.isStaker || m.mineCreated).map((m) => m.id));
    const near = isNearby();
    for (const a of items.slice().reverse()) {
      if (Date.now() - a.at > 120_000 || (a.market_id && arenaRounds.has(a.market_id))) continue;
      if (near || (a.market_id && mine.has(a.market_id))) useUI.getState().toast('🔮 ' + a.text);
    }
  }
  s.set({ lastFeed: newest });
}
