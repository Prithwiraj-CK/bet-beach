import './desk.css';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { useUI } from '../game/store';
import { SafeBoundary } from './SafeBoundary';
import { useDock } from './TerminalFrame';
import { deskPose, deskQuad, deskScreen, effectiveView, insideQuad, quadMatrix, tvQuadReadable } from '../game/deskCamera';
import type { SuiteScreen } from '../game/tradingTVCanvas';
import { local } from '../game/state';

const TradingDesk = lazy(() => import('./TradingDesk'));
const MarketsPanel = lazy(() => import('./MarketsPanel'));

/**
 * The terminal drawn on the TV in the world: a full-size page element laid over the screen's four corners as the
 * camera sees them, so it follows the TV as the player walks and looks about. Clicks reach it like any page content.
 */
/** The terminal's layout size relative to the screen's picture: smaller than the picture, so its text comes out larger on the TV. */
const TV_LAYOUT = 0.78;

function TvDock({ screen, body }: { screen: SuiteScreen; body: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  // The terminal's top edge (its buttons) has slipped above the window, e.g. in a tall, narrow window.
  const [clipped, setClipped] = useState(false);
  const setView = useDock((s) => s.setView);
  useEffect(() => {
    let raf = 0, last = '', shown = false, cut = false;
    const tick = () => {
      const el = ref.current, q = deskQuad;
      if (el) {
        // Too small to read (far away) or behind the camera: hidden, with a hint to turn toward it.
        const ok = tvQuadReadable(q);
        if (ok) {
          const m = quadMatrix(q.pts, screen.canvas.width * TV_LAYOUT, screen.canvas.height * TV_LAYOUT);
          if (m !== last) { el.style.transform = m; last = m; }
        }
        if (ok !== shown) { shown = ok; el.style.visibility = ok ? 'visible' : 'hidden'; setVisible(ok); }
        const off = ok && Math.min(q.pts[0][1], q.pts[1][1]) < 6;
        if (off !== cut) { cut = off; setClipped(off); }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [screen]);
  // The terminal sits behind the game canvas (so the player can stand in front of it). While the pointer is over the TV
  // the canvas lets events through to it; everywhere else the canvas keeps them, so looking around still works.
  useEffect(() => {
    const scene = document.querySelector<HTMLElement>('.game > .scene');
    if (!scene) return;
    const move = (e: PointerEvent) => {
      const inside = deskQuad.valid && tvQuadReadable() && insideQuad(deskQuad.pts, e.clientX, e.clientY);
      const want = inside ? 'none' : '';
      if (scene.style.pointerEvents !== want) scene.style.pointerEvents = want;
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerdown', move, true);
    return () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerdown', move, true); scene.style.pointerEvents = ''; };
  }, []);
  return (
    <>
      {createPortal(<aside ref={ref} className="desk-dock tvdock" style={{ width: screen.canvas.width * TV_LAYOUT, height: screen.canvas.height * TV_LAYOUT }}>{body}</aside>, document.body)}
      {clipped && createPortal(
        <div className="desk-tvrescue" role="group" aria-label="Terminal controls">
          <span>The top of the terminal is off-screen.</span>
          <button type="button" className="btn" onClick={() => setView('screen')}>Camera on TV</button>
          <button type="button" className="btn" onClick={() => setView('side')}>Sidebar</button>
          <button type="button" className="btn" onClick={closeDesk}>Close <kbd>Esc</kbd></button>
        </div>, document.body)}
      {!visible && <div className="desk-tvhint" role="status">Face the TV to use it. Esc closes the terminal.</div>}
    </>
  );
}

const closeDesk = () => useUI.getState().set({ showTrading: false, showMarkets: false, marketFocus: null });

/**
 * The trading and pm-AMM desks. By default a trading desk sits on the TV itself, in the world, with the normal
 * third-person camera (see TvDock). It can also move the camera onto the TV, fill the window, or be a flat panel. It is ordinary page content either way, so text stays sharp.
 */
export function DeskDock() {
  const trading = useUI((s) => s.showTrading);
  const markets = useUI((s) => s.showMarkets);
  const hall = useUI((s) => s.tradingHall);
  const station = useUI((s) => s.tradingScreen);
  const ready = useUI((s) => s.deskReady);
  const wide = useDock((s) => s.wide);
  const chosen = useDock((s) => s.view);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const resize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const open = trading || markets;
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); closeDesk(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);
  if (!open) return null;
  const view = trading ? effectiveView(chosen) : 'side';
  const screen = trading && view !== 'side' ? deskScreen({ showTrading: true, tradingScreen: station, tradingHall: hall } as ReturnType<typeof useUI.getState>) : null;
  const body = (
    <SafeBoundary onError={closeDesk}>
      <Suspense fallback={<div className="desk-loading" role="status">Opening the desk…</div>}>
        {trading ? <TradingDesk /> : <MarketsPanel />}
      </Suspense>
    </SafeBoundary>
  );
  if (screen && view === 'tv') return <TvDock screen={screen} body={body} />;
  if (screen && (view === 'screen' || view === 'focus')) {
    // Laid over the TV where the camera will have it; kept inside the window.
    const r = deskPose(screen, view, size.w, size.h, { x: local.rx, z: local.rz }).rect;
    const width = Math.min(r.width, size.w - 16), height = Math.min(r.height, size.h - 16);
    const left = Math.max(8, Math.min(r.left, size.w - width - 8)), top = Math.max(8, Math.min(r.top, size.h - height - 8));
    return <aside className={'desk-dock onscreen' + (ready ? ' ready' : '')} aria-hidden={!ready} style={{ left, top, width, height, right: 'auto', bottom: 'auto' }}>{body}</aside>;
  }
  return <aside className={'desk-dock' + (wide ? ' wide' : '')}>{body}</aside>;
}
