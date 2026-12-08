import { useEffect, useState } from 'react';
import { useArenaLive } from '../game/arenaLive';
import { useUI } from '../game/store';
import { featuredMarket, marketsApi, onWin, playerInArena, refreshMarkets, refreshWallet, requestId, runningRound, timeLeft, useMarkets, winningNow, type MarketView, type WinEvent } from '../net/arenaMarkets';
import { openArena } from './ArenaButton';
import { saveCard, shareWin, xIntent } from './arenaShare';

const AMOUNTS = [1, 5, 10, 25] as const;
let amount = 5;
let busy = false;
let lockedToastAt = 0;

/** The call this player already made on a question: their stake, or their first buy if they came in late. */
function myCall(m: MarketView): { side: 'yes' | 'no'; how: string } | null {
  if (m.my.side) return { side: m.my.side, how: `${m.my.staked} test USDC staked` };
  if (m.my.bought) return { side: m.my.bought, how: 'bought in while it traded' };
  return null;
}

/** What standing on a side does right now: stake while staking is open, buy in while it trades. One call per round. */
function padAction(m: MarketView | null) {
  if (!m || myCall(m)) return null;
  if (m.phase === 'betting' && m.commitEnd - Date.now() > 3000) return 'stake' as const;
  if (m.phase === 'trading' && m.tradable) return 'buy' as const;
  return null;
}

/** F on the YES or NO floor. Returns false when the player is not on a side, so F keeps its usual job. */
export function arenaPadAction(): boolean {
  const side = useArenaLive.getState().pad;
  if (!side) return false;
  const m = featuredMarket(useMarkets.getState().markets), action = padAction(m);
  const ui = useUI.getState();
  const called = m && myCall(m);
  if (called) {
    if (Date.now() - lockedToastAt > 4000) { lockedToastAt = Date.now(); ui.toast(`Your call is locked in: ${called.side.toUpperCase()}. Wait for the result.`); }
    return true;
  }
  if (!m || !action) { ui.toast('Nothing to stake on right now. The next SOL round opens in a moment.', 'warn'); return true; }
  if (busy) return true;
  busy = true;
  const label = side.toUpperCase();
  const done = action === 'stake'
    ? marketsApi('POST', 'stake', { requestId: requestId(), id: m.id, side, usdc: amount }).then(() => `You staked ${amount} on ${label}. The most you can lose is your stake.`)
    : marketsApi<{ received: number }>('POST', 'trade', { requestId: requestId(), id: m.id, action: side === 'yes' ? 'buyYes' : 'buyNo', amount }).then((r) => `You bought ${r.received.toFixed(2)} ${label} shares for ${amount}.`);
  ui.toast(`${action === 'stake' ? 'Staking' : 'Buying'} ${amount} on ${label}…`);
  done.then((text) => ui.toast('✅ ' + text), (e: Error) => ui.toast(e.message, 'warn')).finally(() => { busy = false; void refreshMarkets(); void refreshWallet(); });
  return true;
}

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}

/** The bar that appears while standing on YES or NO. */
function PadBar() {
  const pad = useArenaLive((s) => s.pad), crowd = useArenaLive((s) => s.crowd);
  const markets = useMarkets((s) => s.markets), price = useMarkets((s) => s.price);
  const [size, setSize] = useState(amount);
  const now = useNow(500);
  if (!pad) return null;
  const m = featuredMarket(markets, now), action = padAction(m), label = pad.toUpperCase();
  // While the next round takes stakes, the one the player already called is still running.
  const running = runningRound(markets, now), mineNow = running && running.id !== m?.id ? myCall(running) : null;
  const runningAhead = running ? winningNow(running, price) : null;
  const liveLine = running && mineNow ? (
    <p className="small"><b>Running now: you called {mineNow.side.toUpperCase()}</b>{runningAhead === null ? '' : runningAhead ? ' · ▲ winning' : ' · ▼ losing'}
      {running.jupiter && running.jupiter.end > now ? ' · ends in ' + timeLeft(running.jupiter.end, now) : ' · waiting for Jupiter’s result'}</p>
  ) : null;
  const ahead = m ? winningNow(m, price) : null;
  const called = m ? myCall(m) : null;
  if (m && called) {
    // winningNow already answers for the player's own side.
    const right = ahead;
    const ends = m.phase === 'betting' ? m.commitEnd : m.jupiter?.end ?? m.marketEnd;
    const waiting = m.tradable || m.phase === 'practice';
    const other = called.side === 'yes' ? 'NO' : 'YES';
    const alone = m.phase === 'betting' && (called.side === 'yes' ? m.stakes.no : m.stakes.yes) === 0;
    return (
      <div className={'arena-pad arena-pad-' + called.side} role="region" aria-label="Your call">
        {liveLine}
        <p className="arena-pad-q">{m.question}</p>
        <p className="arena-locked"><b>Locked in: you called {called.side.toUpperCase()}</b> · {called.how}</p>
        <p className="small">{right === null ? '' : right ? '▲ You are winning right now · ' : '▼ You are losing right now · '}
          {m.phase === 'betting' ? 'staking closes' : waiting ? 'the result comes' : 'settling'} {m.phase === 'betting' || waiting ? 'in ' + timeLeft(ends, now) : 'now'}{m.phase === 'practice' ? '' : ` · pot ${m.stakes.pot.toFixed(0)}`}</p>
        {m.phase === 'practice' ? (
          <p className="small">Practice round: nobody took {other}, so your stake is back in your wallet. A right call still scores a point.</p>
        ) : alone ? (
          <p className="small">Nobody is on {other} yet. If nobody joins, it becomes a practice round: your stake comes back and a right call still scores a point.</p>
        ) : (
          <p className="small muted">One call per round. Press G to trade the market if you want to do more.</p>
        )}
      </div>
    );
  }
  return (
    <div className={'arena-pad arena-pad-' + pad} role="region" aria-label={`Standing on ${label}`}>
      {liveLine}
      {!m || !action ? (
        <p><b>You are on {label}.</b> The next 5-minute SOL round opens in a moment.</p>
      ) : (
        <>
          <p className="arena-pad-q">{m.question}</p>
          <p className="small">{crowd.yes} on YES · {crowd.no} on NO · pot {m.stakes.pot.toFixed(0)} · {action === 'stake' ? 'staking closes' : 'the round ends'} in {timeLeft(action === 'stake' ? m.commitEnd : m.jupiter?.end ?? m.marketEnd, now)}
            {m.my.side ? ` · you're on ${m.my.side.toUpperCase()}${ahead === null ? '' : ahead ? ', winning right now' : ', losing right now'}` : ''}</p>
          <div className="row">
            {AMOUNTS.map((a) => <button key={a} type="button" className="btn" aria-pressed={size === a} onClick={() => { amount = a; setSize(a); }}>{a}</button>)}
            <button type="button" className={'btn primary arena-go ' + pad} onClick={() => arenaPadAction()}><kbd>F</kbd> {action === 'stake' ? 'Stake' : 'Buy'} {size} on {label}</button>
          </div>
          <p className="small muted">{action === 'stake' ? 'One call per round. The most you can lose is your stake.' : 'One call per round. A winning share pays 1 test USDC.'} Test money on Solana devnet.</p>
        </>
      )}
    </div>
  );
}

/** Everyone in the arena sees the last minute of staking. */
function LastCall() {
  const markets = useMarkets((s) => s.markets);
  const now = useNow(500);
  const pad = useArenaLive((s) => s.pad);
  const closing = markets.filter((m) => m.phase === 'betting' && m.commitEnd > now && m.commitEnd - now < 60_000).sort((a, b) => a.commitEnd - b.commitEnd)[0];
  if (!closing || pad) return null;
  return (
    <button type="button" className="arena-lastcall" onClick={() => openArena(closing.id, 'live')}>
      <b>LAST CALL · {timeLeft(closing.commitEnd, now)}</b> <span>{closing.question}</span> <span className="small">{closing.stakes.people} in · pot {closing.stakes.pot.toFixed(0)} · tap to get in</span>
    </button>
  );
}

/** The big moment when this player wins, with a card to share that brings friends straight into the arena. */
function WinBanner() {
  const [win, setWin] = useState<WinEvent | null>(null);
  const [said, setSaid] = useState('');
  useEffect(() => onWin((e) => { if (e.mine) { setWin(e); setSaid(''); } }), []);
  // Long enough to reach for the share button; any tap outside the buttons closes it sooner.
  useEffect(() => { if (!win) return; const id = window.setTimeout(() => setWin(null), 15000); return () => clearTimeout(id); }, [win]);
  if (!win) return null;
  const keep = (e: React.MouseEvent) => e.stopPropagation();
  return (
    <div className="arena-win" role="status" onClick={() => setWin(null)}>
      <div className="arena-coins" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <span key={i} style={{ left: `${(i * 53) % 100}%`, animationDelay: `${(i % 6) * 0.18}s` }}>●</span>)}</div>
      <p className="arena-win-title">YOU CALLED IT</p>
      <p className="arena-win-amount">{win.usdc > 0 ? `+${win.usdc.toFixed(2)} test USDC` : '+1 POINT'}</p>
      {win.question && <p className="small">{win.question}</p>}
      <p className="small muted">{win.usdc > 0 ? 'Paid straight into your wallet. You are on the leaderboard.' : 'Practice round: no money moved. You are on the leaderboard.'}</p>
      <div className="arena-share" onClick={keep}>
        <button type="button" className="btn primary" onClick={() => void shareWin(win).then((r) => setSaid(r === 'copied' ? 'Copied: paste it anywhere.' : r === 'shared' ? 'Shared.' : ''))}>Share my win</button>
        <a className="btn" href={xIntent(win)} target="_blank" rel="noopener noreferrer">Post on X</a>
        <button type="button" className="btn" onClick={() => void saveCard(win)}>Save card</button>
      </div>
      {said && <p className="small" role="status">{said}</p>}
    </div>
  );
}

/** Every popup here belongs to the building: outside it, the arena is silent. */
export function ArenaHud() {
  const inResort = useUI((s) => s.zone === 'sol-resort' && s.status === 'online');
  const [inside, setInside] = useState(playerInArena);
  useEffect(() => {
    const id = window.setInterval(() => setInside(playerInArena()), 300);
    return () => clearInterval(id);
  }, []);
  if (!inResort || !inside) return null;
  return (<><PadBar /><LastCall /><WinBanner /></>);
}
