import { useAccountMode } from '../net/accountMode';
import { refreshDemo, useDemo } from '../net/trading';
import { downloadSignInBackup, hasSignInBackup } from '../net/nakama';
import { useEffect, useRef, useState } from 'react';
import { MAX_HEALTH, parseWorldConditions } from '@afterlife/shared';
import { clearKeys } from '../game/input';
import { PLAYER_CUSTOMIZATION_ENABLED, useUI } from '../game/store';
import { game } from '../net/game';
import { DistrictClock } from './DistrictClock';
import { DistrictAmbience } from './DistrictAmbience';

const timeChoices = [['district', 'Auto'], ['live', 'Live IST'], ['morning', 'Morning'], ['day', 'Day'], ['sunset', 'Sunset'], ['night', 'Night']] as const;
const weatherChoices = [['district', 'Auto'], ['clear', 'Clear'], ['cloudy', 'Cloudy'], ['rain', 'Rain']] as const;

/** Owner-only. The server checks the account again before changing anything. */
function WorldControls() {
  const settings = useUI((s) => s.worldConditions);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  async function apply(change: { time?: string; weather?: string }) {
    const conditions = parseWorldConditions({ time: settings.time, weather: settings.weather, ...change });
    if (!conditions || saving) return;
    setSaving(true);
    setMessage('');
    try { await game.setWorldConditions(conditions); setMessage('Updated for everyone.'); }
    catch { setMessage('Could not update conditions. Try again.'); }
    finally { setSaving(false); }
  }
  const row = (title: string, key: 'time' | 'weather', choices: readonly (readonly [string, string])[]) =>
    <div className="world-row" role="group" aria-label={title}>
      <span>{title}</span>
      <div>{choices.map(([value, label]) => <button key={value} type="button" disabled={saving}
        aria-pressed={settings[key] === value} onClick={() => { void apply({ [key]: value }); }}>{label}</button>)}</div>
    </div>;
  return <div className="world-controls">
    <strong>Admin · weather and time</strong>
    {row('Weather', 'weather', weatherChoices)}
    {row('Time', 'time', timeChoices)}
    {message && <small role="status">{message}</small>}
  </div>;
}

/**
 * The demo account's balance, the money the trading TVs play with. (Game cash for the bar is shown in the bar's menu.)
 * Nothing is shown for a real-money player: that balance lives in their wallet.
 */
function DemoBalance() {
  const real = useAccountMode((s) => s.mode === 'real');
  const account = useDemo((s) => s.account);
  const signedIn = useUI((s) => !!s.session);
  useEffect(() => {
    if (real || !signedIn) return;
    void refreshDemo();
    const timer = window.setInterval(() => { if (!document.hidden) void refreshDemo(); }, 15_000);
    return () => clearInterval(timer);
  }, [real, signedIn]);
  if (real || !account) return null;
  const value = (Number(account.equityMicro) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <output className="player-cash" aria-label="Demo money" title="Your demo account: free cash plus open positions">${value} <small>demo</small></output>;
}

export function StatusHud({ onSignOut }: { onSignOut: () => void }) {
  const open = useUI((s) => s.showGameMenu);
  const life = useUI((s) => s.life);
  const area = useUI((s) => s.area);
  const name = useUI((s) => s.players[s.myId]?.name);
  const count = useUI((s) => Object.keys(s.players).length);
  const online = useUI(s=>s.onlinePlayers);
  const admin = useUI((s) => s.canManageWorld);
  const grab = useUI((s) => s.adminGrab);
  const holder = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = (action?: () => void) => {
    useUI.getState().set({ showGameMenu: false });
    clearKeys();
    action?.();
  };
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !holder.current?.contains(event.target)) {
        useUI.getState().set({ showGameMenu: false });
      }
    };
    window.addEventListener('pointerdown', onPointer);
    return () => window.removeEventListener('pointerdown', onPointer);
  }, [open]);

  return <div className="status-hud" ref={holder} onKeyDown={(event) => {
    if (open && event.key === 'Escape') { event.stopPropagation(); close(); trigger.current?.focus(); }
  }}>
    <div className="hud-vitals" aria-label="Player status">
      {life && <>
        <span className="hud-health" title={`Life ${life.health} of ${MAX_HEALTH}`}>
          <span aria-hidden="true">♥</span><meter aria-label="Life" min={0} max={MAX_HEALTH} value={life.health}>{life.health}</meter>
        </span>
      </>}
      <DemoBalance />
      <DistrictClock />
      <span className="hud-online" title="Players connected to this resort" aria-label={online===null?'Online player count unavailable':`${online} online ${online===1?'player':'players'} in this server`}>
        <i className={'dot '+(online===null?'':'online')} aria-hidden="true" />
        <output>{online??'—'}</output><span className="hud-online-label">online</span>
      </span>
    </div>
    <button ref={trigger} type="button" className="hud-menu-toggle" aria-label="Game menu" aria-controls="game-menu-popover"
      aria-expanded={open} onClick={() => { clearKeys(); useUI.getState().set({ showGameMenu: !open }); }}>
      <svg viewBox="0 0 20 20" width="17" height="17" fill="none" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
    </button>
    <section hidden={!open} className="panel hud-menu-popover" id="game-menu-popover" aria-label="Game menu">
      <header><strong>{name || 'Player'}</strong><span className="hud-presence"><i className="dot online" />{count} here</span></header>
      {area && <small className="muted">{area}</small>}
      <div className="hud-menu-actions">
        {PLAYER_CUSTOMIZATION_ENABLED && <button type="button" className="link" onClick={() => close(() => {
          useUI.getState().set({ showCreator: true, chatOpen: false, menuTarget: null });
        })}>Change character</button>}
        <DistrictAmbience />
        {admin && <button type="button" className="link" onClick={()=>close(()=>useUI.getState().set({menuTarget:0}))}>Manage nearby characters</button>}
        {admin && <button type="button" className="link" onClick={()=>close(()=>game.ungrabCharacter())} disabled={!grab}>Ungrab / place character</button>}
        <button type="button" className="link" onClick={() => close(() => {
          useUI.getState().set({ moderation: { kind: 'blocked' }, menuTarget: null });
        })}>Blocked players</button>
        {hasSignInBackup()&&<button type="button" className="link" onClick={()=>close(()=>{try{downloadSignInBackup();useUI.getState().toast('Keep this file private. It restores access to your account.');}catch{useUI.getState().toast('Could not create the sign-in backup.','warn');}})}>Download sign-in backup</button>}
        <button type="button" className="link" onClick={() => close(onSignOut)}>Sign out</button>
      </div>
      {admin && <WorldControls />}
    </section>
  </div>;
}
