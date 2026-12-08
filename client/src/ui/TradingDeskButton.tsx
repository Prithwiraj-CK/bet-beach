import './trading.css';
import { useEffect } from 'react';
import { clearKeys, touchInputBlocked } from '../game/input';
import { useUI } from '../game/store';
import { setDeskStation, TRADING_AREAS, type Hall } from '../net/trading';
import { SUITE_SCREENS, TV_KINDS, tvLabel, type TvKind } from '../game/tradingTVCanvas';


const inTradingArea = (area: string) => TRADING_AREAS.some((name) => area.endsWith(name));

/** Someone else's name on that screen, or null when this player can use it. */
const takenBy = (screenUsers: Partial<Record<string, string>>, screen: string, me: string | undefined) => {
  const holder = screenUsers[screen];
  return holder && holder !== me ? holder : null;
};

/** Takes a TV the player is standing at and opens the desk on it. */
function openTv(kind: TvKind, hall: Hall) {
  const ui = useUI.getState();
  const holder = takenBy(ui.screenUsers, kind, ui.session?.username);
  if (holder) { ui.toast(`${holder} is using ${tvLabel(kind)}. Pick another TV.`, 'warn'); ui.set({ showTvPicker: true }); return; }
  clearKeys();
  setDeskStation(kind);
  ui.set({ showTrading: true, tradingScreen: kind, tradingHall: hall, tradingTab: SUITE_SCREENS.find((s) => s.kind === kind && s.hall === hall)!.tab, showTvPicker: false, tvWanted: null, showResortBar: false, showGameMenu: false, showHelp: false, menuTarget: null });
}

/** A choice from the list: opens at once when the player is at that TV, otherwise when they get there. */
export function chooseTv(kind: TvKind) {
  const ui = useUI.getState(), hall = ui.nearHall;
  if (!hall) return;
  const holder = takenBy(ui.screenUsers, kind, ui.session?.username);
  if (holder) { ui.toast(`${holder} is using ${tvLabel(kind)}. Pick another TV.`, 'warn'); return; }
  if (ui.nearScreen === kind) { openTv(kind, hall); return; }
  const side = ui.nearScreen ? (TV_KINDS.indexOf(kind) < TV_KINDS.indexOf(ui.nearScreen) ? ' to your left' : ' to your right') : '';
  ui.set({ showTvPicker: false, tvWanted: kind });
  ui.toast(`Walk to ${tvLabel(kind)}${side}. It opens when you get there.`);
}

/**
 * T, the button and clicking a TV all come here. Clicking a TV picks that one; T first shows the list of all four,
 * and T again takes the TV in front of you.
 */
export function openTradingDesk(clicked?: TvKind, clickedHall?: Hall) {
  const ui = useUI.getState();
  if (touchInputBlocked(ui) || !inTradingArea(ui.area)) return;
  const hall = ui.nearHall;
  if (!hall || (clickedHall && clickedHall !== hall)) { if (clicked) ui.toast('Walk up to the TVs to use one.'); return; }
  if (clicked) { chooseTv(clicked); return; }
  if (ui.showTvPicker && ui.nearScreen && !takenBy(ui.screenUsers, ui.nearScreen, ui.session?.username)) { openTv(ui.nearScreen, hall); return; }
  ui.set({ showTvPicker: !ui.showTvPicker, showResortBar: false, showGameMenu: false, showHelp: false, menuTarget: null });
}

/** The list of the hall's four TVs: which are free, who has the others, and which one is in front of you. */
function TvPicker() {
  const users = useUI((s) => s.screenUsers), near = useUI((s) => s.nearScreen), me = useUI((s) => s.session?.username);
  const close = () => useUI.getState().set({ showTvPicker: false });
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);
  return (
    <div className="tv-picker" role="dialog" aria-label="Choose a TV">
      <div className="tv-picker-head"><strong>Choose a TV</strong><button type="button" className="btn" aria-label="Close the TV list" onClick={close}>✕</button></div>
      <div className="tv-picker-list">
        {TV_KINDS.map((kind) => {
          const holder = takenBy(users, kind, me);
          return (
            <button type="button" key={kind} className={'btn tv-choice' + (holder ? ' taken' : '') + (near === kind ? ' here' : '')} disabled={!!holder} onClick={() => chooseTv(kind)}>
              <b>{tvLabel(kind)}</b>
              <span>{holder ? `In use by ${holder}` : 'Free'}</span>
              <small>{near === kind ? 'In front of you' : '\u00a0'}</small>
            </button>
          );
        })}
      </div>
      <p className="small muted">Left to right as you face the TVs. You can sit on the sofa while you use one.</p>
    </div>
  );
}

/** Shown beside the row of TVs. */
export function TradingDeskButton() {
  const open = useUI((s) => s.showTrading);
  const picker = useUI((s) => s.showTvPicker);
  const near = useUI((s) => s.nearScreen);
  const holder = useUI((s) => (s.nearScreen ? takenBy(s.screenUsers, s.nearScreen, s.session?.username) : null));
  const show = useUI((s) => !!s.nearHall && inTradingArea(s.area) && !s.showVillaTV && !s.showResortBar && !s.showPhone && !s.showMap && !s.showHelp && !s.showCreator && !s.showGameMenu && !s.chatOpen && !s.moderation);
  if (!show || open) return null;
  if (picker) return <TvPicker />;
  return <button type="button" className="btn trading-open" onClick={() => openTradingDesk()}>{near && holder ? `${tvLabel(near)}: in use by ${holder} · ` : ''}Choose a TV <kbd>T</kbd></button>;
}
