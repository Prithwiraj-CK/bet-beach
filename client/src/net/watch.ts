import { useEffect } from 'react';
import { create } from 'zustand';
import { refreshDemo, tradingApi } from './trading';

/** One watch-party question as the server describes it. Money is in micro-dollars, shares in micro-shares. */
export interface WatchMarket {
  id: string; question: string; event: string | null; opensAt: number; closesAt: number;
  state: 'open' | 'closed' | 'resolved' | 'void'; outcome: 'yes' | 'no' | null; resolvedAt?: number | null;
  /** Chance of YES, 0..1, from the pm-AMM curve. */
  chance: number; yesPlayers: number; noPlayers: number; stakedMicro: number;
  mine: { yesShares: number; noShares: number; spentMicro: number; soldMicro: number; payoutMicro: number | null; worthMicro: number } | null;
}
export interface WatchView { now: number; host: boolean; cashMicro: number; market: WatchMarket | null; last: WatchMarket | null; recent: { question: string; outcome: string | null; at: number }[] }

export const useWatch = create<{ view: WatchView | null; offset: number; busy: boolean; error: string }>(() => ({ view: null, offset: 0, busy: false, error: '' }));
/** The server's clock, so every player counts down to the same second. */
export const watchNow = () => Date.now() + useWatch.getState().offset;

let inflight = false;
export async function refreshWatch(): Promise<void> {
  if (inflight) return;
  inflight = true;
  try {
    const view = await tradingApi<WatchView>('GET', 'watch');
    useWatch.setState({ view, offset: view.now - Date.now() });
  } catch { /* the desk is not answering: keep what is shown */ } finally { inflight = false; }
}

async function act(path: string, body: object, after?: () => void) {
  useWatch.setState({ busy: true, error: '' });
  try {
    const view = await tradingApi<WatchView>('POST', 'watch/' + path, body);
    useWatch.setState({ view, offset: view.now - Date.now() });
    void refreshDemo();
    after?.();
  } catch (e) {
    useWatch.setState({ error: (e as Error).message });
  } finally {
    useWatch.setState({ busy: false });
  }
}
export const watchBuy = (id: string, side: 'yes' | 'no', usdc: number) => act('buy', { id, side, usdc });
export const watchSell = (id: string, side: 'yes' | 'no') => act('sell', { id, side });
export const watchOpen = (question: string, minutes: number, event: string, after?: () => void) => act('open', { question, minutes, event }, after);
export const watchResolve = (id: string, outcome: 'yes' | 'no' | 'void') => act('resolve', { id, outcome });

/** Looks at the server often while a question is open, rarely otherwise. */
export function useWatchPoll(active: boolean) {
  const open = useWatch((s) => !!s.view?.market);
  useEffect(() => {
    if (!active) return;
    void refreshWatch();
    const id = window.setInterval(() => { if (!document.hidden) void refreshWatch(); }, open ? 2000 : 6000);
    return () => clearInterval(id);
  }, [active, open]);
}
