import { useEffect, useState } from 'react';
import { useUI } from '../game/store';
import { GameDialog } from './GameDialog';
import {
  marketsApi,
  nextDeadline,
  phaseLabel,
  refreshMarkets,
  refreshWallet,
  refreshArena,
  requestId,
  shareLink,
  timeLeft,
  useMarkets,
  winningNow,
  type Holding,
  type MarketView,
  type Outcome,
  type TradeAction,
} from '../net/arenaMarkets';

type Tab = 'live' | 'wallet' | 'leaders';
const short = (a: string) => a.slice(0, 4) + '…' + a.slice(-4);
const pct = (n: number) => `${Math.round(n * 10) / 10}%`;

function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}

/** Runs one action at a time, shows its error, and refreshes the odds afterwards. */
function useAction() {
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ text: string; link?: string; warn?: boolean } | null>(null);
  const run = async (label: string, fn: () => Promise<{ text: string; link?: string }>) => {
    if (busy) return;
    setBusy(label);
    setNote(null);
    try { setNote(await fn()); } catch (e) { setNote({ text: (e as Error).message, warn: true }); }
    setBusy('');
    void refreshMarkets();
    void refreshWallet();
  };
  return { busy, note, run };
}

export default function MarketsPanel() {
  const close = () => useUI.getState().set({ showArena: false, arenaFocus: null, arenaTab: null });
  const focus = useUI((s) => s.arenaFocus);
  const [tab, setTab] = useState<Tab>(() => useUI.getState().arenaTab ?? 'live');
  const { markets, error, wallet } = useMarkets();
  useEffect(() => { void refreshMarkets(); void refreshWallet(); void refreshArena(false); }, []);
  const live = markets.filter((m) => m.phase !== 'closed');
  const ended = markets.filter((m) => m.phase === 'closed').slice(0, 6);
  const ordered = focus ? [...live].sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0)) : live;

  return (
    <GameDialog title="Call It Arena" onClose={close} className="arenam-panel">
      <p className="small muted arenam-intro">A new round every 5 minutes: will SOL go up? Call YES or NO before it starts, trade it live on <b>pm-AMM</b> while it runs, and <b>Jupiter’s</b> prediction market decides the result. Test money on <b>Solana devnet</b> · nothing here is real money. The most you can lose on a round is what you put in.</p>
      <div className="row arenam-tabs" role="tablist">
        {(['live', 'leaders', 'wallet'] as Tab[]).map((t) => (
          <button key={t} type="button" role="tab" className="btn" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === 'live' ? `Rounds (${live.length})` : t === 'leaders' ? 'Leaderboard' : wallet ? `Wallet · ${wallet.usdc.toFixed(0)} USDC` : 'Wallet'}
          </button>
        ))}
      </div>
      {error && <p className="notice warn">{error}</p>}
      {tab === 'live' && (
        <>
          {!ordered.length && !error && <p className="notice">The next 5-minute SOL round opens in a moment.</p>}
          <ul className="arenam-list">{ordered.map((m) => <MarketCard key={m.id} m={m} open={m.id === focus || ordered.length <= 2} />)}</ul>
          {ended.length > 0 && (
            <details className="arenam-ended"><summary>Recently settled ({ended.length})</summary>
              <ul className="arenam-list">{ended.map((m) => <MarketCard key={m.id} m={m} open={false} />)}</ul>
            </details>
          )}
        </>
      )}
      {tab === 'wallet' && <WalletTab />}
      {tab === 'leaders' && <LeadersTab />}
    </GameDialog>
  );
}

function Odds({ m }: { m: MarketView }) {
  return (
    <div className="arenam-odds" aria-label={`Chance of YES ${pct(m.chanceYes)}`}>
      <span className="yes">YES {pct(m.chanceYes)}</span>
      <span className="bar"><span style={{ width: `${Math.max(2, Math.min(98, m.chanceYes))}%` }} /></span>
      <span className="no">NO {pct(100 - m.chanceYes)}</span>
    </div>
  );
}

function MarketCard({ m, open: startOpen }: { m: MarketView; open: boolean }) {
  const now = useNow();
  const [open, setOpen] = useState(startOpen);
  const [amount, setAmount] = useState(5);
  const [reason, setReason] = useState('');
  const [holding, setHolding] = useState<Holding | null>(null);
  const { busy, note, run } = useAction();
  const deadline = nextDeadline(m);
  useEffect(() => {
    if (!open || m.phase !== 'trading') return;
    marketsApi<Holding[]>('GET', 'positions').then((h) => setHolding(h.find((x) => x.id === m.id) ?? null)).catch(() => undefined);
  }, [open, m.phase, m.id, busy]);

  const stake = (side: 'yes' | 'no') => run('stake', async () => {
    const r = await marketsApi<{ link: string }>('POST', 'stake', { requestId: requestId(), id: m.id, side, usdc: amount });
    return { text: `Staked ${amount} test USDC on ${side.toUpperCase()}.`, link: r.link };
  });
  const trade = (action: TradeAction, size = amount) => run('trade', async () => {
    const r = await marketsApi<{ link: string; received: number; fee: number }>('POST', 'trade', { requestId: requestId(), id: m.id, action, amount: size });
    const got = action.startsWith('buy') ? `${r.received.toFixed(2)} ${action === 'buyYes' ? 'YES' : 'NO'} shares` : `${r.received.toFixed(2)} test USDC`;
    return { text: `Done: got ${got} (fee ${r.fee.toFixed(3)}).`, link: r.link };
  });
  const report = (outcome: Outcome) => run('report', async () => {
    await marketsApi('POST', 'report', { id: m.id, outcome });
    return { text: `You reported ${outcome.toUpperCase()}. Stakers can dispute it for a few minutes.` };
  });
  const dispute = () => run('dispute', async () => {
    await marketsApi('POST', 'dispute', { id: m.id, reason });
    return { text: 'Disputed. Everyone who staked now votes on the result.' };
  });
  const vote = (choice: Outcome) => run('vote', async () => {
    await marketsApi('POST', 'vote', { id: m.id, choice });
    return { text: `You voted ${choice.toUpperCase()}.` };
  });
  const share = async () => {
    const url = shareLink(m.id);
    try { await navigator.clipboard.writeText(url); useUI.getState().toast('Link copied. It shows the question and odds in chat apps, and opens it in the resort.'); }
    catch { useUI.getState().toast(url); }
  };
  const live = useMarkets((s) => s.price);
  const ahead = winningNow(m, live);

  return (
    <li className={'arenam-card phase-' + m.phase}>
      <button type="button" className="arenam-card-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="q">{m.kind === 'price' ? '📈 ' : ''}{m.question}</span>
        <span className="arenam-phase">{phaseLabel(m)}{deadline ? ` · ${timeLeft(deadline, now)}` : ''}</span>
      </button>
      <Odds m={m} />
      <div className="arenam-facts small muted">
        <span>Pot {m.stakes.pot.toFixed(2)} USDC</span><span>{m.stakes.people} staked</span><span>by {m.creator}</span>
        {m.my.side && <span className="mine">You: {m.my.staked} on {m.my.side.toUpperCase()}{m.phase !== 'closed' && ahead !== null ? (ahead ? ' · winning right now' : ' · losing right now') : ''}</span>}
        {m.jupiter && <span>YES = SOL goes up · result from Jupiter</span>}
      </div>
      {open && (
        <div className="arenam-actions">
          {m.phase === 'betting' && m.my.side && (
            <p className="notice">Your call is locked in: {m.my.staked} on {m.my.side.toUpperCase()}. Staking closes in {timeLeft(m.commitEnd, now)}.</p>
          )}
          {m.phase === 'betting' && !m.my.side && (
            <>
              <p className="small muted">Stake to set the starting odds. One call per question. Your stake becomes YES/NO shares when trading opens. Staking closes in {timeLeft(m.commitEnd, now)}. The most you can lose is your stake. If nobody takes the other side, it becomes a practice round and every stake comes back.</p>
              <div className="row">
                <Amount value={amount} onChange={setAmount} min={1} />
                <button type="button" className="btn yes" disabled={!!busy} onClick={() => stake('yes')}>Stake YES</button>
                <button type="button" className="btn no" disabled={!!busy} onClick={() => stake('no')}>Stake NO</button>
              </div>
            </>
          )}
          {m.phase === 'trading' && m.tradable && (
            <>
              <p className="small muted">Buy shares if you think the odds are wrong. A winning share pays 1 test USDC. Trading ends in {timeLeft(m.marketEnd, now)}.</p>
              <div className="row">
                <Amount value={amount} onChange={setAmount} min={0.5} />
                <button type="button" className="btn yes" disabled={!!busy} onClick={() => trade('buyYes')}>Buy YES</button>
                <button type="button" className="btn no" disabled={!!busy} onClick={() => trade('buyNo')}>Buy NO</button>
              </div>
              {holding && (holding.yes > 0 || holding.no > 0) && (
                <div className="row small">
                  <span>You hold {holding.yes.toFixed(2)} YES · {holding.no.toFixed(2)} NO</span>
                  {holding.yes >= 0.5 && <button type="button" className="btn" disabled={!!busy} onClick={() => trade('sellYes', Math.floor(holding.yes * 100) / 100)}>Sell all YES</button>}
                  {holding.no >= 0.5 && <button type="button" className="btn" disabled={!!busy} onClick={() => trade('sellNo', Math.floor(holding.no * 100) / 100)}>Sell all NO</button>}
                </div>
              )}
            </>
          )}
          {m.phase === 'awaiting' && m.kind === 'friends' && (m.my.canPropose ? (
            <>
              <p className="small muted">Trading is over. What happened? Stakers can dispute your answer, so be honest.</p>
              <div className="row">
                <button type="button" className="btn yes" disabled={!!busy} onClick={() => report('yes')}>It was YES</button>
                <button type="button" className="btn no" disabled={!!busy} onClick={() => report('no')}>It was NO</button>
                <button type="button" className="btn" disabled={!!busy} onClick={() => report('void')}>Cancel (VOID)</button>
              </div>
            </>
          ) : <p className="small muted">Waiting for {m.creator} to report the result. If they don't, the stakers vote.</p>)}
          {m.phase === 'awaiting' && m.kind === 'price' && <p className="small muted">Settling from the on-chain Pyth {m.price?.symbol}/USD price (target ${m.price?.threshold}).</p>}
          {m.phase === 'proposed' && (
            <>
              <p className="small muted">{m.creator} reported <b>{m.proposed?.toUpperCase()}</b>. It stands in {timeLeft(m.disputeUntil, now)} unless a staker disputes it.</p>
              {m.my.canDispute && (
                <div className="row">
                  <input value={reason} maxLength={140} placeholder="Why is it wrong?" aria-label="Why is the result wrong?" onChange={(e) => setReason(e.target.value)} />
                  <button type="button" className="btn" disabled={!!busy || reason.trim().length < 3} onClick={dispute}>Dispute</button>
                </div>
              )}
            </>
          )}
          {m.phase === 'voting' && (
            <>
              <p className="small muted">{m.disputedBy ? `${m.disputedBy} disputed: "${m.disputeReason}". ` : 'The creator did not report. '}Stakers vote for {timeLeft(m.voteUntil, now)}; a tie means VOID and everyone gets their stake back.</p>
              {m.my.canVote ? (
                <div className="row">
                  {(['yes', 'no', 'void'] as Outcome[]).map((c) => (
                    <button key={c} type="button" className={'btn ' + (c === 'void' ? '' : c)} aria-pressed={m.my.vote === c} disabled={!!busy} onClick={() => vote(c)}>{m.my.vote === c ? '✓ ' : ''}Vote {c.toUpperCase()}</button>
                  ))}
                </div>
              ) : <p className="small muted">{m.votes} vote{m.votes === 1 ? '' : 's'} so far. Only stakers vote.</p>}
            </>
          )}
          {m.phase === 'decided' && <p className="small">Result: <b>{m.outcome?.toUpperCase()}</b>. Winnings are being paid into everyone's wallets automatically.</p>}
          {m.phase === 'refunding' && <p className="small muted">Not enough was staked on both sides, so every stake is being returned.</p>}
          {m.phase === 'practice' && <p className="small muted">Only one side was called, so every stake was returned. The call is still scored from Pyth at the end, for points only.</p>}
          {m.phase === 'closed' && (m.launched || m.outcome === 'void'
            ? <p className="small">Settled <b>{m.outcome?.toUpperCase()}</b>. Payouts are done.</p>
            : <p className="small">Practice result: <b>{m.outcome?.toUpperCase()}</b>. Stakes were returned; right calls scored a point.</p>)}
          {busy && <p className="small muted" role="status">Sending to Solana devnet…</p>}
          {note && <p className={'notice' + (note.warn ? ' warn' : '')} role="status">{note.text} {note.link && <a href={note.link} target="_blank" rel="noreferrer">View transaction</a>}</p>}
          <div className="row small arenam-links">
            <a href={m.links.vault} target="_blank" rel="noreferrer">On-chain pot</a>
            {m.links.market && <a href={m.links.market} target="_blank" rel="noreferrer">pm-AMM market</a>}
            <button type="button" className="btn" onClick={share}>Copy invite link</button>
          </div>
        </div>
      )}
    </li>
  );
}

function Amount({ value, onChange, min }: { value: number; onChange: (n: number) => void; min: number }) {
  return (
    <label className="arenam-amount">
      <span className="small muted">USDC</span>
      <input type="number" inputMode="decimal" min={min} max={100} step={min < 1 ? 0.5 : 1} value={value}
        onChange={(e) => onChange(Math.max(min, Math.min(100, Number(e.target.value) || min)))} />
    </label>
  );
}

function WalletTab() {
  const wallet = useMarkets((s) => s.wallet);
  const { busy, note, run } = useAction();
  const faucet = () => run('faucet', async () => {
    const w = await marketsApi<{ usdc: number }>('POST', 'faucet', {});
    return { text: `Topped up. You have ${w.usdc.toFixed(2)} test USDC.` };
  });
  return (
    <div className="arenam-wallet">
      <p className="small muted">The resort made this devnet wallet for you. It is topped up with test USDC automatically when you stake, and winnings are paid straight into it.</p>
      {wallet ? (
        <dl>
          <dt>Address</dt><dd><a href={wallet.explorer} target="_blank" rel="noreferrer"><code>{short(wallet.address)}</code></a></dd>
          <dt>Test USDC</dt><dd>{wallet.usdc.toFixed(2)}</dd>
          <dt>Devnet SOL</dt><dd>{wallet.sol.toFixed(4)} (for fees)</dd>
          <dt>Network</dt><dd>{wallet.network}</dd>
        </dl>
      ) : <p className="small muted">Loading wallet…</p>}
      <div className="row">
        <button type="button" className="btn" disabled={!!busy} onClick={faucet}>{busy === 'faucet' ? 'Asking the faucet…' : 'Get 1,000 test USDC'}</button>
      </div>
      {note && <p className={'notice' + (note.warn ? ' warn' : '')} role="status">{note.text}</p>}
    </div>
  );
}

function LeadersTab() {
  const leaders = useMarkets((s) => s.leaders);
  useEffect(() => { void refreshArena(false); }, []);
  return (
    <div className="arenam-leaders">
      <p className="small muted">A right call scores 1 point. A right call against the crowd (your side had less staked) scores 2. Net is what came back minus what you put in.</p>
      {!leaders.length ? <p className="notice">Nobody on the board yet. Win one question to take the top spot.</p> : (
        <table>
          <thead><tr><th>#</th><th>Player</th><th>Points</th><th>Hit</th><th>Streak</th><th>Net</th></tr></thead>
          <tbody>{leaders.map((p, i) => (
            <tr key={p.name}><td>{i + 1}</td><td>{p.name}</td><td>{p.points}</td><td>{p.hitRate}%</td><td>{p.streak > 1 ? '🔥 ' + p.streak : p.streak}</td>
              <td className={p.net >= 0 ? 'up' : 'down'}>{p.net >= 0 ? '+' : ''}{p.net.toFixed(2)}</td></tr>
          ))}</tbody>
        </table>
      )}
      <p className="small"><a href="/numbers.html" target="_blank" rel="noreferrer">See the public numbers ↗</a></p>
    </div>
  );
}
