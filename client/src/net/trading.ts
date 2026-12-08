import { useUI } from '../game/store';
import { isReal } from './accountMode';
import { create } from 'zustand';

/**
 * Talks to the local trading service through the game's own address (`/trading/*`, proxied like
 * Nakama's `/v2`). The game session proves which player is asking; a Privy login proves the player
 * owns the wallet, and is required again for every action that moves money.
 */
export interface QuoteSummary {
  /** Play money: confirmed on the demo desk, with no wallet. */
  demo?: true;
  kind: string;
  hall: Hall | 'wallet';
  title: string;
  poolName?: string;
  description: string;
  fee: { totalMicro: string; treasuryMicro: string; referrerMicro: string; basis: string; basisMicro: string; owedMicro?: string; referralNote?: string; jupiterUsd?: string };
  spendMicro: string;
  spendLamports: string;
  details: Record<string, string>;
  expiresAt: number;
  warnings: string[];
}
export interface QuoteResult { quoteId: string; status: string; summary: QuoteSummary; signatures?: string[]; error?: string }
export interface TradingAccount {
  address: string;
  adult: boolean;
  riskAccepted: boolean;
  referralCode: string;
  referredBy: string | null;
  withdrawAddress: string | null;
  referrals: { players: number; lamports: number };
  spentTodayMicro: string;
  owedFeeMicro: string;
}
export interface TradingStatus {
  tvShare?: boolean;
  demo?: { startMicro: string };
  ready: { wallets: boolean; trading: boolean; missing: string[] };
  privyAppId: string | null;
  account: TradingAccount | null;
  fees: { predictPercent: string; perpsPercent: string; referralSharePercent: string };
  limits: { maxTradeUsd: number; maxDailyUsd: number; maxLeverage: number; maxDailySol: number };
}
export interface WalletView { address: string; solLamports: string; usdcMicro: string; tokens: { mint: string; amount: string; decimals: number }[] }

// ---------- Prediction Hall ----------
export interface PredictionMarket { marketId: string; title: string; status: string; provider: string; yes: number; buyYesUsd: number; buyNoUsd: number; sellYesUsd: number; sellNoUsd: number; closeTime: number | null; volumeUsd: number; tradable: boolean; token?: string }
export interface PredictionEvent { interval?: '5m'|'15m'|null; eventId: string; title: string; category: string; imageUrl: string | null; volumeUsd: number; volume24hUsd: number; closeTime: number | null; isLive: boolean; markets: PredictionMarket[] }
export interface ForecastRound { eventId: string; title: string; openTime: number; closeTime: number; up: PredictionMarket | null; down: PredictionMarket | null }
export interface PredictionPosition { label?: string; outcome?: string | null; waiting?: boolean; position: string; marketId: string; title: string; eventTitle: string; side: 'yes' | 'no'; contracts: number; costUsd: number; valueUsd: number; pnlUsd: number; claimable: boolean; claimed: boolean }
export const PREDICT_CATEGORIES = ['crypto-live', '5m', '15m', 'trending', 'sports', 'politics', 'crypto', 'economics', 'culture'] as const;

// ---------- Perps Arena ----------
export type PerpAsset = 'SOL' | 'ETH' | 'BTC';
export interface BotTrade { id: string; asset: string; side: 'long' | 'short'; action: 'open' | 'close'; at: number; price: number | null; sizeUsd: number | null; pnlUsd: number | null; reason: 'flip' | 'stop' | 'off' | 'kill' | 'you' | 'liquidated' | null }
export interface BotReport { realizedUsd: number; closed: number; wins: number; losses: number; trades: BotTrade[] }
export interface BotMarket { close: number; average: number; points: { t: number; p: number }[] }
export interface TrendStatus {
  smaLength: number; maxLeverage: number; stopLossPercent: number;
  assets: { asset: PerpAsset; enabled: boolean; leverage: number; lastDay: string | null; lastSignal: 'long' | 'short' | null; market?: BotMarket | null }[];
  /** The bot's open positions and past trades; sent when the screen asks, not after a switch is changed. */
  open?: PerpPosition[]; report?: BotReport;
}
export interface RealTrendStatus {
  asset: 'SOL'; capUsd: number; minUsd: number; smaLength: number; stopLossPercent: number; consentVersion: number; paused: boolean;
  enabled: boolean; state: 'idle' | 'opening' | 'open' | 'closing' | 'frozen'; side: 'long' | 'short' | null; collateralUsd: number | null;
  lastSignal: 'long' | 'short' | null; lastDay: string | null; note: string | null; live: { side: 'long' | 'short'; pnlUsd: number; pnlPct: number; sizeUsd: number; collateralUsd: number; entryPrice: number; markPrice: number; liquidationPrice: number; leverage: number } | null;
  report?: BotReport | null; market?: BotMarket | null;
}
export interface PerpMarket { asset: PerpAsset; price: number; change24hPct: number; high24h: number; low24h: number; volume24hUsd: number; longUtilizationPct: number; shortUtilizationPct: number; longBorrowRatePct: number; shortBorrowRatePct: number; openFeePct: number }
export interface PerpPosition { /** Opened by the demo trend bot. */ bot?: boolean; positionPubkey: string; asset: string; side: 'long' | 'short'; sizeUsd: number; collateralUsd: number; entryPrice: number; markPrice: number; liquidationPrice: number; leverage: number; pnlUsd: number; pnlPct: number }

/** A failure that usually clears by itself: a network blip, a slow Jupiter, or the server restarting for an update. */
export class PassingError extends Error {}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function tradingApi<T>(method: 'GET' | 'POST', path: string, body?: unknown, token = useUI.getState().session?.token): Promise<T> {
  // Only reading is ever repeated. An order sent twice could be placed twice.
  const reading = method === 'GET';
  for (let attempt = 0; ; attempt++) {
    let slow = false;
    const res = await fetch('/trading/' + path, {
      method,
      headers: { authorization: 'Bearer ' + (token ?? ''), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      // A request that never answers must not freeze a screen or a desk for good. The server waits up to
      // 15 s for Jupiter, so the game waits longer than that and shows the server's own answer.
      signal: AbortSignal.timeout(reading ? 20_000 : 30_000),
    }).catch((e) => { slow = (e as Error)?.name === 'TimeoutError'; return null; });
    const json = !!res && String(res.headers.get('content-type') ?? '').includes('application/json');
    // A dropped connection, or a restart answering 5xx without JSON for a few seconds: try again quietly.
    const passing = res ? !json && res.status >= 500 : !slow;
    if (passing && reading && attempt < 2) { await pause(attempt ? 2500 : 700); continue; }
    if (!res) {
      if (slow && !reading) throw new PassingError('No answer yet. Check your open positions before trying again.');
      throw new PassingError(slow ? 'The trading service is slow to answer right now.' : 'The trading service is not reachable right now.');
    }
    if (!json) {
      if (res.status >= 500) throw new PassingError('The game server is restarting. Try again in a few seconds.');
      // A server without the trading service answers with the game's web page instead of JSON.
      throw new Error('The trading desk is not running on this server yet.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : res.status === 404 ? 'The trading service is not running on this server.' : 'Request failed.');
    return data as T;
  }
}

/** A finished trade, for the desk's Closed tab. */
export interface ClosedTrade {
  id: string;
  title: string;
  detail: string;
  outcome: string;
  paidUsd: number | null;
  backUsd: number | null;
  pnlUsd: number;
  at: number;
}

export interface DemoAccount {
  startMicro: string;
  cashMicro: string;
  openValueMicro: string;
  equityMicro: string;
  history: { title: string; outcome: string; costMicro: string; backMicro: string; at: number }[];
}

/** Quotes and positions, from the demo desk unless the player has picked real money. */
export const deskApi = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => tradingApi<T>(method, (isReal() ? '' : 'demo/') + path, body);

/** The demo account's balance, shown on every desk. */
export const useDemo = create<{ account: DemoAccount | null }>(() => ({ account: null }));
export async function refreshDemo() {
  try { useDemo.setState({ account: await tradingApi<DemoAccount>('GET', 'demo/account') }); } catch { /* the desk shows its own errors */ }
}

/** Open positions, polled while a desk is open so profit and loss move as prices do. */
export const usePositions = create<{ predict: PredictionPosition[] | null; perps: PerpPosition[] | null; fresh: string[]; error: string }>(() => ({ predict: null, perps: null, fresh: [], error: '' }));
let positionsEpoch = 0;
/** Forgets what was shown: the demo and the real account never share a list. */
export function resetPositions() {
  positionsEpoch++;
  usePositions.setState({ predict: null, perps: null, fresh: [], error: '' });
}
const asked: Record<Hall, number> = { predict: 0, perps: 0 };
const shownTurn: Record<Hall, number> = { predict: 0, perps: 0 };
const missed: Record<Hall, number> = { predict: 0, perps: 0 };
/** After a trade the position takes a few seconds to appear (a real one waits for Jupiter's keeper), so look again soon, a few times. */
export function refreshSoon(hall: Hall) {
  for (const ms of [1500, 4000, 8000, 14000]) window.setTimeout(() => void refreshPositions(hall), ms);
}
export async function refreshPositions(hall: Hall) {
  const epoch = positionsEpoch, turn = ++asked[hall];
  // An answer older than the one on screen is dropped, or a closed position would come back. A slow
  // answer still counts while nothing newer has arrived, so a busy Jupiter cannot leave the list empty.
  const stale = () => epoch !== positionsEpoch || turn < shownTurn[hall];
  try {
    const rows = await deskApi<(PredictionPosition | PerpPosition)[]>('GET', hall + '/positions');
    missed[hall] = 0;
    if (stale()) return;
    shownTurn[hall] = turn;
    const id = (r: PredictionPosition | PerpPosition) => ('positionPubkey' in r ? r.positionPubkey : r.position);
    const before = usePositions.getState()[hall];
    const known = before && new Set(before.map(id));
    const added = known ? rows.map(id).filter((x) => !known.has(x)) : [];
    usePositions.setState((s) => ({ [hall]: rows, error: '', fresh: added.length ? added : s.fresh }) as Partial<ReturnType<typeof usePositions.getState>>);
  } catch (e) {
    // The list on screen stays; one or two missed looks are not worth a warning.
    if (e instanceof PassingError && ++missed[hall] < 3) return;
    if (!stale()) usePositions.setState({ error: (e as Error).message });
  }
}

// --- Privy (email code or Google), loaded only when a sign-in asks for it ---
let privyPromise: Promise<any> | null = null;
let privyApp = '';
async function privy(appId: string): Promise<any> {
  if (!privyPromise || privyApp !== appId) {
    privyApp = appId;
    privyPromise = import('@privy-io/js-sdk-core').then(async (m: any) => {
      const Privy = m.default;
      const client = new Privy({ appId, storage: new m.LocalStorage() });
      await client.initialize?.();
      return client;
    });
    privyPromise.catch(() => (privyPromise = null));
  }
  return privyPromise;
}
export async function privyAccessToken(appId: string): Promise<string | null> {
  // Local development only, removed from production builds: lets trading/scripts/demo-server.ts
  // stand in for Privy. A real trading server checks every token with Privy and rejects this.
  if (import.meta.env.DEV) {
    const devToken = localStorage.getItem('afterlife.trading.devPrivyToken');
    if (devToken) return devToken;
  }
  try {
    return await (await privy(appId)).getAccessToken();
  } catch {
    return null;
  }
}
export async function privySendCode(appId: string, email: string): Promise<void> {
  await (await privy(appId)).auth.email.sendCode(email);
}
export async function privyLogin(appId: string, email: string, code: string): Promise<void> {
  await (await privy(appId)).auth.email.loginWithCode(email, code);
}
const RETURNING = 'afterlife.privy.returning';
/** Google sends the player to another page and back; this tab remembers which Privy app was asking. */
export function expectProviderReturn(appId: string): void {
  try { sessionStorage.setItem(RETURNING, appId); } catch { /* the server's sign-in offer still names it */ }
}
export function takeReturningApp(): string | null {
  try {
    const appId = sessionStorage.getItem(RETURNING);
    sessionStorage.removeItem(RETURNING);
    return appId;
  } catch {
    return null;
  }
}
/** Leaves for Google. The page loads again when the player comes back. */
export async function privyGoogle(appId: string): Promise<void> {
  const { url } = await (await privy(appId)).auth.oauth.generateURL('google', window.location.origin);
  expectProviderReturn(appId);
  window.location.assign(url);
}
export async function privyFinishGoogle(appId: string, code: string, state: string): Promise<void> {
  await (await privy(appId)).auth.oauth.loginWithCode(code, state, 'google');
}
export async function privyLogout(appId: string): Promise<void> {
  try {
    await (await privy(appId)).auth.logout?.();
  } catch {
    /* already signed out, or Privy is out of reach */
  }
}

export const newRequestId = () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, '');

export function sol(lamports: string | number | bigint, digits = 6): string {
  const v = typeof lamports === 'bigint' ? lamports : BigInt(String(lamports).split('.')[0] || '0');
  const neg = v < 0n, a = neg ? -v : v;
  const whole = a / 1_000_000_000n, frac = (a % 1_000_000_000n).toString().padStart(9, '0').slice(0, digits);
  return `${neg ? '-' : ''}${whole}.${frac}`;
}

export function tokenAmount(raw: string, decimals: number): string {
  const v = BigInt(raw), d = 10n ** BigInt(decimals);
  const frac = (v % d).toString().padStart(decimals, '0').replace(/0+$/, '').slice(0, 6);
  return (v / d).toString() + (frac ? '.' + frac : '');
}

export type Hall = 'predict' | 'perps';
export type TradingTab = 'markets' | 'forecast' | 'bets' | 'trade' | 'positions' | 'closed' | 'bot' | 'wallet' | 'referral';
export const HALL_TABS: Record<Hall, TradingTab[]> = { predict: ['markets', 'forecast', 'bets', 'closed', 'wallet', 'referral'], perps: ['trade', 'positions', 'closed', 'bot', 'wallet', 'referral'] };

/** Places on the island that open the desk, and which hall each is. */
export const TRADING_AREAS = ['Prediction Hall', 'Perps Arena'];
export const hallOfArea = (area: string): Hall | null => (area.endsWith('Perps Arena') ? 'perps' : area.endsWith('Prediction Hall') ? 'predict' : null);

export interface ClubEvent { name: string; line: string; at: number; signature?: string }
interface TVCommon {
  presenter: { name: string; line: string; detail?: string; at: number } | null;
  alsoAtDesk: string[];
  events: ClubEvent[];
  trading: boolean;
  /** Who has each screen right now. */
  stations?: Partial<Record<string, { private?: boolean; name?: string; line?: string; detail?: string }>>;
  updatedAt?: number;
}
export interface PredictTVState extends TVCommon {
  hall: 'predict';
  /** Trending Jupiter events, each with its leading markets. */
  markets: { eventId: string; title: string; category: string; volumeUsd: number; volume24hUsd: number; closeTime: number | null; isLive: boolean; markets: { marketId: string; title: string; yes: number; buyYesUsd: number; buyNoUsd: number }[] }[];
  forecast: ForecastRound | null;
  /** Hall players ranked by profit on finished test-money bets. */
  leaders?: { name: string; pnlUsd: number; wins: number; bets: number }[];
  trades: { at: number; marketTitle: string; eventTitle: string; side: 'yes' | 'no'; action: string; usd: number }[];
}
export interface PerpsTVState extends TVCommon {
  hall: 'perps';
  markets: PerpMarket[];
  jlp: { aumUsd: number; aprPct: number; priceUsd: number } | null;
  topTraders: { trader: string; pnlUsd: number; volumeUsd: number }[];
}
export type HallTVState = PredictTVState | PerpsTVState;
/** The same screens with everybody gone from the desks: prices and past trades stay. */
export const withNobody = (state: HallTVState): HallTVState => ({ ...state, presenter: null, alsoAtDesk: [], stations: {} });


type Presence = { hall: Hall; view: string; quoteId?: string };
let deskPresence: Presence | null = null, quotePresence: Presence | null = null, presenceTimer = 0;
/** Tells the suite's screens what this player is looking at. Best effort: the desk never waits for it. */
function sendPresence() {
  const body = quotePresence ?? deskPresence;
  const station = deskStation;
  void tradingApi<{ taken?: boolean }>('POST', body ? 'tv/present' : 'tv/leave', body ? { ...body, station: station ?? undefined } : {}).then((r) => {
    // Two players can pick the same TV at the same moment: the server keeps the first, and this one is told.
    if (!r?.taken || station !== deskStation || !useUI.getState().showTrading) return;
    useUI.getState().set({ showTrading: false, showTvPicker: true });
    useUI.getState().toast('Someone took that TV just before you. Pick another one.', 'warn');
  }).catch(() => {});
}
let deskStation: string | null = null;
/** The screen the desk was opened from. */
export function setDeskStation(station: string | null): void {
  deskStation = station;
}
/** The desk's current tab or pool; null when the desk closes. Repeated every 10 s while open. */
export function setDeskPresence(p: Presence | null): void {
  deskPresence = p;
  if (!p) quotePresence = null;
  sendPresence();
  if (p && !presenceTimer) presenceTimer = window.setInterval(sendPresence, 10_000);
  if (!p && presenceTimer) { clearInterval(presenceTimer); presenceTimer = 0; }
}
/** A quote on screen takes over the TV until it is closed. */
export function setQuotePresence(p: Presence | null): void {
  quotePresence = p;
  if (deskPresence) sendPresence();
}
