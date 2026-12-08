import { create } from 'zustand';
import type { ReactNode } from 'react';

const KEY = 'afterlife.desk.wide';
// A new key: the default is now the normal third-person view, so an old saved choice must not decide it.
const VIEW_KEY = 'afterlife.desk.view3';
function savedWide(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}
export type DeskChoice = 'tv' | 'screen' | 'focus' | 'side';
function savedView(): DeskChoice {
  try { const v = localStorage.getItem(VIEW_KEY); return v === 'focus' || v === 'screen' || v === 'side' ? v : 'tv'; } catch { return 'tv'; }
}

/** How a desk is used (on the TV in the world by default, with the normal third-person camera) and how much of the window the side panel takes. Remembered on this browser. */
export const useDock = create<{ wide: boolean; toggle: () => void; view: DeskChoice; setView: (view: DeskChoice) => void }>((set, get) => ({
  wide: savedWide(),
  toggle: () => {
    const wide = !get().wide;
    try { localStorage.setItem(KEY, wide ? '1' : '0'); } catch { /* lasts until the page reloads */ }
    set({ wide });
  },
  view: savedView(),
  setView: (view) => {
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* lasts until the page reloads */ }
    set({ view });
  },
}));

/** Small or touch screens keep the side panel: there is no room to stand back from a TV. */
export function roomForTV(width = window.innerWidth, height = window.innerHeight): boolean {
  return width >= 900 && height >= 560 && !window.matchMedia?.('(pointer: coarse)').matches;
}

const VIEWS: { id: DeskChoice; label: string; hint: string }[] = [
  { id: 'tv', label: 'On the TV', hint: 'The terminal is on the TV in the world. Walk about and look around as usual' },
  { id: 'screen', label: 'Camera on TV', hint: 'The camera moves to the TV and the terminal fills it' },
  { id: 'focus', label: 'Focus', hint: 'The TV fills the window' },
  { id: 'side', label: 'Sidebar', hint: 'A panel beside the game' },
];

/** Where the terminal appears: on the TV, filling the window, or in a side panel. Only offered where there is room. */
export function DeskViews() {
  const view = useDock((s) => s.view), setView = useDock((s) => s.setView);
  return (
    <div className="desk-views" role="group" aria-label="Where to use this screen">
      {VIEWS.map((v) => <button key={v.id} type="button" className="btn" aria-pressed={view === v.id} title={v.hint} onClick={() => setView(v.id)}>{v.label}</button>)}
    </div>
  );
}

export function TerminalFrame({ title, badge, onClose, children, className, views = false }: { title: string; badge?: string; onClose: () => void; children: ReactNode; className?: string; views?: boolean }) {
  const wide = useDock((s) => s.wide), toggle = useDock((s) => s.toggle), view = useDock((s) => s.view);
  return (
    <section className={'terminal-content ' + (className ?? '')} aria-label={title}>
      <header className="terminal-header">
        <div><span className="terminal-brand">BET BEACH</span><h2>{title}{badge && <span className="desk-badge">{badge}</span>}</h2></div>
        <div className="terminal-actions">
          {views && roomForTV() && <DeskViews />}
          {(!views || view === 'side' || !roomForTV()) && <button type="button" className="btn desk-size" aria-pressed={wide} onClick={toggle}>{wide ? 'Smaller' : 'Bigger'}</button>}
          <button type="button" className="btn" onClick={onClose}>Close <kbd>Esc</kbd></button>
        </div>
      </header>
      <div className="terminal-scroll">{children}</div>
    </section>
  );
}
