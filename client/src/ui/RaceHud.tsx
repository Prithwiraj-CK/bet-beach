import { lazy, Suspense, useEffect, useState } from 'react';
import { raceSwimmer } from '@afterlife/shared';
import { requestId, timeLeft, type MarketWallet } from '../net/markets';
import { raceApi, raceClock, raceWalletApi, realRaceConfirm, realRaceQuote, refreshRace, setRaceMode, useRace, useRaceMode, useRacePoll, type RealQuote } from '../net/race';
import { SafeBoundary } from './SafeBoundary';
import { useUI } from '../game/store';
import './race.css';

const AMOUNTS = [1, 5, 10, 25] as const;
const PrivyAccountDialog = lazy(() => import('./PrivyAccountDialog'));

/** The betting panel on the pool terrace: who is swimming, their chances, and one tap to bet. */
export function RaceHud() {
  useRacePoll();
  const free = useUI((s) => s.zone === 'sol-resort' && !s.showMarkets && !s.showArena && !s.showTrading && !s.showVillaTV && !s.showResortBar && !s.showPhone && !s.showMap && !s.showHelp && !s.showCreator && !s.showGameMenu && !s.chatOpen && !s.moderation);
  const near = useRace((s) => s.near), race = useRace((s) => s.race), market = useRace((s) => s.market), offline = useRace((s) => s.offline);
  const [amount, setAmount] = useState<number>(5);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(raceClock());
  const [wallet, setWallet] = useState<MarketWallet | null>(null);
  const mode = useRaceMode((s) => s.mode), real = useRaceMode((s) => s.real);
  const canReal = !!real?.enabled && !!real.allowed, isReal = mode === 'real' && canReal;
  const [pending, setPending] = useState<{ quote: RealQuote; side: 'yes' | 'no'; name: string } | null>(null);
  const account = useUI((s) => s.showAccount);
  const id = race?.id, winner = race?.winner, paid = market?.phase === 'closed';
  useEffect(() => { setPending(null); }, [id, mode]);
  // The demo balance, re-read when a race starts, ends or pays out, and after every bet.
  useEffect(() => {
    if (!near || !id || busy || isReal) return;
    let alive = true;
    raceWalletApi<MarketWallet>('GET', 'wallet').then((w) => { if (alive) setWallet(w); }, () => {});
    return () => { alive = false; };
  }, [near, id, winner, paid, busy, isReal]);
  const showAccount = (on: boolean) => useUI.getState().set({ showAccount: on });
  const dialog = account && <SafeBoundary onError={() => showAccount(false)}><Suspense fallback={null}><PrivyAccountDialog onClose={() => showAccount(false)} /></Suspense></SafeBoundary>;
  useEffect(() => { const id = window.setInterval(() => setNow(raceClock()), 500); return () => clearInterval(id); }, []);
  if (!free || !near) return dialog || null;
  if (!race || !market) {
    return <><div className="race-panel" role="region" aria-label="Pool race"><p><b>Pool race.</b> {offline ? 'The race is not answering. Trying again…' : 'The swimmers are getting ready. A new race opens while someone is at the pool.'}</p></div>{dialog}</>;
  }
  const fund = () => {
    if (busy) return;
    setBusy(true);
    const ui = useUI.getState();
    ui.toast('Filling your demo wallet…');
    raceWalletApi<MarketWallet>('POST', 'faucet').then((w) => { setWallet(w); ui.toast(`✅ Your demo wallet has ${w.usdc.toFixed(0)} test USDC.`); }, (e: Error) => ui.toast(e.message, 'warn')).finally(() => setBusy(false));
  };
  const swimmers = [raceSwimmer(race.a), raceSwimmer(race.b)] as const;
  const staking = market.phase === 'betting' && market.commitEnd - now > 3000;
  const trading = market.tradable && now < market.marketEnd;
  const cancelled = market.phase === 'refunding' || market.outcome === 'void';
  const racing = !cancelled && now >= race.startAt && !race.over;
  const mine = market.my.side ?? market.my.bought;
  const status = cancelled ? 'This race could not open a market. Every bet is returned.'
    : race.winner ? `${swimmers[race.winner === 'yes' ? 0 : 1].name} wins!${mine ? (mine === race.winner ? ' You called it: winnings go to your devnet wallet.' : ' Your swimmer lost this one.') : ''}`
    : racing ? (trading ? `Racing! Live betting closes in ${timeLeft(market.marketEnd, now)}` : 'Racing! Betting is closed.')
    : staking ? `Bets open: ${timeLeft(market.commitEnd, now)} left`
    : market.phase === 'betting' ? 'Opening the live market…'
    : `Race starts in ${timeLeft(race.startAt, now)}. Odds are live on pm-AMM.`;

  // Real bets are capped, so only the amounts within the cap are offered.
  const amounts = isReal ? AMOUNTS.filter((a) => a <= real!.maxBetUsd) : AMOUNTS;
  const amt = amounts.includes(amount as never) ? amount : (amounts.at(-1) ?? 1);
  const bet = (side: 'yes' | 'no') => {
    if (busy) return;
    setBusy(true);
    const ui = useUI.getState(), name = swimmers[side === 'yes' ? 0 : 1].name;
    if (isReal) {
      // Step one only prices the bet and checks the limits. The player confirms before anything is spent.
      realRaceQuote(market.id, side, amt).then((quote) => setPending({ quote, side, name }), (e: Error) => ui.toast(e.message, 'warn')).finally(() => setBusy(false));
      return;
    }
    ui.toast(`Betting ${amt} on ${name}…`);
    const done = staking
      ? raceApi('POST', 'stake', { requestId: requestId(), id: market.id, side, usdc: amt }).then(() => `You bet ${amt} test USDC on ${name}.`)
      : raceApi<{ received: number }>('POST', 'trade', { requestId: requestId(), id: market.id, action: side === 'yes' ? 'buyYes' : 'buyNo', amount: amt }).then((r) => `You bought ${r.received.toFixed(2)} ${name} shares for ${amt}.`);
    done.then((text) => ui.toast('✅ ' + text), (e: Error) => ui.toast(e.message, 'warn'))
      .finally(() => { setBusy(false); void refreshRace().catch(() => {}); });
  };

  return (
    <>
    <div className="race-panel" role="region" aria-label="Pool race">
      {canReal && <div className="race-mode" role="group" aria-label="Which money">
        <button type="button" className="btn" aria-pressed={!isReal} onClick={() => setRaceMode('demo')}>Test money</button>
        <button type="button" className="btn" aria-pressed={isReal} onClick={() => setRaceMode('real')}>Real money</button>
      </div>}
      <p className="race-title">{isReal ? 'Real money · ' : ''}Pool race · {status}</p>
      {swimmers.map((s, i) => {
        const side = i === 0 ? 'yes' as const : 'no' as const;
        const form = i === 0 ? race.formA : 100 - race.formA;
        const live = Math.round(i === 0 ? market.chanceYes : 100 - market.chanceYes);
        const canBet = !busy && !pending && !cancelled && !race.winner && (staking ? !market.my.side : trading && !isReal);
        return (
          <div key={s.id} className="race-row">
            <span className="race-dot" style={{ background: s.colour }} aria-hidden="true" />
            <span className="race-name"><b>{s.name}</b><span className="small muted">speed {s.speed} · stamina {s.stamina} · kick {s.kick}</span></span>
            <span className="race-odds"><b>{live}%</b><span className="small muted">form {form}%</span></span>
            <button type="button" className="btn primary" disabled={!canBet} onClick={() => bet(side)}>
              {race.winner ? (race.winner === side ? 'Won' : 'Lost') : staking ? `Bet ${amt}` : isReal ? 'Closed' : `Buy ${amt}`}
            </button>
          </div>
        );
      })}
      <div className="race-amounts">
        {amounts.map((a) => <button key={a} type="button" className="btn" aria-pressed={amt === a} onClick={() => setAmount(a)}>{a}</button>)}
        <span className="small muted">pot {market.stakes.pot.toFixed(0)} {isReal ? 'USDC' : 'test USDC'}{mine ? ` · you backed ${swimmers[mine === 'yes' ? 0 : 1].name}` : ''}</span>
      </div>
      {pending && <div className="race-confirm" role="alertdialog" aria-label="Confirm real bet">
        <p><b>Real money.</b> {pending.quote.summary.title}: {pending.quote.summary.spendUsdc} USDC from your wallet on {pending.name}. You can lose it, and a bet cannot be undone.</p>
        <button type="button" className="btn primary" disabled={busy} onClick={() => {
          setBusy(true);
          const ui = useUI.getState();
          realRaceConfirm(pending.quote.quoteId).then(() => ui.toast(`✅ You bet ${pending.quote.summary.spendUsdc} USDC on ${pending.name}.`), (e: Error) => ui.toast(e.message, 'warn'))
            .finally(() => { setPending(null); setBusy(false); void refreshRace().catch(() => {}); });
        }}>Confirm bet</button>
        <button type="button" className="btn" disabled={busy} onClick={() => setPending(null)}>Cancel</button>
      </div>}
      <div className="race-account">
        {isReal
          ? <span className="small">Real USDC · up to {real!.maxBetUsd} a bet, {real!.maxDailyUsd} a day ({real!.spentToday.toFixed(0)} used today)</span>
          : <span className="small">Race wallet: <b>{wallet ? `$${wallet.usdc.toFixed(0)}` : 'setting up…'}</b>{wallet ? ' test USDC' : ''}</span>}
        {!isReal && wallet && wallet.usdc < 25 && <button type="button" className="btn" disabled={busy} onClick={fund}>Get free test money</button>}
        <button type="button" className="btn" onClick={() => showAccount(true)}>Real-money wallet</button>
      </div>
      <p className="small muted">
        {isReal ? 'Real USDC on Solana. If one side has no bets, everyone is refunded.' : 'Race bets are demo money only.'} Result sealed as #{race.commit} before betting{race.seed ? <> · seed <code className="race-seed">{race.seed}</code></> : ''}{race.seed && race.beacon ? <> · public random number (drand round {race.round}) <code className="race-seed">{race.beacon}</code></> : ''} ·{' '}
        <a href={market.links.market ?? market.links.vault} target="_blank" rel="noreferrer">see it on Solscan</a>{isReal ? '' : ' · Solana devnet.'}
      </p>
    </div>
    {dialog}
    </>
  );
}
