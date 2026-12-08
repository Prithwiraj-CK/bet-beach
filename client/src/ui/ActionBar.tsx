import { useEffect, useRef, useState } from 'react';
import type { SoloEmote } from '@afterlife/shared';
import { game } from '../net/game';
import { voice } from '../voice/voice';
import { openPhone, useSocial } from '../net/social';
import { useUI } from '../game/store';
import { clearKeys } from '../game/input';

export const EMOTES: { emote: SoloEmote; label: string; key: string }[] = [
  { emote: 'wave', label: 'Wave', key: '1' },
  { emote: 'dance', label: 'Dance', key: '2' },
  { emote: 'clap', label: 'Clap', key: '3' },
  { emote: 'smoke', label: 'Smoke', key: '4' },
  { emote: 'blowKiss', label: 'Blow kiss', key: '5' },
  { emote: 'twerk', label: 'Twerk', key: '6' },
  { emote: 'barDance', label: 'Bar dance', key: '7' },
];

export function toggleVoice(): void {
  const s = useUI.getState();
  if (s.voice === 'connecting') void voice.disable();
  else if (s.voice === 'on') void voice.setMuted(!s.micMuted);
  else if (s.voice === 'off' || s.voice === 'error') {
    const session = game.currentSession;
    if (session) void voice.enable(session, s.matchId);
  }
}

let talkHeld = false;
/** Push-to-talk, pressed: joins voice (microphone closed) if needed, then opens the microphone while held. */
export function startTalking(): void {
  talkHeld = true;
  const s = useUI.getState();
  if (s.voice === 'connecting') return;
  if (s.voice === 'on') { void voice.talk(true); return; }
  const session = game.currentSession;
  if (!session || !s.matchId) return;
  s.set({ talking: true });
  void voice.enable(session, s.matchId, true).then(() => { if (talkHeld) void voice.talk(true); else useUI.getState().set({ talking: false }); });
}
/** Push-to-talk, released: closes the microphone. */
export function stopTalking(): void {
  talkHeld = false;
  void voice.talk(false);
  if (useUI.getState().voice !== 'on') useUI.getState().set({ talking: false });
}

/** Press and hold to speak (push-to-talk); works with mouse and touch. */
function TalkButton() {
  const talking = useUI((s) => s.talking);
  return <button type="button" className={`bar-btn talk${talking ? ' talking' : ''}`} aria-label="Hold to talk"
    onPointerDown={(e) => { e.currentTarget.setPointerCapture?.(e.pointerId); startTalking(); }}
    onPointerUp={stopTalking} onPointerCancel={stopTalking}
    onContextMenu={(e) => e.preventDefault()}>
    <kbd>Z</kbd>{talking ? 'Talking…' : 'Hold to talk'}
  </button>;
}

export function ActionBar({ touch, onOpenChat, onToggleMap }: { touch: boolean; onOpenChat: () => void; onToggleMap: () => void }) {
  const [dancesOpen, setDancesOpen] = useState(false);
  const zone = useUI((s) => s.zone);
  const danceMenu = useRef<HTMLDivElement>(null);
  const actionsToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => setDancesOpen(false), [zone, touch]);
  useEffect(() => {
    if (!dancesOpen) return;
    if (touch) {
      clearKeys();
      danceMenu.current?.querySelector<HTMLButtonElement>('.touch-actions-panel button')?.focus({ preventScroll: true });
    }
    const pointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !danceMenu.current?.contains(event.target)) setDancesOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') {
      setDancesOpen(false);
      if (touch) actionsToggle.current?.focus({ preventScroll: true });
    } };
    window.addEventListener('pointerdown', pointer);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', pointer); window.removeEventListener('keydown', key); };
  }, [dancesOpen, touch]);
  const showMap = useUI((s) => s.showMap);
  const voiceState = useUI((s) => s.voice);
  const micMuted = useUI((s) => s.micMuted);
  const callReserved = useUI(s=>s.privateCallActive);
  const voiceText = useUI((s) => s.voiceText);
  const talking = useUI((s) => s.talking);
  const voiceLabel = voiceState === 'on' ? (talking ? 'Talking' : micMuted ? 'Mic off' : 'Mic on') : voiceState === 'connecting' ? 'Connecting…' : 'Join voice';
  if (touch) return <div className="actionbar touch-actionbar" ref={danceMenu}>
    {voiceText && !dancesOpen && <div className="panel voice-error" role="status">{voiceText}</div>}
    {dancesOpen && <section id="touch-action-choices" className="panel touch-actions-panel" role="dialog" aria-labelledby="touch-actions-title">
      <header><h2 id="touch-actions-title">Actions</h2><button type="button" className="btn" onClick={() => {
        setDancesOpen(false); actionsToggle.current?.focus({ preventScroll: true });
      }}>Close</button></header>
      <div className="touch-emote-grid">
        {EMOTES.map(e => <button key={e.emote} type="button" className="btn" onClick={() => {
          game.emote(e.emote); setDancesOpen(false);
        }}>{e.label}</button>)}
        <button type="button" className="btn" onClick={() => { game.release(); setDancesOpen(false); }}>Stop dance</button>
      </div>
      <div className="touch-actions-tools">
        <button type="button" className="btn" onClick={() => { setDancesOpen(false); useUI.getState().set({ showHelp: true }); }}>Controls</button>
        {voiceState === 'on' && <button type="button" className="btn" onClick={() => { void voice.disable(); setDancesOpen(false); }}>Leave voice</button>}
        {voiceState === 'connecting' && <button type="button" className="btn" onClick={() => { void voice.disable(); setDancesOpen(false); }}>Cancel voice</button>}
      </div>
      {voiceText && <p className="muted small" role="status">{voiceText}</p>}
    </section>}
    <div className="panel bar mobile-dock" role="group" aria-label="Quick controls">
      <button type="button" className="bar-btn" onClick={() => { setDancesOpen(false); onOpenChat(); }}>Chat</button>
      <button ref={actionsToggle} type="button" className="bar-btn" aria-expanded={dancesOpen} aria-controls="touch-action-choices" onClick={() => setDancesOpen(!dancesOpen)}>Actions</button>
      <button type="button" className={`bar-btn voice ${voiceState}${micMuted ? ' muted' : ''}`} onClick={() => { setDancesOpen(false); toggleVoice(); }}
        aria-label={voiceLabel} disabled={voiceState === 'connecting' || callReserved}>{voiceState === 'connecting' ? 'Joining…' : voiceState === 'on' ? voiceLabel : 'Voice'}</button>
      {voiceState === 'on' && micMuted && <TalkButton />}
      <PhoneButton onOpen={() => setDancesOpen(false)} />
    </div>
  </div>;
  return (
    <div className="actionbar">
      {voiceText && <div className="panel voice-error">{voiceText}</div>}
      <div className={`panel bar${voiceState === 'on' ? ' voice-enabled' : ''}`}>
        {touch && <button type="button" className="bar-btn" onClick={onOpenChat}>Chat</button>}
        {EMOTES.slice(0, 5).map((e) => (
          <button key={e.emote} className="bar-btn" onClick={() => game.emote(e.emote)}>
            <kbd>{e.key}</kbd>
            {e.label}
          </button>
        ))}
        <div className="dance-menu" ref={danceMenu}>
          <button className="bar-btn" aria-expanded={dancesOpen} aria-controls="dance-choices" onClick={() => setDancesOpen(!dancesOpen)}>Dances</button>
          {dancesOpen && <div id="dance-choices" className="panel dance-choices">
            {EMOTES.slice(5).map((e) => <button key={e.emote} className="bar-btn" onClick={() => { game.emote(e.emote); setDancesOpen(false); }}><kbd>{e.key}</kbd>{e.label}</button>)}
            <button className="bar-btn" onClick={() => { game.release(); setDancesOpen(false); }}><kbd>X</kbd>Stop dance</button>
            <p className="muted small">Move or press X to stop dancing.</p>
          </div>}
        </div>
        <span className="bar-sep" />
        <button className={`bar-btn voice ${voiceState}${micMuted ? ' muted' : ''}`} onClick={toggleVoice} disabled={voiceState === 'connecting'||callReserved}>
          <kbd>V</kbd>
          {voiceLabel}
        </button>
        {voiceState === 'connecting' && <button className="bar-btn" aria-label="Cancel voice connection" onClick={() => void voice.disable()}>Cancel</button>}
        {voiceState === 'on' && micMuted && <TalkButton />}
        {voiceState === 'on' && (
          <button className="bar-btn" onClick={() => void voice.disable()} title="Leave voice">
            Leave
          </button>
        )}
        <span className="bar-sep" />
        {!touch && <button className="bar-btn" onClick={onToggleMap} aria-expanded={showMap} aria-controls="district-map" aria-keyshortcuts="M">
          <kbd>M</kbd>
          Map
        </button>}
        <PhoneButton />
        <button className="bar-btn" onClick={() => useUI.getState().set({ showHelp: !useUI.getState().showHelp })}>
          <kbd>H</kbd>
          Controls
        </button>
      </div>
    </div>
  );
}

function PhoneButton({onOpen}: {onOpen?: () => void} = {}) {
 const unread=useSocial(s=>s.conversations.filter(c=>c.unread).length);
 return <button className="bar-btn" onClick={()=>{onOpen?.();openPhone();}} aria-keyshortcuts="P" aria-label={unread?`Phone, ${unread} unread conversations`:'Phone'}><kbd>P</kbd>Phone {unread>0&&<span className="phone-unread-badge">{unread}</span>}</button>;
}
