import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useUI } from '../game/store';
import { TerminalFrame } from './TerminalFrame';
import {
  HALL_TABS,
  refreshDemo,
  refreshPositions,
  resetPositions,
  useDemo,
  usePositions,
  privyAccessToken,
  privyGoogle,
  privyLogin,
  privyLogout,
  privySendCode,
  setDeskPresence,
  sol,
  tokenAmount,
  tradingApi,
  type Hall,
  type TradingStatus,
  type TradingTab,
  type WalletView,
} from '../net/trading';
import { isGuest, useAccountMode, type AccountMode } from '../net/accountMode';
import { AccountChooser, AccountSwitch, SignInFirst } from './AccountChooser';
import './trading.css';
import { SafeBoundary } from './SafeBoundary';
import { money, short, signed, tone, usdc } from './desk/format';
import { QuoteCard, useQuote } from './desk/order';
import { PerpList, PerpsBot, PerpsTrade } from './desk/Perps';
import { BetList, Forecast, PredictMarkets } from './desk/Predict';
import { ClosedList } from './desk/Closed';

const WalletExport = lazy(() => import('./WalletExport'));

const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const TAB_LABEL: Record<TradingTab, string> = { markets: 'Markets', forecast: 'BTC 15 min', bets: 'My bets', trade: 'Trade', positions: 'Positions', closed: 'Closed', bot: 'Trade bot', wallet: 'Wallet', referral: 'Invite' };

/** The hall's trading desk: Jupiter prediction markets or perps, with demo money or a Privy wallet. */
export default function TradingDesk() {
  const mode = useAccountMode((s) => s.mode);
  const hall = useUI((s) => s.tradingHall);
  useEffect(() => () => setDeskPresence(null), []);
  // Switching accounts or halls starts the desk afresh, so no quote or list crosses from one to the other.
  return <Desk key={hall + (mode ?? 'unpicked')} mode={mode} />;
}

/** Keeps the open positions current while the desk is open and the page is in view. */
function useLivePositions(hall: Hall, on: boolean, everyMs: number) {
  useEffect(() => {
    resetPositions();
    if (!on) return;
    const load = () => { if (!document.hidden) void refreshPositions(hall); };
    load();
    const t = window.setInterval(load, everyMs);
    return () => clearInterval(t);
  }, [hall, on, everyMs]);
}

function Desk({ mode }: { mode: AccountMode | null }) {
  const close = () => useUI.getState().set({ showTrading: false });
  const hall = useUI((s) => s.tradingHall);
  const real = mode === 'real';
  const tabs = real ? HALL_TABS[hall] : HALL_TABS[hall].filter((t) => t !== 'referral');
  const [status, setStatus] = useState<TradingStatus | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<TradingTab>(() => {
    const t = useUI.getState().tradingTab;
    return tabs.includes(t) ? t : tabs[0];
  });
  const [privyReady, setPrivyReady] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const s = await tradingApi<TradingStatus>('GET', 'status');
      setStatus(s);
      setError('');
      if (s.privyAppId) setPrivyReady(!!(await privyAccessToken(s.privyAppId)));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (mode !== 'demo') return;
    const load = () => { if (!document.hidden) void refreshDemo(); };
    load();
    const t = window.setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [mode]);
  // Demo prices are cached by the service, so they can be asked often; a wallet's come from Jupiter each time.
  useLivePositions(hall, mode === 'demo' || (real && !!status?.account), real ? 4_000 : 3_000);

  // Tapping another screen in the hall while the desk is open jumps to what that screen shows.
  const station = useUI((s) => s.tradingScreen);
  useEffect(() => {
    const t = useUI.getState().tradingTab;
    if (tabs.includes(t)) setTab(t);
  }, [station]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setDeskPresence({ hall, view: tab }); }, [hall, tab]);
  const setTvShare = async (on: boolean) => {
    try {
      await tradingApi('POST', 'tv/share', { on });
      if (on) setDeskPresence({ hall, view: tab });
      void refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const pick = (next: AccountMode) => {
    // Picking real money lands on the Wallet tab, where the Privy account is made.
    useUI.getState().set({ tradingTab: next === 'real' ? 'wallet' : tabs[0] });
    useAccountMode.getState().choose(next);
  };
  // A demo account needs no wallet, and works whether or not real trading is set up.
  const shown: TradingStatus | null = status && !real ? { ...status, ready: { ...status.ready, trading: true }, account: null } : status;
  const gate = (children: ReactNode) => real
    ? <Gate status={status} privyReady={privyReady} onChange={refresh} onPrivy={setPrivyReady}>{children}</Gate>
    : status ? <>{children}</> : <p role="status">Loading…</p>;
  const open = usePositions((s) => (hall === 'perps' ? s.perps?.length : s.predict?.filter((p) => !p.claimed).length) ?? 0);
  const counted: TradingTab = hall === 'perps' ? 'positions' : 'bets';
  const title = hall === 'perps' ? 'Perps' : 'Predictions';

  return (
    <TerminalFrame title={title} badge={mode === 'demo' ? 'Demo' : mode === 'real' ? 'Real money' : undefined} onClose={close} views className={'trading-desk hall-' + hall}>
      {error && <p className="notice warn" role="alert">{error}</p>}
      {mode === null ? (
        <>
          <p className="desk-fine">{hall === 'perps' ? 'Long or short SOL, ETH and BTC with leverage.' : 'Bet on sports, politics, crypto and 15-minute Bitcoin rounds.'} Prices come live from Jupiter.</p>
          <AccountChooser demo="$1,000 of play money at Jupiter’s live prices, with the same limits as real trading. No sign-up." onPick={pick} />
        </>
      ) : (
        <>
          <AccountSwitch linked={!!status?.account} balance={null} onPick={pick} />
          <Balances hall={hall} real={real} />
          {real && status?.ready && !status.ready.trading && (
            <p className="notice" role="status">
              Real trading is switched off on this server. You can browse{status.ready.wallets ? ' and link a wallet' : ''}. Use the demo account to trade now.
            </p>
          )}
          <div className="trading-tabs" role="tablist" aria-label="Trading desk sections">
            {tabs.map((t) => (
              <button key={t} role="tab" className="btn" aria-selected={tab === t} onClick={() => setTab(t)}>
                {!real && t === 'wallet' ? 'Account' : TAB_LABEL[t]}{t === counted && open > 0 && <span className="desk-count">{open}</span>}
              </button>
            ))}
          </div>
          {tab === 'markets' && <PredictMarkets status={shown} gate={gate} real={real} />}
          {tab === 'forecast' && <Forecast status={shown} gate={gate} real={real} />}
          {tab === 'bets' && gate(<BetList status={shown!} />)}
          {tab === 'trade' && <PerpsTrade status={shown} gate={gate} real={real} />}
          {tab === 'positions' && gate(<PerpList status={shown!} />)}
          {tab === 'closed' && gate(<ClosedList hall={hall} />)}
          {tab === 'bot' && <PerpsBot status={shown} gate={gate} real={real} />}
          {tab === 'wallet' && (real
            ? <WalletTab status={status} privyReady={privyReady} onChange={refresh} onPrivy={setPrivyReady} hall={hall} />
            : <DemoAccountTab linked={!!status?.account} onReal={() => pick('real')} />)}
          {tab === 'referral' && <Referral account={status?.account} onChange={refresh} />}
          {status && (
            <label className="trading-check desk-share">
              <input type="checkbox" checked={status.tvShare !== false} onChange={(e) => void setTvShare(e.target.checked)} />
              Show my activity on the hall screens (game name only, never your wallet or balance)
            </label>
          )}
        </>
      )}
    </TerminalFrame>
  );
}

/** What the player has and how their trades are doing, always at the top of the desk. */
function Balances({ hall, real }: { hall: Hall; real: boolean }) {
  const account = useDemo((s) => s.account);
  const openPnl = usePositions((s) => (hall === 'perps'
    ? s.perps?.reduce((sum, p) => sum + p.pnlUsd, 0)
    : s.predict?.filter((p) => !p.claimed).reduce((sum, p) => sum + p.pnlUsd, 0)));
  const total = account ? (Number(account.equityMicro) - Number(account.startMicro)) / 1e6 : 0;
  return (
    <dl className="desk-balances">
      {!real && <div><dt>Balance</dt><dd>{account ? money(Number(account.equityMicro) / 1e6) : '…'}</dd></div>}
      {!real && <div><dt>Free to trade</dt><dd>{account ? money(Number(account.cashMicro) / 1e6) : '…'}</dd></div>}
      <div><dt>Open profit / loss</dt><dd className={tone(openPnl ?? 0)}>{openPnl === undefined ? '…' : signed(openPnl)}</dd></div>
      {!real && <div><dt>Since $1,000 start</dt><dd className={tone(total)}>{account ? signed(total) : '…'}</dd></div>}
    </dl>
  );
}

const OUTCOME: Record<string, string> = { won: 'Won', lost: 'Lost', sold: 'Sold', closed: 'Closed', liquidated: 'Liquidated', refunded: 'Refunded' };

function DemoAccountTab({ linked, onReal }: { linked: boolean; onReal: () => void }) {
  const account = useDemo((s) => s.account);
  const [sure, setSure] = useState(false), [error, setError] = useState('');
  const reset = async () => {
    if (!sure) { setSure(true); return; }
    setSure(false);
    try {
      await tradingApi('POST', 'demo/reset', {});
      setError('');
      await refreshDemo();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section aria-label="Demo account">
      <h3>History</h3>
      {!account && <p role="status">Loading your demo account…</p>}
      {account && !account.history.length && <p className="desk-empty">Finished trades are listed here.</p>}
      {account && account.history.length > 0 && (
        <ul className="desk-history">
          {account.history.map((h, i) => {
            const result = (Number(h.backMicro) - Number(h.costMicro)) / 1e6;
            return <li key={i}><span>{h.title}<small>{OUTCOME[h.outcome] ?? h.outcome} · put in ${usdc(h.costMicro)}, got back ${usdc(h.backMicro)}</small></span><b className={tone(result)}>{signed(result)}</b></li>;
          })}
        </ul>
      )}
      <p className="small muted">Demo money has no value and cannot be withdrawn. It pays for predictions and perps; the pm-AMM Hall and the pool have their own demo wallet in test USDC.</p>
      {error && <p className="notice warn" role="alert">{error}</p>}
      <div className="row desk-account-actions">
        <button type="button" className="btn" onClick={() => void reset()} onBlur={() => setSure(false)}>{sure ? 'Click again: this closes every demo position' : 'Start again with $1,000'}</button>
        <button type="button" className="btn primary" onClick={onReal}>{linked ? 'Use my wallet' : 'Set up my wallet'}</button>
      </div>
    </section>
  );
}

// ---------- shared ----------

/** Wallet link, Privy sign-in, then the 18+ and risk notice, before any real action. */
export function Gate({ status, privyReady, onChange, onPrivy, children }: { status: TradingStatus | null; privyReady: boolean; onChange: () => void; onPrivy: (v: boolean) => void; children: ReactNode }) {
  if (!status) return <p role="status">Loading…</p>;
  if (!status.account) return <><p>Link a Privy wallet first.</p><PrivyLink status={status} privyReady={privyReady} onChange={onChange} onPrivy={onPrivy} /></>;
  if (!status.account.adult || !status.account.riskAccepted) return <RiskNotice status={status} onChange={onChange} />;
  return <>{children}</>;
}

function RiskNotice({ status, onChange }: { status: TradingStatus; onChange: () => void }) {
  const [adult, setAdult] = useState(false), [risk, setRisk] = useState(false), [error, setError] = useState('');
  const accept = async () => {
    try {
      await tradingApi('POST', 'acknowledge', { adult, risk });
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section className="trading-risk" aria-labelledby="risk-title">
      <h3 id="risk-title">Before your first real trade</h3>
      <ul className="small">
        <li>This uses real USDC and SOL on Solana. You can lose some or all of it. Nothing here promises any return.</li>
        <li>Prediction markets: a losing contract is worth nothing. Prices are the market’s odds, not a forecast from this game.</li>
        <li>Perps: leverage multiplies losses as well as gains. If the price moves against you far enough, the position is liquidated and the collateral is lost.</li>
        <li>Transactions on Solana cannot be reversed. Check your withdrawal address carefully.</li>
        <li>Prediction markets, leveraged trading and crypto may be restricted where you live. You are responsible for following your local law and taxes.</li>
      </ul>
      <label className="trading-check"><input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} /> I am 18 or older.</label>
      <label className="trading-check"><input type="checkbox" checked={risk} onChange={(e) => setRisk(e.target.checked)} /> I understand the risks and that I could lose what I put in.</label>
      {error && <p className="notice warn" role="alert">{error}</p>}
      <button className="btn primary" disabled={!adult || !risk} onClick={accept}>Continue</button>
    </section>
  );
}

export function PrivyLink({ status, privyReady, onChange, onPrivy, linkLabel = 'Create my wallet' }: { status: TradingStatus; privyReady: boolean; onChange: () => void; onPrivy: (v: boolean) => void; linkLabel?: string }) {
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const appId = status.privyAppId;
  if (!status.ready.wallets || !appId) return <p className="notice">Wallets are not set up on this server yet.</p>;
  // A guest cannot link a wallet, so do not take them through a login that ends in a refusal.
  if (isGuest()) return <SignInFirst />;
  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message || 'Privy sign-in failed.');
    } finally {
      setBusy(false);
    }
  };
  if (!privyReady) {
    return (
      <form className="game-form" onSubmit={(e) => { e.preventDefault(); void run(async () => {
        if (!sent) { await privySendCode(appId, email.trim()); setSent(true); return; }
        await privyLogin(appId, email.trim(), code.trim());
        onPrivy(true);
      }); }}>
        <p className="small muted">Sign in to your wallet with Google or your email. Privy holds your wallet keys; this game never sees them.</p>
        {!sent && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => privyGoogle(appId))}>Continue with Google</button>}
        {!sent && <p className="small muted">Google reloads the game, then brings you back. Or use your email:</p>}
        <label>Email<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} disabled={sent} /></label>
        {sent && <label>Code from the email<input inputMode="numeric" autoComplete="one-time-code" required value={code} onChange={(e) => setCode(e.target.value)} /></label>}
        {error && <p className="notice warn" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>{sent ? 'Sign in with Privy' : 'Send code'}</button>
      </form>
    );
  }
  if (status.account) return null;
  return (
    <div>
      {error && <p className="notice warn" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy} onClick={() => run(async () => {
        const token = await privyAccessToken(appId);
        if (!token) { onPrivy(false); throw new Error('Sign in with Privy again.'); }
        await tradingApi('POST', 'link', { privyToken: token });
        onChange();
      })}>{linkLabel}</button>
    </div>
  );
}

export function WalletTab({ status, privyReady, onChange, onPrivy, hall }: { status: TradingStatus | null; privyReady: boolean; onChange: () => void; onPrivy: (v: boolean) => void; hall: Hall }) {
  const [wallet, setWallet] = useState<WalletView | null>(null), [error, setError] = useState('');
  const [showExport, setShowExport] = useState(false);
  const account = status?.account;
  const load = useCallback(() => tradingApi<WalletView>('GET', 'wallet').then(setWallet, (e) => setError(e.message)), []);
  useEffect(() => { if (account) void load(); }, [account, load]);
  if (!status) return <p role="status">Loading…</p>;
  return (
    <section aria-label="Wallet">
      {!privyReady && <PrivyLink status={status} privyReady={privyReady} onChange={onChange} onPrivy={onPrivy} />}
      {privyReady && !account && <PrivyLink status={status} privyReady onChange={onChange} onPrivy={onPrivy} />}
      {privyReady && status.privyAppId && <p className="small muted">Signed in with Privy. <button className="link" onClick={() => void privyLogout(status.privyAppId!).then(() => onPrivy(false))}>Sign out of Privy</button></p>}
      {account && (
        <>
          <h3>Your game wallet</h3>
          <p className="trading-address"><code>{account.address}</code> <button className="btn" onClick={() => void navigator.clipboard?.writeText(account.address)}>Copy</button></p>
          {status.privyAppId && (showExport
            ? <SafeBoundary fallback={<p className="notice warn" role="alert">The export dialog could not load. Reopen the Wallet tab to retry.</p>}>
              <Suspense fallback={<p role="status">Loading wallet export…</p>}>
                <WalletExport appId={status.privyAppId} address={account.address} onClose={() => setShowExport(false)} />
              </Suspense>
            </SafeBoundary>
            : <button type="button" className="btn" onClick={() => setShowExport(true)}>Export wallet</button>)}
          <p className="small muted">To deposit, send SOL (or USDC) on the Solana network to this address from your own wallet or exchange. Trades use USDC: swap SOL for it below.</p>
          {error && <p className="notice warn" role="alert">{error}</p>}
          {wallet ? (
            <>
              <p className="trading-balances"><strong>{usdc(wallet.usdcMicro)} USDC</strong> · <strong>{sol(wallet.solLamports, 4)} SOL</strong> <button className="link" onClick={() => void load()}>Refresh</button></p>
              {wallet.tokens.filter((t) => t.mint !== USDC_MINT).length > 0 && <ul className="small">{wallet.tokens.filter((t) => t.mint !== USDC_MINT).map((t) => <li key={t.mint}>{tokenAmount(t.amount, t.decimals)} of <code>{short(t.mint)}</code></li>)}</ul>}
            </>
          ) : <p role="status">Loading balance…</p>}
          {account.adult && account.riskAccepted && privyReady ? (
            <>
              <GetUsdc status={status} onDone={() => { onChange(); void load(); }} hall={hall} />
              <Withdraw status={status} wallet={wallet} onChange={() => { onChange(); void load(); }} />
            </>
          ) : <p className="small muted">Swaps and withdrawals open after you sign in with Privy and accept the risk notice.</p>}
          {!(account.adult && account.riskAccepted) && <RiskNotice status={status} onChange={onChange} />}
        </>
      )}
    </section>
  );
}

/** SOL → USDC through Jupiter, so a player who deposited SOL can trade in one more tap. */
function GetUsdc({ status, onDone, hall }: { status: TradingStatus; onDone: () => void; hall: Hall }) {
  const [amount, setAmount] = useState('0.2');
  const q = useQuote();
  if (q.quote) return <QuoteCard quote={q.quote} appId={status.privyAppId!} onDone={() => { q.setQuote(null); onDone(); }} onCancel={() => q.setQuote(null)} />;
  return (
    <form className="game-form trading-swap" onSubmit={(e) => { e.preventDefault(); void q.ask({ kind: 'getUsdc', sol: amount.trim() }); }}>
      <h3>Get USDC</h3>
      <label>SOL to swap<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
      {q.error && <p className="notice warn" role="alert">{q.error}</p>}
      <button className="btn primary" disabled={q.busy || !status.ready.trading}>{q.busy ? 'Asking Jupiter…' : 'Review swap'}</button>
    </form>
  );
}

function Withdraw({ status, wallet, onChange }: { status: TradingStatus; wallet: WalletView | null; onChange: () => void }) {
  const account = status.account!;
  const [address, setAddress] = useState(''), [again, setAgain] = useState(''), [asset, setAsset] = useState('SOL'), [amount, setAmount] = useState(''), [error, setError] = useState('');
  const q = useQuote();
  const saveAddress = async () => {
    setError('');
    try {
      const privyToken = await privyAccessToken(status.privyAppId!);
      await tradingApi('POST', 'withdraw-address', { address: address.trim(), confirmAddress: again.trim(), privyToken });
      setAddress('');
      setAgain('');
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  if (q.quote) return <QuoteCard quote={q.quote} appId={status.privyAppId!} onDone={onChange} onCancel={() => q.setQuote(null)} />;
  const token = wallet?.tokens.find((t) => t.mint === asset);
  return (
    <section className="trading-withdraw" aria-labelledby="withdraw-title">
      <h3 id="withdraw-title">Withdraw</h3>
      <p className="small">Withdrawals go only to your confirmed address{account.withdrawAddress ? <>: <code>{account.withdrawAddress}</code></> : '. Set it first.'}</p>
      <details open={!account.withdrawAddress}>
        <summary>{account.withdrawAddress ? 'Change withdrawal address' : 'Set withdrawal address'}</summary>
        <div className="game-form">
          <label>Solana address<input value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <label>Confirm address<input value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <button className="btn" disabled={!address || !again} onClick={saveAddress}>Save address</button>
        </div>
      </details>
      {account.withdrawAddress && (
        <form className="game-form" onSubmit={(e) => { e.preventDefault(); void q.ask({ kind: 'withdraw', asset, amount: asset === 'SOL' ? amount.trim() : toRaw(amount, token?.decimals ?? 0) }); }}>
          <label>Asset
            <select value={asset} onChange={(e) => setAsset(e.target.value)}>
              <option value="SOL">SOL</option>
              {wallet?.tokens.map((t) => <option key={t.mint} value={t.mint}>{t.mint === USDC_MINT ? 'USDC' : 'Token ' + short(t.mint)}</option>)}
            </select>
          </label>
          <label>Amount<input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></label>
          <button className="btn primary" disabled={q.busy || !status.ready.trading}>{q.busy ? 'Building…' : 'Review withdrawal'}</button>
        </form>
      )}
      {(error || q.error) && <p className="notice warn" role="alert">{error || q.error}</p>}
    </section>
  );
}

function toRaw(text: string, decimals: number): string {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return '0';
  const [w, f = ''] = t.split('.');
  return (BigInt(w) * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0')).toString();
}

function Referral({ account, onChange }: { account: TradingStatus['account'] | null | undefined; onChange: () => void }) {
  const [code, setCode] = useState(''), [error, setError] = useState('');
  if (!account) return <p>Link a wallet under Wallet to get your referral code.</p>;
  const save = async () => {
    setError('');
    try {
      await tradingApi('POST', 'referrer', { code });
      onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section aria-label="Referral">
      <h3>Your referral code</h3>
      <p className="trading-address"><code className="trading-code">{account.referralCode}</code> <button className="btn" onClick={() => void navigator.clipboard?.writeText(account.referralCode)}>Copy</button></p>
      <p className="small muted">You earn USDC, sent to your game wallet, when players who add your code trade.</p>
      <p>{account.referrals.players} player{account.referrals.players === 1 ? '' : 's'} referred · {usdc(account.referrals.lamports)} USDC earned</p>
      <h3>Who referred you</h3>
      {account.referredBy ? <p>Referral code <code>{account.referredBy}</code></p> : (
        <div className="game-form">
          <label>Referral code<input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} /></label>
          <button className="btn" disabled={code.length !== 8} onClick={save}>Add code</button>
          <p className="small muted">Only before your first trade.</p>
        </div>
      )}
      {error && <p className="notice warn" role="alert">{error}</p>}
    </section>
  );
}
