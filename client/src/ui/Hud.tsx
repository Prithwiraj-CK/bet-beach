import { DeskDock } from './DeskDock';
import { useDock } from './TerminalFrame';
import {ResortBarControls,openResortBar} from './ResortBar';
import {atResortBar} from '@afterlife/shared';
import { errorText } from '../net/nakama';
import { lazy, Suspense } from 'react';
import { useCalls } from '../net/calls';
import { social, useSocial, openPhone } from '../net/social';
import { VillaTVButton, VillaTVRemote } from './VillaTV';
import {ContextActions} from './ContextActions';
import {TradingDeskButton,openTradingDesk} from './TradingDeskButton';
import {MarketsButton,openMarkets} from './MarketsButton';
import { ArenaButton, openArena } from './ArenaButton';
import { arenaPadAction } from './ArenaHud';
import { playerInArena } from '../net/arenaMarkets';
import {RaceHud} from './RaceHud';
import {WatchParty} from './WatchParty';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent, RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ActionBar, EMOTES, toggleVoice, startTalking, stopTalking } from './ActionBar';
import { Anim, PAIR_SPECS, findResident } from '@afterlife/shared';
import type { PairKind } from '@afterlife/shared';
import { PLAYER_CUSTOMIZATION_ENABLED, useUI } from '../game/store';
import { game } from '../net/game';
import { voice } from '../voice/voice';
import { nearestInteraction, nearestSeat } from '../game/Controller';
import { local } from '../game/state';
import { characterPlacement } from '../game/characterPlacement';
import { nearbyAdminCharacters } from '../game/adminCharacterSelection';
import { clearKeys, movementInputBlocked, touchInputBlocked, seatInputBlocked } from '../game/input';
import { DistrictMap } from './DistrictMap';
import { TouchControls } from './TouchControls';
import { Moderation } from './Moderation';
import { StatusHud } from './StatusHud';
import { GraphicsSettings } from './GraphicsSettings';
import { CharacterCreator } from './CharacterCreator';
import { setBlocked } from '../net/moderation';
import { effectiveView, onScreenDesk } from '../game/deskCamera';


const INVITE_TEXT: Record<PairKind, string> = {
  handshake: 'wants to shake hands',
  highfive: 'wants a high-five',
  hug: 'wants to hug you',
  cuddle: 'wants to cuddle with you',
  holdhands: 'wants to hold your hand',
  dance: 'wants to dance with you',
};

function typing(): boolean {
  const el = document.activeElement;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable);
}


function toggleMap(): void {
  const { showMap, set } = useUI.getState();
  if (showMap && document.getElementById('district-map')?.contains(document.activeElement)) {
    document.querySelector<HTMLButtonElement>('button[aria-controls="district-map"]')?.focus({ preventScroll: true });
  }
  set({ showMap: !showMap });
}

function sitOrStand() {
  if (seatInputBlocked()) return;
  const seat = local.last?.[4] === Anim.Sit ? null : nearestSeat()?.id;
  if (seat === undefined) return;
  clearKeys();
  game.sit(seat);
}

function clickSeat(event: MouseEvent<HTMLButtonElement>) {
  if (event.detail > 0) event.currentTarget.blur();
  sitOrStand();
}

function useLagoonBar() {
  const ui = useUI.getState();
  if (touchInputBlocked(ui)) return;
  if(ui.refreshment||atResortBar(ui.zone,local.x,local.z))openResortBar();
}

function contextualInteract() {
  const ui = useUI.getState();
  if (touchInputBlocked(ui)) return;
  const target = nearestInteraction();
  if (target?.resident) {
    game.talkToResident({ id: target.id });
    return;
  }
  ui.set({ menuTarget: target?.id ?? null });
  if (!target) ui.toast('Nobody close enough to interact with.', 'warn');
}

const CallNotice = lazy(()=>import('./phone/Calls').then(m=>({default:m.CallNotice})));
const Phone = lazy(() => import('./phone/Phone'));

export function Hud({ onSignOut, touch }: { onSignOut: () => void; touch: boolean }) {
  const usingScreen=useUI(s=>s.showTrading||s.showMarkets);
  const wideDesk=useDock(s=>s.wide);
  const dockView=useDock(s=>s.view);
  const atTV=useUI(s=>s.showTrading&&onScreenDesk(s)&&dockView!==undefined);
  const tvMode=useUI(s=>s.showTrading&&effectiveView(dockView)==='tv');
  const showMap = useUI((s) => s.showMap);
  const showPhone = useUI(s=>s.showPhone);
  const hasCall = useCalls(s=>!!s.current);
  const chatOpen = useUI((s) => s.chatOpen);
  const touchBlocked = useUI(movementInputBlocked);
  const showTouchControls = touch && !touchBlocked;
  const chatInput = useRef<HTMLInputElement>(null);
  const openChat = useCallback(() => {
    clearKeys();
    // Focus during the tap so iOS can open the software keyboard.
    flushSync(() => useUI.getState().set({ chatOpen: true, menuTarget: null, showHelp: false }));
    chatInput.current?.focus();
  }, []);

  // Global game keys.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = useUI.getState();
      if (ui.showPhone) {
        if (e.key==='Escape' || (e.code==='KeyP'&&!typing()&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey)) { e.preventDefault(); ui.set({showPhone:false}); }
        return;
      }
      if (e.code==='KeyP'&&!typing()&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!ui.moderation&&!ui.showCreator&&!ui.showVillaTV&&!ui.showResortBar&&!ui.showTrading&&!ui.showMarkets&&!ui.showArena) { e.preventDefault(); openPhone(); return; }
      // E still sits you down (or stands you up) while a trading TV is open.
      if (ui.showTrading && e.code === 'KeyE' && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !typing()) { e.preventDefault(); sitOrStand(); return; }
      if (ui.showTrading || ui.showMarkets || ui.showArena || ui.showAccount) return; // those dialogs handle Escape themselves
      if (ui.moderation || ui.showCreator || ui.showVillaTV || ui.showResortBar) return;
      if (ui.showGameMenu) {
        if (e.key === 'Escape') ui.set({ showGameMenu: false });
        return;
      }
      if (e.code === 'KeyM' && !typing() && !e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        toggleMap();
        return;
      }
      if (e.key === 'Escape') {
        if (ui.showMap && !ui.chatOpen && !ui.showHelp && ui.menuTarget === null) {
          toggleMap();
          return;
        }
        ui.set({ menuTarget: null, chatOpen: false, showHelp: false });
        (document.activeElement as HTMLElement | null)?.blur?.();
        return;
      }
      if (e.code === 'Space') {
        if (typing() || e.altKey || e.ctrlKey || e.metaKey ||
            document.activeElement?.closest('button:focus-visible, select, [role="button"]:focus-visible')) return;
        e.preventDefault();
        if (!e.repeat && !touchInputBlocked(ui)) game.jump();
        return;
      }
      if (typing() || e.repeat) return;
      switch (e.code) {
        case 'Enter':
          if (document.activeElement?.closest('button')) break;
          e.preventDefault();
          openChat();
          break;
        case 'KeyR':
          useLagoonBar();
          break;
        case 'KeyT':
          if (!e.altKey && !e.ctrlKey && !e.metaKey) openTradingDesk();
          break;
        case 'KeyG':
          if (!e.altKey && !e.ctrlKey && !e.metaKey) { if (playerInArena()) openArena(); else openMarkets(); }
          break;
        case 'KeyE':
          sitOrStand();
          break;
        case 'KeyB':
          if (!touchInputBlocked(ui) && !e.altKey && !e.ctrlKey && !e.metaKey) game.emote('point');
          break;
        case 'KeyC':
          if (!ui.showMap && !touchInputBlocked(ui) && !e.altKey && !e.ctrlKey && !e.metaKey) game.toggleCrouch();
          break;
        case 'KeyF':
          if (arenaPadAction()) break;
          contextualInteract();
          break;
        case 'Digit1':
        case 'Digit2':
        case 'Digit3':
        case 'Digit4':
        case 'Digit5':
        case 'Digit6':
        case 'Digit7':
        case 'Digit8':
          game.emote(EMOTES[Number(e.code.slice(-1)) - 1].emote);
          break;
        case 'KeyX':
          game.release();
          break;
        case 'KeyV':
          toggleVoice();
          break;
        case 'KeyH':
          ui.set({ showHelp: !ui.showHelp });
          break;
        case 'KeyY':
        case 'KeyN': {
          const inv = ui.invites[ui.invites.length - 1];
          if (inv) game.reply(inv.inviteId, e.code === 'KeyY');
          break;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openChat]);

  // Push-to-talk: hold Z. Releasing, switching tab or clicking away always closes the microphone.
  useEffect(() => {
    let held = false;
    const typingNow = () => { const el = document.activeElement as HTMLElement | null; return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable); };
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'KeyZ' || e.repeat || e.altKey || e.ctrlKey || e.metaKey || held || typingNow()) return;
      held = true; startTalking();
    };
    const release = () => { if (held) { held = false; stopTalking(); } };
    const up = (e: KeyboardEvent) => { if (e.code === 'KeyZ') release(); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', release);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', release); release(); };
  }, []);

  return (
    <div className={['hud', touch && 'touch-hud', chatOpen && 'chat-open', usingScreen && 'desk-open', usingScreen && wideDesk && 'desk-wide', atTV && 'desk-onscreen', tvMode && 'desk-tvmode'].filter(Boolean).join(' ')}>
      <StatusHud onSignOut={onSignOut} />
      {showMap && <DistrictMap onClose={toggleMap} />}
      <ResortBarControls />
      <VillaTVButton />
      <TradingDeskButton />
      <MarketsButton />
      <ArenaButton />
      <RaceHud />
      <WatchParty />
      <DeskDock />
      <VillaTVRemote />
      <Toasts />
      <Invites />
      <InteractionMenu />
      <ContextActions>{(!touch || showTouchControls) && <Prompt touch={touch} />}</ContextActions>
      <Chat touch={touch} input={chatInput} onOpen={openChat} />
      <ActionBar touch={touch} onOpenChat={openChat} onToggleMap={toggleMap} />
      {showTouchControls && <TouchControls />}
      <Help touch={touch} />
      <Moderation />
      {hasCall && !showPhone && <Suspense fallback={null}><CallNotice/></Suspense>}
      {showPhone && <Suspense fallback={<div className="terrain-loading" role="status">Opening phone…</div>}><Phone /></Suspense>}
      {PLAYER_CUSTOMIZATION_ENABLED && <CharacterCreator />}
    </div>
  );
}

function Prompt({ touch }: { touch: boolean }) {
  const full = useUI((s) => s.prompt);
  // With a trading TV open only sit and stand are offered: the other actions would cover the terminal or do nothing.
  const trading = useUI((s) => s.showTrading);
  const prompt = trading ? full?.split('   ·   ').find((part) => part.startsWith('E  ')) ?? null : full;
  const grab=useUI(s=>s.adminGrab?.owner===s.myId?s.adminGrab:null);
  if(grab)return <button className="btn" onClick={()=>game.ungrabCharacter()}><kbd>X</kbd> Ungrab / place {grab.name} here</button>;
  if (!prompt) return null;
  return (
    <>
      {prompt.split('   ·   ').map((part, i) => {
        const [k, ...rest] = part.split('  ');
        const label = rest.join('  ');
        const action = k === 'E' ? clickSeat : k === 'F' ? () => { if (!arenaPadAction()) contextualInteract(); } : k === 'R' ? useLagoonBar : () => game.release();
        if (touch) {
          return <button type="button" key={k} className="btn" onClick={action}>{label}</button>;
        }
        if (k === 'X' || k === 'E' || k === 'F' || k === 'R') {
          return <button type="button" key={k} className="prompt-item prompt-action" aria-keyshortcuts={k}
            onClick={action}><kbd>{k}</kbd>{label}</button>;
        }
        return (
          <span key={i} className="prompt-item">
            <kbd>{k}</kbd>
            {label}
          </span>
        );
      })}
    </>
  );
}

function Toasts() {
  const toasts = useUI((s) => s.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.key} className={`panel toast ${t.tone}`}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

function Invites() {
  const invites = useUI((s) => s.invites);
  const players = useUI((s) => s.players);
  const [, force] = useState(0);
  useEffect(() => {
    if (!invites.length) return;
    const t = setInterval(() => {
      const now = Date.now();
      const live = useUI.getState().invites.filter((i) => i.expiresAt > now);
      if (live.length !== useUI.getState().invites.length) useUI.setState({ invites: live });
      force((n) => n + 1);
    }, 200);
    return () => clearInterval(t);
  }, [invites.length]);
  if (!invites.length) return null;
  return (
    <div className="invites">
      {invites.map((inv) => {
        const left = Math.max(0, inv.expiresAt - Date.now());
        return (
          <div key={inv.inviteId} className="panel invite" role="dialog" aria-label="Interaction request">
            <div className="invite-text">
              <strong>{players[inv.from]?.name ?? 'Someone'}</strong> {INVITE_TEXT[inv.kind]}
            </div>
            <div className="invite-actions">
              <button className="btn primary" onClick={() => game.reply(inv.inviteId, true)}>
                Accept <kbd>Y</kbd>
              </button>
              <button className="btn" onClick={() => game.reply(inv.inviteId, false)}>
                Decline <kbd>N</kbd>
              </button>
            </div>
            <div className="timer" style={{ transform: `scaleX(${left / 15000})` }} />
          </div>
        );
      })}
    </div>
  );
}

function InteractionMenu() {
  const target = useUI((s) => s.menuTarget);
  const admin=useUI(s=>s.canManageWorld);
  const zone=useUI(s=>s.zone);
  const grab=useUI(s=>s.adminGrab);
  const npc=target!==null&&target<0?findResident(zone,target):undefined;
  const meta = useUI((s) => (s.menuTarget !== null ? s.players[s.menuTarget] : undefined));
  const voiceOn = useUI((s) => s.voice === 'on');
  const muted = useUI((s) => (meta ? !!s.mutedUsers[meta.userId] : false));
  const own = useUI((s) => meta ? s.blocks?.own.includes(meta.userId) : false);
  const restricted = useUI((s) => meta ? s.blocks?.restricted.includes(meta.userId) : false);
  const [busy, setBusy] = useState(false);
  const friendship = useSocial(s=>meta?s.people.find(p=>p.id===meta.userId)?.state:undefined);
  if(target===0&&admin) {
    const people=nearbyAdminCharacters(zone,{x:local.rx,z:local.rz},characterPlacement);
    return <div className="panel menu" role="menu" aria-label="Nearby characters">
      <div className="menu-head"><strong>Nearby characters</strong></div>
      <div style={{maxHeight:'50vh',overflowY:'auto'}}>
        {people.map(person=><button key={person.id} className="menu-item" style={{width:'100%',gap:'1rem'}} onClick={()=>useUI.getState().set({menuTarget:person.id})}>{person.name}<span className="muted small">{person.distance.toFixed(1)} m</span></button>)}
        {!people.length&&<p className="muted small">No NPCs within 12 metres.</p>}
      </div>
      {grab&&<button className="menu-item" onClick={()=>{game.ungrabCharacter();useUI.getState().set({menuTarget:null});}}>Ungrab / place here</button>}
      <button className="menu-item subtle" onClick={()=>useUI.getState().set({menuTarget:null})}>Close</button>
    </div>;
  }
  if(target!==null&&npc&&admin)return <div className="panel menu" role="menu">
    <div className="menu-head"><strong>{npc.name}</strong></div>
    <button className="menu-item" onClick={()=>{clearKeys();game.grabCharacter(target);useUI.getState().set({menuTarget:null});}}>Grab character</button>
    {grab&&<button className="menu-item" onClick={()=>{game.ungrabCharacter();useUI.getState().set({menuTarget:null});}}>Ungrab / place here</button>}
    <button className="menu-item" onClick={()=>{useUI.getState().set({menuTarget:null});game.talkToResident({id:target},true);}}>Regular interactions</button>
    <button className="menu-item subtle" onClick={()=>useUI.getState().set({menuTarget:null})}>Close</button>
  </div>;
  if (target === null || !meta) return null;
  const changeBlock = async (blocked: boolean) => {
    setBusy(true);
    try {
      await setBlocked(meta.userId, blocked);
      useUI.getState().toast(blocked ? 'Player blocked.' : 'Player unblocked.');
    } catch { useUI.getState().toast('Could not change this block. Try again.', 'warn'); }
    finally { setBusy(false); }
  };
  const report = () => {
    clearKeys();
    useUI.getState().set({ menuTarget: null, moderation: { kind: 'report', userId: meta.userId, name: meta.name } });
  };
  const close = () => useUI.getState().set({ menuTarget: null });
  const ask = (kind: PairKind) => {
    game.invite(target, kind);
    close();
  };
  return (
    <div className="panel menu" role="menu">
      <div className="menu-head">
        <div className="avatar-dot" style={{ background: meta.appearance.topColor }} />
        <div>
          <div className="menu-name">{meta.name}</div>
          <div className="muted small">{admin ? 'Admin placement controls' : restricted ? 'Interaction unavailable' : 'Ask first. They choose.'}</div>
        </div>
      </div>
      {admin && <button className="menu-item" onClick={()=>{clearKeys();game.grabCharacter(target);close();}}>Grab character</button>}
      {restricted ? (
        own && <button className="menu-item" disabled={busy} onClick={() => void changeBlock(false)}>Unblock</button>
      ) : <>
      <button className="menu-item" onClick={() => { game.emote('wave'); close(); }}>
        Wave
      </button>
      <button className="menu-item" onClick={()=>{openPhone('messages');void social.openPerson({id:meta.userId,name:meta.name,username:meta.name}).catch(async e=>useUI.getState().toast(await errorText(e),'warn'));}}>Message privately</button>
      <button className="menu-item" disabled={busy||friendship===0||friendship===1} onClick={()=>void (async()=>{setBusy(true);try{await social.friend({id:meta.userId,name:meta.name,username:meta.name});useUI.getState().toast(friendship===2?'Friend request accepted.':'Friend request sent.');}catch(e){useUI.getState().toast(await errorText(e),'warn');}finally{setBusy(false);}})()}>{friendship===0?'Friends':friendship===1?'Request sent':friendship===2?'Accept friend request':'Add friend'}</button>
      {(Object.keys(PAIR_SPECS) as PairKind[]).map((k) => (
        <button key={k} className="menu-item" disabled={k==='cuddle' && !meta.canCuddle} title={k==='cuddle' && !meta.canCuddle ? 'Ask this player to reload to enable cuddling' : undefined} onClick={() => ask(k)}>
          {PAIR_SPECS[k].label}
          <span className="muted small">request</span>
        </button>
      ))}
      {voiceOn && (
        <button className="menu-item" onClick={() => voice.setUserMuted(meta.userId, !muted)}>
          {muted ? 'Unmute their voice' : 'Mute their voice'}
        </button>
      )}
      <button className="menu-item" disabled={busy} onClick={() => void changeBlock(true)}>Block</button>
      <button className="menu-item" onClick={report}>Report</button>
      </>}
      <button className="menu-item subtle" onClick={close}>
        Close <kbd>Esc</kbd>
      </button>
    </div>
  );
}

function Chat({ touch, input, onOpen }: { touch: boolean; input: RefObject<HTMLInputElement | null>; onOpen: () => void }) {
  const chat = useUI((s) => s.chat);
  const open = useUI((s) => s.chatOpen);
  const [text, setText] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const closeChat = () => useUI.getState().set({ chatOpen: false });
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [chat.length]);
  const now = Date.now();
  const visible = open ? chat : chat.filter((c) => now - c.at < 20000);
  return (
    <div className={`chat${open ? ' open' : ''}`}>
      <div className="chat-log" ref={log}>
        {visible.slice(-12).map((c) => (
          <div key={c.key} className="chat-line">
            <span className="chat-name">{c.name}</span> {c.text}
          </div>
        ))}
      </div>
      {open ? (
        <form
          className="chat-form"
          onSubmit={(e) => {
            e.preventDefault();
            const t = text.trim();
            if (t) game.chat(t);
            setText('');
            closeChat();
          }}
        >
          <input
            ref={input}
            value={text}
            maxLength={240}
            placeholder="Say something to people nearby…"
            onChange={(e) => setText(e.target.value)}
            onBlur={touch ? undefined : () => { if (!text) closeChat(); }}
            aria-label="Nearby chat message"
            enterKeyHint="send"
          />
          {touch && (
            <>
              <button type="submit" className="btn primary">Send</button>
              <button type="button" className="btn" onClick={closeChat}>Close</button>
            </>
          )}
        </form>
      ) : !touch && (
        <button className="chat-hint" onClick={onOpen}>
          <kbd>Enter</kbd> Chat nearby
        </button>
      )}
    </div>
  );
}


function Help({ touch }: { touch: boolean }) {
  const show = useUI((s) => s.showHelp);
  if (!show) return null;
  const rows: [string, string][] = touch ? [
    ['Left thumbstick', 'Move'],
    ['Run', 'Toggle running on foot'],
    ['Jump', 'Jump'],
    ['Sit / Stand up', 'Use a nearby chair or lounger'],
    ['Drag the scene', 'Turn the camera'],
    ['Tap a nearby player', 'Open interactions'],
    ['Prediction markets', 'Visit the pm-AMM Hall beyond the infinity pool'],
    ['Smoke', 'Play the smoking animation and lose life'],
    ['Blow kiss', 'Send a kiss in the direction you’re facing'],
  ] : [
    ['W A S D', 'Move'],
    ['Shift', 'Run'],
    ['C', 'Crouch / stand up'],
    ['Space', 'Jump'],
    ['Drag', 'Turn the camera'],
    ['E', 'Sit down / stand up'],
    ['T', 'Trading desk (stand at one of the club’s five screens)'],
    ['R', 'Lagoon Bar menu when nearby or holding a drink'],
    ['G', 'pm-AMM Hall: create YES/NO questions and trade USDC'],
    ['B', 'Point ahead / stop pointing'],
    ['F', 'Interact with a nearby person'],
    ['Click a nearby person', 'Open player interactions or the bar menu'],
    ['1 2 3 4 5', 'Wave, dance, clap, smoke, blow a kiss'],
    ['6 7', 'Twerk and bar dance'],
    ['Y / N', 'Accept / decline a request'],
    ['X', 'Let go of hands or stop a dance'],
    ['Enter', 'Chat with people nearby'],
    ['V', 'Join voice / mute mic'],
    ['Z (hold)', 'Push to talk: joins voice and opens your mic while held'],
    ['P', 'Phone: friends, messages and calls'],
    ['M', 'Open or close the resort map'],
  ];
  return (
    <section className="panel help" aria-label="Controls">
      <header className="help-title">
        <strong>Controls</strong>
        <button type="button" className="btn" onClick={() => useUI.getState().set({ showHelp: false })}>Close</button>
      </header>
      <GraphicsSettings />
      {rows.map(([k, v]) => (
        <div key={k} className="help-row">
          <kbd>{k}</kbd>
          <span>{v}</span>
        </div>
      ))}
    </section>
  );
}
