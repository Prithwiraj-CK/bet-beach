import { create } from 'zustand';
import { inArena } from '@afterlife/shared';
import { useUI } from '../game/store';
import { local } from '../game/state';

/**
 * Call It Arena's rounds: YES/NO calls staked with test USDC on Solana devnet and traded on pm-AMM.
 * Always the devnet markets service, through `/demo-markets/*`; never the real-money `/markets/*`
 * desk. The game session proves which player is asking.
 */
const BASE = '/demo-markets/';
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
  /** One of the arena's own short SOL rounds. */
  house: boolean;
  commitEnd: number;
  marketEnd: number;
  disputeUntil: number | null;
  voteUntil: number | null;
  proposed: Outcome | null;
  disputeReason: string | null;
  disputedBy: string | null;
  price: { symbol: string; threshold: number } | null;
  /** The 5-minute window a round is on: YES means SOL goes up. `upChance` is Jupiter's own market, while it runs. */
  jupiter: { start: number; end: number; upChance: number | null } | null;
  stakes: { yes: number; no: number; pot: number; people: number };
  chanceYes: number;
  my: { side: 'yes' | 'no' | null; staked: number; isStaker: boolean; bought: 'yes' | 'no' | null; vote: Outcome | null; canPropose: boolean; canDispute: boolean; canVote: boolean };
  votes: number;
  links: { vault: string; market: string | null };
  launched: boolean;
  tradable: boolean;
}
export interface MarketWallet { address: string; explorer: string; usdc: number; sol: number; network: string }
export interface Holding { id: string; question: string; yes: number; no: number }
export interface Activity { id: number; at: number; market_id: string | null; text: string; kind: string; who: string | null; usdc: number | null }
export interface Leader { name: string; points: number; calls: number; wins: number; contrarianWins: number; hitRate: number; net: number; streak: number }
export interface LivePrice { symbol: string; price: number; confidence: number; publishTime: number; ageSecs: number }
export interface MarketStats {
  players: number; traders: number; markets: number; launched: number; closed: number; inArenaNow: number;
  /** When the next arena SOL round can start. */
  nextRoundAt?: number;
  stakes: { count: number; usdc: number }; trades: { count: number; usdc: number; fees: number }; payouts: { count: number; usdc: number };
  /** The arena's 5% of winnings: its only income. */
  arenaFees?: { count: number; usdc: number };
  recent: { kind: string; sig: string; at: number; usdc: number | null; link: string }[];
}

export async function marketsApi<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const token = useUI.getState().session?.token;
  const res = await fetch(BASE + path, {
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

/** True while this player is inside Call It Arena, the markets' home. */
export const playerInArena = () => useUI.getState().zone === 'sol-resort' && inArena(local.rx, local.rz);

/** A link that previews the question in chat apps and opens it in the resort. */
export const shareLink = (id: string) => new URL(BASE + 'share/' + encodeURIComponent(id), location.origin).toString();

/** The question the arena's big screen and the YES/NO floor are about right now. */
export function featuredMarket(markets: MarketView[], now = Date.now()): MarketView | null {
  const open = markets.filter((m) => m.phase === 'betting' && m.commitEnd - now > 3000);
  const live = markets.filter((m) => m.phase === 'trading' && m.tradable);
  const best = (list: MarketView[]) => list.slice().sort((a, b) => Number(a.house) - Number(b.house) || b.stakes.people - a.stakes.people || b.stakes.pot - a.stakes.pot)[0];
  return best(open) ?? best(live) ?? markets.find((m) => m.phase !== 'closed') ?? null;
}

/** The round whose window is running now, as opposed to the one still taking stakes. */
export const runningRound = (markets: MarketView[], now = Date.now()): MarketView | null =>
  markets.find((m) => m.jupiter && m.jupiter.start <= now && m.phase !== 'closed') ?? null;

/** Whether the player's side is ahead right now: Jupiter's odds for a 5-minute round, otherwise the price or odds. */
export function winningNow(m: MarketView, live: LivePrice | null): boolean | null {
  if (!m.my.side) return null;
  if (m.jupiter) {
    const up = m.jupiter.upChance, now = Date.now();
    if (up === null || up === 0.5 || now < m.jupiter.start || now >= m.jupiter.end) return null;
    return (up > 0.5) === (m.my.side === 'yes');
  }
  if (m.price && live && live.symbol === m.price.symbol) return (live.price > m.price.threshold) === (m.my.side === 'yes');
  if (m.chanceYes === 50) return null;
  return (m.chanceYes > 50) === (m.my.side === 'yes');
}

export const phaseLabel = (m: MarketView): string => {
  switch (m.phase) {
    case 'betting': return 'Staking open';
    case 'trading': return m.jupiter && Date.now() >= m.jupiter.end ? 'Waiting for Jupiter' : 'Trading live';
    case 'awaiting': return m.jupiter ? 'Waiting for Jupiter' : m.kind === 'price' ? 'Settling from Pyth' : 'Waiting for result';
    case 'proposed': return `Reported ${m.proposed?.toUpperCase()}`;
    case 'voting': return 'Disputed · voting';
    case 'decided': return `${m.outcome?.toUpperCase()} · paying out`;
    case 'refunding': return 'Refunding stakes';
    case 'practice': return 'Practice · for points';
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
export const nextDeadline = (m: MarketView): number | null => {
  if (m.phase === 'betting') return m.commitEnd;
  // A round counts down to the end of its window, not to the on-chain market's own end.
  if (m.phase === 'trading' || m.phase === 'practice') return !m.jupiter ? m.marketEnd : Date.now() < m.jupiter.end ? m.jupiter.end : null;
  return m.phase === 'proposed' ? m.disputeUntil : m.phase === 'voting' ? m.voteUntil : null;
};

const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
/** The server names rounds in UTC; the player reads them in their own time. */
const localTitles = new Map<string, string>();
function inLocalTime(m: MarketView): MarketView {
  if (!m.jupiter) return m;
  const question = `Will SOL go up ${clockTime(m.jupiter.start)} – ${clockTime(m.jupiter.end)}?`;
  localTitles.set(m.question, question);
  while (localTitles.size > 60) localTitles.delete(localTitles.keys().next().value!);
  return { ...m, question };
}
const localText = (text: string) => { let out = text; for (const [utc, local] of localTitles) out = out.split(utc).join(local); return out; };

interface LiveMarkets {
  markets: MarketView[];
  wallet: MarketWallet | null;
  error: string;
  offline: boolean;
  lastFeed: number;
  updatedAt: number;
  leaders: Leader[];
  stats: MarketStats | null;
  price: LivePrice | null;
  set: (patch: Partial<LiveMarkets>) => void;
}

/** One shared poll feeds the panel, the odds board and the announcements. */
export const useMarkets = create<LiveMarkets>((set) => ({
  markets: [], wallet: null, error: '', offline: false, lastFeed: -1, updatedAt: 0, leaders: [], stats: null, price: null,
  set: (patch) => set(patch),
}));

export async function refreshMarkets() {
  try {
    const all = await marketsApi<MarketView[]>('GET', 'list' + (playerInArena() ? '?arena=1' : ''));
    // The arena shows its own rounds only. Questions asked in the pm-AMM Hall stay in that hall.
    const markets = all.filter((m) => m.house && m.jupiter).map(inLocalTime);
    useMarkets.getState().set({ markets, error: '', offline: false, updatedAt: Date.now() });
  } catch (e) {
    const message = (e as Error).message;
    useMarkets.getState().set({ error: message, offline: /not running|not reachable/.test(message) });
  }
}

/** The arena's walls: leaderboard, numbers and the live SOL price. */
export async function refreshArena(withPrice: boolean) {
  const s = useMarkets.getState();
  const [leaders, stats, price] = await Promise.all([
    marketsApi<Leader[]>('GET', 'leaderboard').catch(() => s.leaders),
    fetch(BASE + 'stats').then((r) => (r.ok ? (r.json() as Promise<MarketStats>) : s.stats)).catch(() => s.stats),
    withPrice ? marketsApi<LivePrice>('GET', 'price?symbol=SOL').catch(() => s.price) : Promise.resolve(s.price),
  ]);
  s.set({ leaders, stats, price });
}

export async function refreshPrice() {
  try { useMarkets.getState().set({ price: await marketsApi<LivePrice>('GET', 'price?symbol=SOL') }); } catch { /* keep the last price */ }
}

/** Someone was paid: the arena celebrates. Listeners are the 3D coin bursts and the win banner. */
export type WinEvent = { who: string; usdc: number; question: string; mine: boolean; marketId: string; side: 'yes' | 'no' | null; house: boolean };
const winListeners = new Set<(e: WinEvent) => void>();
export const onWin = (fn: (e: WinEvent) => void) => { winListeners.add(fn); return () => { winListeners.delete(fn); }; };

export async function refreshWallet() {
  try { useMarkets.getState().set({ wallet: await marketsApi<MarketWallet>('GET', 'wallet') }); } catch { /* the panel shows list errors */ }
}

/**
 * Announcements about the arena's rounds, only to players inside the arena: nothing from here pops up
 * anywhere else in the resort.
 */
export async function pollFeed(isNearby: () => boolean) {
  const s = useMarkets.getState();
  let items: Activity[];
  try { items = await marketsApi<Activity[]>('GET', 'feed?after=' + Math.max(0, s.lastFeed)); } catch { return; }
  if (!items.length) { if (s.lastFeed < 0) s.set({ lastFeed: 0 }); return; }
  const newest = Math.max(...items.map((a) => a.id));
  if (s.lastFeed >= 0 && isNearby()) {
    const ours = new Map(useMarkets.getState().markets.map((m) => [m.id, m]));
    const ui = useUI.getState(), me = ui.players[ui.myId]?.name;
    for (const a of items.slice().reverse()) {
      const round = a.market_id ? ours.get(a.market_id) : undefined;
      if (!round || Date.now() - a.at > 120_000) continue;
      if (a.kind === 'win' && a.who) {
        const event: WinEvent = { who: a.who, usdc: a.usdc ?? 0, question: round.question, mine: a.who === me, marketId: round.id, side: round.outcome === 'yes' || round.outcome === 'no' ? round.outcome : null, house: round.house };
        for (const fn of winListeners) fn(event);
        if (!event.mine) ui.toast(event.usdc > 0 ? `🏆 ${a.who} won ${event.usdc.toFixed(2)} test USDC` : `🏆 ${a.who} called it in a practice round`);
        continue;
      }
      // The result line is enough; the price check and payout lines live in the panel's activity.
      if (/^(Pyth |Paid out:|Nobody called )/.test(a.text)) continue;
      ui.toast('🔮 ' + localText(a.text));
    }
  }
  s.set({ lastFeed: newest });
}
