import { useEffect, useState } from 'react';
import { atResortTV } from '@afterlife/shared';
import { useUI } from '../game/store';
import { local } from '../game/state';
import { refreshWatch, useWatch, useWatchPoll, watchBuy, watchNow, watchOpen, watchResolve, watchSell, type WatchMarket } from '../net/watch';
import { openVillaTV } from './VillaTV';
import { toggleVoice } from './ActionBar';
import './watch.css';

const STAKES = [1, 5, 10, 25] as const;
const MINUTES = [1, 3, 5, 10, 15] as const;
const KEY = 'afterlife.watch.collapsed';
const usd = (micro: number) => '$' + (micro / 1e6).toFixed(2);
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const pct = (v: number) => `${Math.round(v * 100)}%`;
/** How long the result of a settled question stays up. */
const RESULT_MS = 25_000;

function useTick(ms = 500) {
  const [, set] = useState(0);
  useEffect(() => { const id = window.setInterval(() => set((n) => n + 1), ms); return () => clearInterval(id); }, [ms]);
}

/** The panel belongs to the TV lounge: it appears on walking in and goes on walking out. */
function useAtTV() {
  const zone = useUI((s) => s.zone);
  const [at, setAt] = useState(() => atResortTV(zone, local.rx, local.rz));
  useEffect(() => {
    const update = () => setAt(atResortTV(zone, local.rx, local.rz));
    update();
    const id = window.setInterval(update, 250);
    return () => clearInterval(id);
  }, [zone]);
  return at;
}

/**
 * The watch party: while a live event plays on the resort TV the host opens short questions, and everyone
 * watching calls them together (and talks it through on voice). Demo money only.
 */
export function WatchParty() {
  const free = useUI((s) => s.zone === 'sol-resort' && !s.showMarkets && !s.showTrading && !s.showVillaTV && !s.showResortBar && !s.showPhone && !s.showMap && !s.showHelp && !s.showCreator && !s.showGameMenu && !s.chatOpen && !s.moderation);
  const atTV = useAtTV();
  useWatchPoll(atTV);
  const view = useWatch((s) => s.view), busy = useWatch((s) => s.busy), error = useWatch((s) => s.error);
  const [stake, setStake] = useState<number>(5);
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } });
  const [setup, setSetup] = useState(false);
  useTick();
  if (!atTV || !free || !view) return null;
  const m = view.market, last = view.last;
  const now = watchNow();
  const showResult = !m && last && last.resolvedAt && now - last.resolvedAt < RESULT_MS ? last : null;
  if (!m && !showResult && !view.host) return null;
  const toggle = (v: boolean) => { setHidden(v); try { localStorage.setItem(KEY, v ? '1' : '0'); } catch { /* lasts until the page reloads */ } };

  if (hidden && m) {
    return <button type="button" className="wp-chip" onClick={() => toggle(false)} aria-label="Show the watch party question">Watch party · {clock(m.closesAt - now)}</button>;
  }
  return (
    <section className="wp-panel" role="region" aria-label="Watch party">
      <header className="wp-head">
        <span className="wp-tag">Watch party · demo money</span>
        <span className="wp-balance">{usd(view.cashMicro)}</span>
        {m && <button type="button" className="wp-x" aria-label="Hide the question" onClick={() => toggle(true)}>–</button>}
      </header>
      {m && <Open m={m} now={now} stake={stake} setStake={setStake} busy={busy} cash={view.cashMicro} />}
      {showResult && <Result m={showResult} />}
      {!m && !showResult && view.host && !setup && <p className="wp-note">No question is open. Start the match on the TV, then ask the first one.</p>}
      {error && <p className="wp-error" role="alert">{error}</p>}
      <Voice />
      {view.host && <Host m={m} busy={busy} setup={setup || !m} onSetup={setSetup} />}
    </section>
  );
}

function Open({ m, now, stake, setStake, busy, cash }: { m: WatchMarket; now: number; stake: number; setStake: (n: number) => void; busy: boolean; cash: number }) {
  const left = m.closesAt - now, live = m.state === 'open' && left > 0;
  const total = Math.max(1, m.closesAt - m.opensAt), mine = m.mine;
  const pctYes = Math.round(m.chance * 100);
  return (
    <>
      {m.event && <p className="wp-event">{m.event}</p>}
      <h3 className="wp-question">{m.question}</h3>
      <div className="wp-clock" aria-label={live ? `Closes in ${clock(left)}` : 'Closed'}>
        <span>{live ? clock(left) : 'Betting closed'}</span>
        <i style={{ width: `${live ? Math.max(0, Math.min(100, (left / total) * 100)) : 0}%` }} />
      </div>
      <div className="wp-odds" role="img" aria-label={`YES ${pctYes} percent, NO ${100 - pctYes} percent`}>
        <span className="wp-yes" style={{ width: `${pctYes}%` }}>YES {pctYes}%</span>
        <span className="wp-no" style={{ width: `${100 - pctYes}%` }}>NO {100 - pctYes}%</span>
      </div>
      <p className="wp-crowd">{m.yesPlayers} calling YES · {m.noPlayers} calling NO · {usd(m.stakedMicro)} in</p>
      {live ? (
        <>
          <div className="wp-stakes" role="group" aria-label="Bet size">
            {STAKES.map((a) => <button key={a} type="button" className="btn" aria-pressed={stake === a} onClick={() => setStake(a)}>${a}</button>)}
          </div>
          <div className="wp-bets">
            <button type="button" className="btn wp-bet yes" disabled={busy || cash < stake * 1e6} onClick={() => void watchBuy(m.id, 'yes', stake)}>YES<small>{pct(m.chance)}</small></button>
            <button type="button" className="btn wp-bet no" disabled={busy || cash < stake * 1e6} onClick={() => void watchBuy(m.id, 'no', stake)}>NO<small>{pct(1 - m.chance)}</small></button>
          </div>
        </>
      ) : <p className="wp-note">Waiting for the host to settle it.</p>}
      {mine && (mine.yesShares > 0 || mine.noShares > 0) && (
        <div className="wp-mine">
          {(['yes', 'no'] as const).map((side) => {
            const shares = side === 'yes' ? mine.yesShares : mine.noShares;
            return shares > 0 ? (
              <div key={side} className="wp-line">
                <span>You: <b className={side}>{side.toUpperCase()}</b> · pays {usd(shares)} if right</span>
                {live && <button type="button" className="btn" disabled={busy} onClick={() => void watchSell(m.id, side)}>Cash out</button>}
              </div>
            ) : null;
          })}
          <small>Put in {usd(mine.spentMicro - mine.soldMicro)} · worth about {usd(mine.worthMicro)} now</small>
        </div>
      )}
    </>
  );
}

function Result({ m }: { m: WatchMarket }) {
  const mine = m.mine, void_ = m.state === 'void';
  const net = mine && mine.payoutMicro !== null ? mine.payoutMicro + mine.soldMicro - mine.spentMicro : null;
  return (
    <div className={'wp-result ' + (void_ ? 'void' : m.outcome ?? '')} role="status">
      <h3 className="wp-question">{m.question}</h3>
      <p className="wp-verdict">{void_ ? 'Called off: everyone gets their money back.' : <>It was <b>{m.outcome?.toUpperCase()}</b>.</>}</p>
      {mine && net !== null && !void_ && <p className={'wp-net ' + (net >= 0 ? 'yes' : 'no')}>{net >= 0 ? `You won ${usd(net)}` : `You lost ${usd(-net)}`}</p>}
    </div>
  );
}

/** Group voice: the same voice chat as everywhere in the resort, one tap from the question. */
function Voice() {
  const state = useUI((s) => s.voice), muted = useUI((s) => s.micMuted), talking = useUI((s) => s.talking);
  const label = state === 'on' ? (talking ? 'Talking' : muted ? 'Mic off · tap to talk' : 'Mic on · tap to mute') : state === 'connecting' ? 'Connecting…' : 'Join voice to call it together';
  return <button type="button" className="btn wp-voice" aria-pressed={state === 'on'} onClick={toggleVoice}>{label}</button>;
}

function Host({ m, busy, setup, onSetup }: { m: WatchMarket | null; busy: boolean; setup: boolean; onSetup: (v: boolean) => void }) {
  const [question, setQuestion] = useState(''), [minutes, setMinutes] = useState<number>(5), [event, setEvent] = useState(() => { try { return localStorage.getItem('afterlife.watch.event') ?? ''; } catch { return ''; } });
  const [armed, setArmed] = useState<'yes' | 'no' | 'void' | null>(null);
  useEffect(() => { setArmed(null); }, [m?.id]);
  useEffect(() => { if (!armed) return; const t = window.setTimeout(() => setArmed(null), 4000); return () => clearTimeout(t); }, [armed]);
  const settle = (outcome: 'yes' | 'no' | 'void') => { if (armed !== outcome) { setArmed(outcome); return; } setArmed(null); void watchResolve(m!.id, outcome); };
  return (
    <div className="wp-host">
      <h4>Host</h4>
      {m ? (
        <div className="wp-settle" role="group" aria-label="Settle the question">
          {(['yes', 'no', 'void'] as const).map((o) => <button key={o} type="button" className={'btn ' + (o === 'void' ? '' : o)} disabled={busy} onClick={() => settle(o)}>{armed === o ? 'Tap again' : o === 'void' ? 'Void' : `It was ${o.toUpperCase()}`}</button>)}
        </div>
      ) : setup && (
        <form onSubmit={(e) => { e.preventDefault(); try { localStorage.setItem('afterlife.watch.event', event); } catch { /* ignore */ } void watchOpen(question, minutes, event, () => { setQuestion(''); onSetup(false); }); }}>
          <input aria-label="Event on the screen" placeholder="Event on the screen (optional)" maxLength={60} value={event} onChange={(e) => setEvent(e.target.value)} />
          <input aria-label="Question" placeholder="Goal in the next 5 minutes?" maxLength={90} value={question} onChange={(e) => setQuestion(e.target.value)} required />
          <div className="wp-minutes" role="group" aria-label="Minutes to call it">
            {MINUTES.map((x) => <button key={x} type="button" className="btn" aria-pressed={minutes === x} onClick={() => setMinutes(x)}>{x} min</button>)}
          </div>
          <button className="btn primary" disabled={busy || question.trim().length < 8}>Open the question</button>
        </form>
      )}
      <button type="button" className="btn wp-tv" onClick={openVillaTV}>Set the stream (TV remote, by the TV)</button>
      <button type="button" className="link" onClick={() => void refreshWatch()}>Refresh</button>
    </div>
  );
}
