import { useEffect } from 'react';
import { create } from 'zustand';
import { inRaceArea, POOL_RACE } from '@afterlife/shared';
import { local } from '../game/state';
import { useUI } from '../game/store';
import type { MarketView } from './markets';
import { privyAccessToken, tradingApi, type TradingStatus } from './trading';
import { afterFailedCheck } from './raceRetry';

/**
 * The pool race. It always talks to the devnet markets service on its own `/race/*` path, with only
 * the game session: never to the hall's `/markets/*`, which may be signing with a real-money wallet.
 */

/** The race on show at the pool, as the service reports it: never anything from the future. */
export interface RaceNow {
  id: string;
  a: string;
  b: string;
  commit: string;
  /** Lane A's chance from form alone, in percent. */
  formA: number;
  startAt: number;
  tracks: [number[], number[]];
  times: [number | null, number | null];
  winner: 'yes' | 'no' | null;
  seed: string | null;
  /** The public drand round that finished the seed, and its randomness once the race is over. */
  round?: number | null;
  beacon?: string | null;
  over: boolean;
}

export type RaceMarket = Omit<MarketView, 'kind' | 'my'> & { kind: 'race'; my: MarketView['my'] & { bought: 'yes' | 'no' | null } };

interface RaceState {
  race: RaceNow | null;
  market: RaceMarket | null;
  /** Server time minus this computer's time. */
  skew: number;
  /** This player stands on the pool terrace. */
  near: boolean;
  /** The service did not answer. */
  offline: boolean;
  set: (patch: Partial<Omit<RaceState, 'set'>>) => void;
}

export const useRace = create<RaceState>((set) => ({ race: null, market: null, skew: 0, near: false, offline: false, set: (patch) => set(patch) }));

export const raceClock = () => Date.now() + useRace.getState().skew;

/** What the real-money side of the race says about this player: whether it is on, whether they are invited, and their limits. */
export interface RealRaceInfo { enabled: boolean; allowed: boolean; maxBetUsd: number; maxDailyUsd: number; spentToday: number }
export type RaceMode = 'demo' | 'real';
export const useRaceMode = create<{ mode: RaceMode; real: RealRaceInfo | null }>(() => ({ mode: 'demo', real: null }));

/** Switches between the test-money race and the real-money one. Always starts on test money. */
export function setRaceMode(mode: RaceMode) {
  useRaceMode.setState({ mode });
  useRace.getState().set({ race: null, market: null });
  void refreshRace().catch(() => {});
}

export const raceApi = <T>(method: 'GET' | 'POST', path: string, body?: unknown) => devnet<T>((useRaceMode.getState().mode === 'real' ? '/markets/race/' : '/race/') + path, method, body);

export interface RealQuote { quoteId: string; expiresAt: number; summary: { title: string; description: string; spendUsdc: number } }

async function racePrivyToken(): Promise<string> {
  const status = await tradingApi<TradingStatus>('GET', 'status');
  const token = status.privyAppId ? await privyAccessToken(status.privyAppId) : null;
  if (!token) { useUI.getState().set({ showAccount: true }); throw new Error('Sign in to your wallet first, then bet again.'); }
  return token;
}
/** Step one of a real bet: the server prices it and checks the limits; nothing is spent yet. */
export async function realRaceQuote(id: string, side: 'yes' | 'no', usdc: number): Promise<RealQuote> {
  return devnet<RealQuote>('/markets/quote', 'POST', { action: 'stake', input: { id, side, usdc }, privyToken: await racePrivyToken() });
}
/** Step two, after the player has read and accepted the quote. */
export async function realRaceConfirm(quoteId: string): Promise<unknown> {
  return devnet('/markets/confirm', 'POST', { quoteId, privyToken: await racePrivyToken() });
}

/** The player's demo wallet on the same devnet service: what race bets are paid from. */
export const raceWalletApi = <T>(method: 'GET' | 'POST', path: 'wallet' | 'faucet') => devnet<T>('/demo-markets/' + path, method, method === 'POST' ? {} : undefined);

async function devnet<T>(url: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const token = useUI.getState().session?.token;
  const res = await fetch(url, {
    method,
    headers: { authorization: 'Bearer ' + (token ?? ''), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    // A read that hangs would stop the pool updating; a bet is left to finish.
    signal: method === 'GET' ? AbortSignal.timeout(15_000) : undefined,
  }).catch(() => null);
  if (!res || !String(res.headers.get('content-type') ?? '').includes('application/json')) throw new Error('The pool race is not running on this server.');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Request failed.');
  return data as T;
}

const watching = () => Math.hypot(local.rx - POOL_RACE.watch.x, local.rz - POOL_RACE.watch.z) < 24;

let lastRealCheck = 0;
/** On test money, now and then asks whether real-money racing is on for this player, so the switch can appear. */
async function checkReal() {
  if (Date.now() - lastRealCheck < 30_000) return;
  lastRealCheck = Date.now();
  try { useRaceMode.setState({ real: (await devnet<{ real: RealRaceInfo }>('/markets/race/now', 'GET')).real }); } catch { useRaceMode.setState({ real: null }); }
}

export async function refreshRace() {
  const sent = Date.now(), mode = useRaceMode.getState().mode;
  const r = await raceApi<{ now: number; race: RaceNow | null; market: RaceMarket | null; real?: RealRaceInfo }>('GET', 'now' + (watching() ? '?watch=1' : ''));
  if (mode !== useRaceMode.getState().mode) return; // the player switched while this was on its way
  if (r.real) useRaceMode.setState({ real: r.real });
  useRace.getState().set({ race: r.race, market: r.market, skew: r.now - (sent + Date.now()) / 2, offline: false });
  if (mode === 'demo') void checkReal();
  else if (r.real && !(r.real.enabled && r.real.allowed)) setRaceMode('demo');
}

/** Every second at the pool, now and then from elsewhere in the resort, rarely when the service is off. */
export function useRacePoll() {
  const active = useUI((s) => s.status === 'online' && s.zone === 'sol-resort' && !!s.session);
  useEffect(() => {
    if (!active) return;
    let stopped = false, timer = 0, round = 0, answeredAt = -Infinity;
    const loop = async () => {
      const mine = ++round;
      let delay = watching() ? 1000 : 8000;
      if (!document.hidden) {
        try { await refreshRace(); answeredAt = Date.now(); } catch {
          const next = afterFailedCheck(Date.now() - answeredAt, watching());
          delay = next.retryMs;
          if (!next.keep) useRace.getState().set({ race: null, market: null, offline: true });
        }
      }
      // Walking up starts a fresh loop; an older one still waiting for its answer must not carry on.
      if (!stopped && mine === round) timer = window.setTimeout(loop, delay);
    };
    const near = window.setInterval(() => {
      const at = local.spawned && inRaceArea(local.rx, local.rz);
      if (at !== useRace.getState().near) { useRace.getState().set({ near: at }); if (at) { clearTimeout(timer); void loop(); } }
    }, 300);
    void loop();
    return () => { stopped = true; clearTimeout(timer); clearInterval(near); useRace.getState().set({ race: null, market: null, near: false }); };
  }, [active]);
}
