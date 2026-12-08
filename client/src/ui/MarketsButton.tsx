import { inPmAmmHall, PM_AMM_HALL_NAME } from '@afterlife/shared';
import { useEffect, useState } from 'react';
import { clearKeys, touchInputBlocked } from '../game/input';
import { local } from '../game/state';
import { useUI } from '../game/store';
import { pollFeed, refreshMarkets, useMarkets } from '../net/markets';
import './markets.css';


const nearBoard = () => useUI.getState().zone === 'sol-resort' && inPmAmmHall(local.rx, local.rz);

/** G and the interior screen open the devnet desk inside its own hall. */
export function openMarkets(focus: string | null = null) {
  const ui = useUI.getState();
  if (ui.zone !== 'sol-resort' || touchInputBlocked(ui)) return;
  if (!nearBoard()) { ui.set({landmark:{name:PM_AMM_HALL_NAME,x:0,z:-67}}); ui.toast('Walk to the pm-AMM Hall beyond the infinity pool. Its entrance is pinned on the map.'); return; }
  clearKeys();
  ui.set({ showMarkets: true, marketFocus: focus, showResortBar: false, showGameMenu: false, showHelp: false, menuTarget: null });
}

/** A shared link like `?market=abc123` opens that question once the player is in the resort. */
function useDeepLink() {
  const ready = useUI((s) => s.status === 'online' && s.sceneReady && s.avatarReady && s.zone === 'sol-resort' && s.area.endsWith(PM_AMM_HALL_NAME));
  useEffect(() => {
    if (!ready) return;
    const url = new URL(location.href);
    const id = url.searchParams.get('market');
    if (!id || !/^[A-Za-z0-9_-]{4,40}$/.test(id)) return;
    url.searchParams.delete('market');
    history.replaceState(history.state, '', url);
    openMarkets(id);
  }, [ready]);
}

/** Polls the markets service while the player is in the resort; quiet when the service is not there. */
function useMarketsPoll() {
  const active = useUI((s) => s.status === 'online' && s.zone === 'sol-resort' && !!s.session);
  const open = useUI((s) => s.showMarkets);
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer = 0;
    const loop = async () => {
      if (stopped) return;
      if (!document.hidden) {
        await refreshMarkets();
        if (!useMarkets.getState().offline) await pollFeed(nearBoard);
      }
      // A server without the service is checked rarely; an open panel or a nearby player gets fresher odds.
      const s = useMarkets.getState();
      const delay = s.offline ? 120_000 : open || nearBoard() ? 5000 : 12_000;
      if (!stopped) timer = window.setTimeout(loop, delay);
    };
    void loop();
    return () => { stopped = true; clearTimeout(timer); };
  }, [active, open]);
}

export function MarketsButton() {
  useDeepLink();
  useMarketsPoll();
  const open = useUI((s) => s.showMarkets);
  const offline = useMarkets((s) => s.offline);
  const free = useUI((s) => s.zone === 'sol-resort' && !s.showVillaTV && !s.showResortBar && !s.showPhone && !s.showMap && !s.showHelp && !s.showCreator && !s.showGameMenu && !s.chatOpen && !s.moderation && !s.showTrading);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setNear(nearBoard()), 400);
    return () => clearInterval(id);
  }, []);
  return (
    <>
      {free && near && !open && !offline && (
        <button type="button" className="btn markets-open" onClick={() => openMarkets()}><kbd>G</kbd> pm-AMM markets</button>
      )}

    </>
  );
}
