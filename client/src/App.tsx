import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { Session } from '@heroiclabs/nakama-js';
import { AuthScreen } from './ui/AuthScreen';
import { Nameplates } from './ui/Nameplates';
import { restoreSession, signOut } from './net/nakama';
import { claimGoogleReturn, finishGoogleReturn, signOutEmail, tellOnceInGame } from './net/signIn';
import { calls } from './net/calls';
import { game } from './net/game';
import { useUI } from './game/store';
import { useTouchDevice } from './game/device';
import { preloadEntry } from './game/preloadEntry';
import { useNewVersion } from './net/newVersion';

const loadGameScene = () => import('./game/GameScene').then((module) => ({ default: module.GameScene }));
const GameScene = lazy(loadGameScene);
const Hud = lazy(() => import('./ui/Hud').then((module) => ({ default: module.Hud })));

export function App() {
  const [booting, setBooting] = useState(true);
  // Each page visit asks the player to enter, even with a remembered sign-in:
  // the click also lets the browser play sound.
  const [entered, setEntered] = useState(false);
  const entryStart = useRef(0);
  const [entryMs, setEntryMs] = useState<number | null>(null);
  const touch = useTouchDevice();
  const session = useUI((s) => s.session);
  const myId = useUI((s) => s.myId);
  const status = useUI((s) => s.status);
  const statusText = useUI((s) => s.statusText);
  const updated = useNewVersion(status);
  const zoneFade = useUI((s) => s.zoneFade);
  const loadingAvatar = useUI((s) => !s.avatarReady && !s.showCreator);
  const loadingWorld = useUI((s) => !s.sceneReady && !s.showCreator);
  const preparing = loadingAvatar || loadingWorld;
  const avatarStage = useUI(s => s.avatarStage);
  const [slowEntry, setSlowEntry] = useState(false);
  useEffect(() => {
    setSlowEntry(false);
    if (!entered || status !== 'online' || !preparing) return;
    const timer = window.setTimeout(() => setSlowEntry(true), 15000);
    return () => window.clearTimeout(timer);
  }, [entered, status, preparing]);

  useEffect(()=>{
    if(entered && session && status === 'online' && !preparing && entryMs === null && entryStart.current)
      setEntryMs(Math.round(performance.now()-entryStart.current));
  },[entered,session,status,preparing,entryMs]);

  useEffect(() => {
    let active = true;
    finishGoogleReturn()
      .then(restoreSession)
      .then((s) => {
        if (!active || !s) return;
        useUI.getState().set({ session: s });
        const failed = claimGoogleReturn()?.error;
        if (failed) tellOnceInGame(failed);
      })
      .finally(() => {if(active)setBooting(false);});
    return()=>{active=false;};
  }, []);

  useEffect(() => {
    if (!session || !entered || booting) return;
    void loadGameScene().catch(()=>{}); // Parse scene/avatar code alongside the network join.
    preloadEntry();
    void game.connect(session);
    return () => game.disconnect();
  }, [session, entered, booting]);

  const start = () => {
    entryStart.current=performance.now();setEntryMs(null);
    setEntered(true);
  };
  const stepOut = () => setEntered(false);

  // A dropped connection already interrupts play, so a waiting update is applied right then.
  useEffect(() => {
    if (updated && (status === 'disconnected' || status === 'error')) window.location.reload();
  }, [updated, status]);

  const enter = (s: Session) => {entryStart.current=performance.now();setEntryMs(null);useUI.getState().set({ session: s });};
  const leave = async () => {
    const s = useUI.getState().session;
    calls.logout();
    game.disconnect();
    const revocation = s ? signOut(s) : Promise.resolve();
    void signOutEmail();
    useUI.getState().set({ session: null, chat: [], toasts: [] });
    stepOut();
    await revocation;
  };
  useEffect(() => useUI.getState().set({ leave: () => void leave() }), []);

  if (booting) return <div className="splash" role="status">Restoring sign-in…</div>;
  if (!session) return <AuthScreen onSession={(s) => { enter(s); setEntered(true); }} onReturned={enter} touch={touch} />;
  if (!entered) return <Welcome name={session.username ?? ''} status={status} touch={touch} onEnter={start} onSignOut={leave} />;

  return (
    <div className={touch ? 'game touch-game' : 'game'} data-game-ready={status === 'online' && !preparing} data-entry-ms={entryMs}>
      {myId >= 0 && <Suspense fallback={null}><GameScene touch={touch} /></Suspense>}
      <Nameplates />
      {updated && status === 'online' && <div className="update-banner panel" role="status"><span>A new version of the resort is ready.</span><button type="button" className="btn primary" onClick={() => window.location.reload()}>Refresh</button></div>}
      {!!zoneFade && <div key={zoneFade} className="zone-fade" aria-hidden="true" />}
      {preparing && status === 'online' && <div className="entry-loading" role="status" data-world-ready={!loadingWorld} data-avatar-ready={!loadingAvatar}>
        <div className="panel"><p className="muted small">BET BEACH</p><h2>Entering Bet Beach</h2>
          <p>{loadingWorld ? 'Loading the resort…' : 'Resort ready'}</p>
          <p>{!loadingAvatar ? 'Character ready' : avatarStage === 'downloading' ? 'Loading your character…'
            : avatarStage === 'fitting' ? 'Fitting your character…' : avatarStage === 'gpu' ? 'Preparing character graphics…' : 'Loading character files…'}</p>
          {slowEntry && <><p className="muted">This is taking longer than usual. You can reload safely; your account stays saved.</p>
            <button type="button" className="btn" onClick={() => window.location.reload()}>Reload</button></>}
          <button type="button" className="btn" onClick={stepOut}>Cancel</button>
        </div>
      </div>}
      {status === 'online' ? (
        <div inert={preparing} aria-busy={preparing}><Suspense fallback={null}><Hud onSignOut={leave} touch={touch} /></Suspense></div>
      ) : (
        <div className="overlay">
          <div className="panel status-card">
            <div className="status-title">{status === 'connecting' ? 'Connecting' : status === 'disconnected' ? 'Disconnected' : 'Something went wrong'}</div>
            <p className="muted">{statusText}</p>
            {status !== 'connecting' && (
              <div className="row">
                <button className="btn primary" onClick={() => void game.connect(session)}>
                  Reconnect
                </button>
                <button className="btn" onClick={leave}>
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The front door for a remembered sign-in. */
function Welcome({ name, status, touch, onEnter, onSignOut }: { name: string; status: string; touch: boolean; onEnter: () => void; onSignOut: () => void }) {
  return (
    <div className={touch ? 'auth touch-auth' : 'auth'} data-connection-status={status}>
      <div className="auth-shade" />
      <div className="auth-layout">
        <div className="brand">
          <div className="wordmark">BET BEACH</div>
          <p className="tagline">Prediction markets, perps and pools you play with friends, in a 3D resort on Solana.</p>
        </div>
        <div className="panel auth-card">
          <p className="muted">Signed in{name ? ' as ' + name : ''}.</p>
          <button type="button" className="btn primary wide" onClick={onEnter}>Enter Bet Beach</button>
          <button type="button" className="link" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
