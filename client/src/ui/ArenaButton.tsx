import { lazy, Suspense, useEffect, useState } from 'react';
import { clearKeys, touchInputBlocked } from '../game/input';
import { useUI } from '../game/store';
import { playerInArena, pollFeed, refreshArena, refreshMarkets, refreshPrice, useMarkets } from '../net/arenaMarkets';
import { SafeBoundary } from './SafeBoundary';
import { ArenaHud } from './ArenaHud';
import { useArenaLive } from '../game/arenaLive';
import './arena.css';

const ArenaPanel = lazy(() => import('./ArenaPanel'));


/** Opens Call It Arena's panel (devnet, test money); G inside the arena is the key. */
export function openArena(focus: string | null = null, tab: 'live' | 'wallet' | 'leaders' | null = null) {
  const ui = useUI.getState();
  if (ui.zone !== 'sol-resort' || touchInputBlocked(ui)) return;
  clearKeys();
  ui.set({ showArena: true, arenaFocus: focus, arenaTab: tab, showResortBar: false, showGameMenu: false, showHelp: false, menuTarget: null });
}

/** A shared link like `?arena=abc123` opens that round once the player is in the resort. */
function useDeepLink() {
  const ready = useUI((s) => s.status === 'online' && s.sceneReady && s.avatarReady && s.zone === 'sol-resort');
  useEffect(() => {
    if (!ready) return;
    const url = new URL(location.href);
    const id = url.searchParams.get('arena');
    if (!id || !(id === 'now' || /^[A-Za-z0-9_-]{4,40}$/.test(id))) return;
    url.searchParams.delete('arena');
    history.replaceState(history.state, '', url);
    // `?arena=now` (the numbers page, share cards) opens the arena on whatever round is running.
    openArena(id === 'now' ? null : id);
  }, [ready]);
}

/** Polls the devnet markets service while the player is in the resort; quiet when the service is not there. */
function useMarketsPoll() {
  const active = useUI((s) => s.status === 'online' && s.zone === 'sol-resort' && !!s.session);
  const open = useUI((s) => s.showArena);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer = 0, priceTimer = 0, arenaAt = 0;
    const loop = async () => {
      if (stopped) return;
      if (!document.hidden) {
        await refreshMarkets();
        if (!useMarkets.getState().offline) {
          await pollFeed(playerInArena);
          // The arena's walls (leaderboard, numbers) refresh while someone is there to see them.
          if (playerInArena() && Date.now() - arenaAt > 10_000) { arenaAt = Date.now(); await refreshArena(true); }
        }
      }
      // A server without the service is checked rarely; an open panel or a player in the arena gets fresher odds.
      const s = useMarkets.getState();
      const delay = s.offline ? 120_000 : open || playerInArena() ? 4000 : 12_000;
      if (!stopped) timer = window.setTimeout(loop, delay);
    };
    // The live SOL price for the round screen ticks faster than the rest.
    const price = async () => {
      if (stopped) return;
      if (!document.hidden && playerInArena() && !useMarkets.getState().offline) await refreshPrice();
      if (!stopped) priceTimer = window.setTimeout(price, 5000);
    };
    void loop();
    void price();
    return () => { stopped = true; clearTimeout(timer); clearTimeout(priceTimer); };
  }, [active, open]);
}

export function ArenaButton() {
  useDeepLink();
  useMarketsPoll();
  const open = useUI((s) => s.showArena);
  const offline = useMarkets((s) => s.offline);
  const onPad = useArenaLive((s) => s.pad !== null);
  const free = useUI((s) => s.zone === 'sol-resort' && !s.showVillaTV && !s.showResortBar && !s.showPhone && !s.showMap && !s.showHelp && !s.showCreator && !s.showGameMenu && !s.chatOpen && !s.moderation && !s.showTrading && !s.showMarkets);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setNear(playerInArena()), 400);
    return () => clearInterval(id);
  }, []);
  return (
    <>
      {free && near && !onPad && !open && !offline && (
        <button type="button" className="btn arenam-open" onClick={() => openArena()}><kbd>G</kbd> Call It Arena</button>
      )}
      {!open && <ArenaHud />}
      {open && (
        <SafeBoundary onError={() => { useUI.getState().set({ showArena: false }); useUI.getState().toast('The arena panel hit a problem and was closed.', 'warn'); }}>
          <Suspense fallback={<div className="terrain-loading" role="status">Opening Call It Arena…</div>}><ArenaPanel /></Suspense>
        </SafeBoundary>
      )}
    </>
  );
}
