import { useEffect, useRef, useState } from 'react';
import { useUI } from '../game/store';
import {Gate,WalletTab as SharedWalletTab} from './TradingDesk';
import {privyAccessToken,tradingApi,type TradingStatus} from '../net/trading';
import { TerminalFrame } from './TerminalFrame';
import { BookieBooth } from './BookieBooth';
import { useAccountMode, type AccountMode } from '../net/accountMode';
import { AccountChooser, AccountSwitch } from './AccountChooser';
import {
  marketsApi,
  nextDeadline,
  phaseLabel,
  refreshMarkets,
  refreshWallet,
  requestId,
  timeLeft,
  useMarkets,
  type MarketQuote,
  type Holding,
  type MarketView,
  type Outcome,
  type TradeAction,
} from '../net/markets';

type Tab = 'live' | 'ask' | 'bookie' | 'wallet';
/** Set when real money has just been picked, so the fresh panel opens where the Privy account is made. */
let landOnWallet = false;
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
  const [pending,setPending]=useState<{quote:MarketQuote;done:(r:any)=>{text:string;link?:string}}|null>(null);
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
  const prepare=(label:string,action:string,input:unknown,done:(r:any)=>{text:string;link?:string})=>run(label,async()=>{
    const quote=await marketsApi<MarketQuote>('POST','quote',{action,input});setPending({quote,done});return {text:'Review the action before confirming.'};
  });
  const confirm=()=>{if(!pending)return;void run('confirm',async()=>{
    const r=await marketsApi<any>('POST','confirm',{quoteId:pending.quote.quoteId});
    const result=pending.done(r);setPending(null);return result;
  });};
  const confirmation=pending?<MarketConfirmation quote={pending.quote} busy={!!busy} onConfirm={confirm} onCancel={()=>setPending(null)}/>:null;
  return { busy, note, run, prepare, confirmation };
}

function MarketConfirmation({quote,busy,onConfirm,onCancel}:{quote:MarketQuote;busy:boolean;onConfirm:()=>void;onCancel:()=>void}){
 const now=useNow(),expired=now>=quote.expiresAt;
 return <section className="trading-quote" aria-label="Confirm pm-AMM action"><h3>{quote.summary.title}</h3><p>{quote.summary.description}</p>
 <dl><dt>From your shared wallet</dt><dd>{quote.summary.spendUsdc.toFixed(2)} USDC</dd>{quote.summary.expectedOut!==undefined&&<><dt>Estimated received</dt><dd>{quote.summary.expectedOut.toFixed(4)}</dd></>}</dl>
 <p className="small">{expired?'Quote expired. Cancel and get a new quote.':`Quote expires in ${Math.ceil((quote.expiresAt-now)/1000)}s.`}</p>
 <div className="row"><button className="btn primary" disabled={busy||expired} onClick={onConfirm}>{busy?'Confirming…':'Confirm with shared wallet'}</button><button className="btn" disabled={busy} onClick={onCancel}>Cancel</button></div></section>;
}

export default function MarketsPanel() {
  const mode = useAccountMode((s) => s.mode);
  // Switching accounts starts the panel afresh, so no quote or list crosses from one to the other.
  return <Panel key={mode ?? 'unpicked'} mode={mode} />;
}

function Panel({ mode }: { mode: AccountMode | null }) {
  const close = () => useUI.getState().set({ showMarkets: false, marketFocus: null });
  const focus = useUI((s) => s.marketFocus);
  const shared = mode === 'real';
  const [tab, setTab] = useState<Tab>(() => (landOnWallet && shared ? 'wallet' : 'live'));
  const { markets, error, wallet,marketStatus,updatedAt } = useMarkets();
  /** Real money works only through the service that signs with Privy wallets. */
  const available = !shared || !!marketStatus?.sharedWallet;
  const [status,setStatus]=useState<TradingStatus|null>(null),[privyReady,setPrivyReady]=useState(false);
  const refresh=async()=>{const s=await tradingApi<TradingStatus>('GET','status');setStatus(s);setPrivyReady(!!s.privyAppId&&!!await privyAccessToken(s.privyAppId));};
  useEffect(()=>{void refresh().catch(()=>undefined);},[]);
  const gate=(content:React.ReactNode)=><Gate status={status} privyReady={privyReady} onChange={()=>void refresh()} onPrivy={setPrivyReady}>{content}</Gate>;
  useEffect(() => { landOnWallet = false; void refreshMarkets(); void refreshWallet(); }, []);
  // A new demo wallet is empty: fill it once, so the account starts with $1,000.
  const filled = useRef(false);
  const [filling, setFilling] = useState('');
  useEffect(() => {
    if (mode !== 'demo' || filled.current || !wallet || wallet.usdc >= 1) return;
    filled.current = true;
    setFilling('Putting $1,000 of test USDC in your demo wallet…');
    marketsApi('POST', 'faucet', {}).then(() => { setFilling(''); void refreshWallet(); }, (e: Error) => setFilling(e.message));
  }, [mode, wallet]);
  const pick = (next: AccountMode) => { landOnWallet = next === 'real'; useAccountMode.getState().choose(next); };
  const live = markets.filter((m) => m.phase !== 'closed');
  const ended = markets.filter((m) => m.phase === 'closed').slice(0, 6);
  const ordered = focus ? [...live].sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0)) : live;

  const Frame=TerminalFrame;
  const badge = mode === null ? undefined : shared ? 'Real money' : 'Demo · devnet';
  return (
    <Frame title="pm-AMM markets" badge={badge} onClose={close} className="markets-panel">
      <p className="small muted markets-intro">Ask a YES/NO question, stake on it, then trade on <b>pm-AMM</b>. {mode===null?null:shared?<>Real USDC · the same Privy wallet you use for predictions and perps.</>:<>Demo money: test USDC on Solana devnet.</>}</p>
      {mode === null ? (
        <AccountChooser demo="$1,000 of test USDC on Solana devnet, in a wallet the resort makes for you. No sign-up." onPick={pick} />
      ) : (
        <>
          <AccountSwitch linked={!!status?.account} balance={!shared && wallet ? wallet.usdc : null} onPick={pick} />
          {filling && <p className="notice" role="status">{filling}</p>}
          {shared&&!marketStatus?.ready&&<p className="notice">{!marketStatus&&!error&&!updatedAt?'Connecting to real-money pm-AMM…':`Real-money pm-AMM trading is unavailable ${available?'while the mainnet connection is checked':'on this server right now'}.`}</p>}
          {shared&&status?.account&&<p className="small muted">Shared wallet {short(status.account.address)}{wallet&&available?` · ${wallet.usdc.toFixed(2)} USDC available`:""}</p>}
          {shared&&tab==='live'&&(!status?.account||!status.account.adult||!status.account.riskAccepted)&&gate(<p>Wallet ready.</p>)}
          <div className="row markets-tabs" role="tablist">
            {(['live', 'ask', 'bookie', 'wallet'] as Tab[]).map((t) => (
              <button key={t} type="button" role="tab" className="btn" aria-selected={tab === t} onClick={() => setTab(t)}>
                {t === 'live' ? `Live (${available ? live.length : 0})` : t === 'ask' ? 'Ask a question' : t === 'bookie' ? 'Bookie Booth' : wallet && available ? `Wallet · ${wallet.usdc.toFixed(0)} USDC` : 'Wallet'}
              </button>
            ))}
          </div>
          {error && <p className="notice warn">{error}</p>}
          {tab === 'live' && available && (
            <>
              {!ordered.length && !error && <p className="notice">No live questions yet. <button type="button" className="btn" onClick={() => setTab('ask')}>Ask the first one</button></p>}
              <ul className="markets-list">{ordered.map((m) => <MarketCard key={m.id} m={m} open={m.id === focus || ordered.length <= 2} />)}</ul>
              {ended.length > 0 && (
                <details className="markets-ended"><summary>Recently settled ({ended.length})</summary>
                  <ul className="markets-list">{ended.map((m) => <MarketCard key={m.id} m={m} open={false} />)}</ul>
                </details>
              )}
            </>
          )}
          {tab === 'ask' && available && (shared?gate(<AskForm onDone={(id) => { useUI.getState().set({ marketFocus: id }); setTab('live'); }}/> ):<AskForm onDone={(id) => { useUI.getState().set({ marketFocus: id }); setTab('live'); }}/>)}
          {tab === 'bookie' && available && <BookieBooth shared={shared} gate={gate} />}
          {tab === 'wallet' && (shared?<SharedWalletTab status={status} privyReady={privyReady} onChange={()=>void refresh()} onPrivy={setPrivyReady} hall="predict"/>:<WalletTab onReal={() => pick('real')} linked={!!status?.account}/>)}
        </>
      )}
    </Frame>
  );
}

function Odds({ m }: { m: MarketView }) {
  return (
    <div className="markets-odds" aria-label={`Chance of YES ${pct(m.chanceYes)}`}>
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
  const { busy, note, run,prepare,confirmation } = useAction();
  const shared=!!useMarkets(s=>s.marketStatus?.sharedWallet);
  const deadline = nextDeadline(m);
  useEffect(() => {
    if (!open || m.phase !== 'trading') return;
    marketsApi<Holding[]>('GET', 'positions').then((h) => setHolding(h.find((x) => x.id === m.id) ?? null)).catch(() => undefined);
  }, [open, m.phase, m.id, busy]);

  const stake = (side: 'yes' | 'no') => shared ? prepare('quote','stake',{id:m.id,side,usdc:amount},r=>({text:`Staked ${amount} USDC on ${side.toUpperCase()}.`,link:r.link})) : run('stake', async () => {
    const r = await marketsApi<{ link: string }>('POST', 'stake', { requestId: requestId(), id: m.id, side, usdc: amount });
    return { text: `Staked ${amount} test USDC on ${side.toUpperCase()}.`, link: r.link };
  });
  const trade = (action: TradeAction, size = amount) => shared ? prepare('quote','trade',{id:m.id,action,amount:size},r=>({text:'Trade confirmed. Wallet balances are updated.',link:r.link})) : run('trade', async () => {
    const r = await marketsApi<{ link: string; received: number }>('POST', 'trade', { requestId: requestId(), id: m.id, action, amount: size });
    const got = action.startsWith('buy') ? `${r.received.toFixed(2)} ${action === 'buyYes' ? 'YES' : 'NO'} shares` : `${r.received.toFixed(2)} test USDC`;
    return { text: `Done: got ${got}.`, link: r.link };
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
    const url = new URL(location.href);
    url.search = '';
    url.searchParams.set('market', m.id);
    try { await navigator.clipboard.writeText(url.toString()); useUI.getState().toast('Link copied. Friends who open it land on this question.'); }
    catch { useUI.getState().toast(url.toString()); }
  };

  return (
    <li className={'markets-card phase-' + m.phase}>
      <button type="button" className="markets-card-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="q">{m.kind === 'price' ? '📈 ' : ''}{m.question}</span>
        <span className="markets-phase">{phaseLabel(m)}{deadline ? ` · ${timeLeft(deadline, now)}` : ''}</span>
      </button>
      <Odds m={m} />
      <div className="markets-facts small muted">
        <span>Pot {m.stakes.pot.toFixed(2)} USDC</span><span>{m.stakes.people} staked</span><span>by {m.creator}</span>
        {m.my.side && <span className="mine">You: {m.my.staked} on {m.my.side.toUpperCase()}</span>}
      </div>
      {open && (
        <div className="markets-actions">
          {m.phase === 'betting' && (
            <>
              <p className="small muted">Stake to set the starting odds. Your stake becomes YES/NO shares when trading opens. Staking closes in {timeLeft(m.commitEnd, now)}.</p>
              <div className="row">
                <Amount value={amount} onChange={setAmount} min={1} />
                <button type="button" className="btn yes" disabled={!!busy || m.my.side === 'no'} onClick={() => stake('yes')}>Stake YES</button>
                <button type="button" className="btn no" disabled={!!busy || m.my.side === 'yes'} onClick={() => stake('no')}>Stake NO</button>
              </div>
            </>
          )}
          {m.phase === 'trading' && m.tradable && (
            <>
              <p className="small muted">Buy shares if you think the odds are wrong. A winning share pays 1 {shared?'USDC':'test USDC'}. Trading ends in {timeLeft(m.marketEnd, now)}.</p>
              <div className="row">
                <Amount value={amount} onChange={setAmount} min={0.5} />
                <button type="button" className="btn yes" disabled={!!busy} onClick={() => trade('buyYes')}>Buy YES</button>
                <button type="button" className="btn no" disabled={!!busy} onClick={() => trade('buyNo')}>Buy NO</button>
              </div>
              {holding && (holding.yes > 0 || holding.no > 0) && (
                <div className="row small">
                  <span className="markets-holding">You hold {holding.yes.toFixed(2)} YES · {holding.no.toFixed(2)} NO <b>worth about {((holding.yes * m.chanceYes + holding.no * (100 - m.chanceYes)) / 100).toFixed(2)} USDC</b></span>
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
          {m.phase === 'closed' && <p className="small">Settled <b>{m.outcome?.toUpperCase()}</b>. Payouts are done.</p>}
          {confirmation}
          {busy && <p className="small muted" role="status">Preparing transaction…</p>}
          {note && <p className={'notice' + (note.warn ? ' warn' : '')} role="status">{note.text} {note.link && <a href={note.link} target="_blank" rel="noreferrer">View transaction</a>}</p>}
          <div className="row small markets-links">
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
    <div className="markets-stake">
      <div className="desk-picks" role="group" aria-label="Quick amounts">
        {[1, 5, 10, 25].map((a) => <button type="button" key={a} className="btn" aria-pressed={value === a} onClick={() => onChange(a)}>${a}</button>)}
      </div>
      <label className="markets-amount">
        <span className="small muted">USDC</span>
        <input type="number" inputMode="decimal" min={min} max={100} step={min < 1 ? 0.5 : 1} value={value}
          onChange={(e) => onChange(Math.max(min, Math.min(100, Number(e.target.value) || min)))} />
      </label>
    </div>
  );
}

function AskForm({ onDone }: { onDone: (id: string) => void }) {
  const [kind, setKind] = useState<'friends' | 'price'>('friends');
  const [question, setQuestion] = useState('');
  const [betting, setBetting] = useState(10);
  const [trading, setTrading] = useState(60);
  const [symbol, setSymbol] = useState<'SOL' | 'BTC'>('SOL');
  const [threshold, setThreshold] = useState('');
  const { busy, note, run,prepare,confirmation } = useAction();
  const shared=!!useMarkets(s=>s.marketStatus?.sharedWallet);
  const bytes = new TextEncoder().encode(question.trim()).length;
  const submit = () => {
    const input=kind==='friends'?{kind,question,bettingMinutes:betting,tradingMinutes:trading}:{kind,symbol,threshold:Number(threshold),bettingMinutes:betting,tradingMinutes:trading};
    if(shared)return prepare('quote','create',input,r=>{onDone(r.id);return {text:'Your market is live.',link:r.link};});
    return run('create', async () => {
    const body = kind === 'friends'
      ? { requestId: requestId(), kind, question, bettingMinutes: betting, tradingMinutes: trading }
      : { requestId: requestId(), kind, symbol, threshold: Number(threshold), bettingMinutes: betting, tradingMinutes: trading };
    const r = await marketsApi<{ id: string; link: string }>('POST', 'create', body);
    onDone(r.id);
    return { text: 'Your question is live. Stake on it, then share the link.', link: r.link };
  });};
  return (
    <div className="markets-ask">
      <div className="row markets-tabs">
        <button type="button" className="btn" aria-pressed={kind === 'friends'} onClick={() => setKind('friends')}>Friends question</button>
        <button type="button" className="btn" aria-pressed={kind === 'price'} onClick={() => setKind('price')}>SOL / BTC price</button>
      </div>
      {kind === 'friends' ? (
        <label className="markets-field">
          <span>Your YES/NO question</span>
          <input value={question} maxLength={80} placeholder="Will Rahul reach the bar before 9pm?" onChange={(e) => setQuestion(e.target.value)} />
          <span className={'small ' + (bytes > 64 ? 'warn' : 'muted')}>{bytes}/64 · end it with a question mark. You report the answer; stakers can dispute it.</span>
        </label>
      ) : (
        <div className="row">
          <label className="markets-field"><span>Coin</span>
            <select value={symbol} onChange={(e) => setSymbol(e.target.value as 'SOL' | 'BTC')}><option>SOL</option><option>BTC</option></select>
          </label>
          <label className="markets-field"><span>Above $ when it ends?</span>
            <input type="number" inputMode="decimal" value={threshold} placeholder={symbol === 'SOL' ? '150' : '95000'} onChange={(e) => setThreshold(e.target.value)} />
          </label>
          <span className="small muted">Settled automatically from the Pyth price account on Solana. No one reports it.</span>
        </div>
      )}
      <div className="row">
        <label className="markets-field"><span>Staking (minutes)</span><input type="number" min={1} max={10080} value={betting} onChange={(e) => setBetting(Number(e.target.value) || 1)} /></label>
        <label className="markets-field"><span>Trading (minutes)</span><input type="number" min={6} max={43200} value={trading} onChange={(e) => setTrading(Number(e.target.value) || 6)} /></label>
      </div>
      <p className="small muted">Staking needs at least 2 {shared?'USDC':'test USDC'} across both sides, or stakes are refunded.</p>
      <button type="button" className="btn primary" disabled={!!busy || (kind === 'friends' ? bytes < 8 || bytes > 64 : !(Number(threshold) > 0))} onClick={submit}>{busy ? 'Creating on Solana…' : 'Open the market'}</button>
      {confirmation}
      {note && <p className={'notice' + (note.warn ? ' warn' : '')} role="status">{note.text} {note.link && <a href={note.link} target="_blank" rel="noreferrer">See it on chain</a>}</p>}
    </div>
  );
}

function WalletTab({ onReal, linked }: { onReal: () => void; linked: boolean }) {
  const wallet = useMarkets((s) => s.wallet);
  const { busy, note, run } = useAction();
  const faucet = () => run('faucet', async () => {
    const w = await marketsApi<{ usdc: number }>('POST', 'faucet', {});
    return { text: `Topped up. You have ${w.usdc.toFixed(2)} demo USDC.` };
  });
  return (
    <div className="markets-wallet">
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
        <button type="button" className="btn" disabled={!!busy} onClick={faucet}>{busy === 'faucet' ? 'Asking the faucet…' : 'Get $1,000 demo money'}</button>
        <button type="button" className="btn primary" onClick={onReal}>{linked ? 'Use my wallet' : 'Set up my wallet'}</button>
      </div>
      {note && <p className={'notice' + (note.warn ? ' warn' : '')} role="status">{note.text}</p>}
    </div>
  );
}
