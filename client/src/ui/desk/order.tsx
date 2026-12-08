import { useEffect, useRef, useState } from 'react';
import { useUI } from '../../game/store';
import { deskApi, newRequestId, privyAccessToken, refreshDemo, refreshPositions, refreshSoon, setQuotePresence, sol, tradingApi, type QuoteResult } from '../../net/trading';
import { short, usdc } from './format';

export function useQuote() {
  const [quote, setQuote] = useState<QuoteResult | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ask = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try {
      setQuote(await deskApi<QuoteResult>('POST', 'quote', { requestId: newRequestId(), ...body }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { quote, setQuote, busy, error, ask };
}

/**
 * One tap to trade. Demo money fills straight away at the live price; real money stops at a review
 * the player has to confirm and sign.
 */
export function useOrder() {
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [review, setReview] = useState<{ quote: QuoteResult; after?: () => void } | null>(null);
  // State updates too late to stop a double click; this does not.
  const running = useRef(false);
  const place = async (key: string, body: Record<string, unknown>, after?: () => void) => {
    if (running.current) return;
    running.current = true;
    setBusy(key);
    setError('');
    try {
      const quote = await deskApi<QuoteResult>('POST', 'quote', { requestId: newRequestId(), ...body });
      if (!quote.summary.demo) { setReview({ quote, after }); return; }
      const filled = await tradingApi<QuoteResult>('POST', 'demo/confirm', { quoteId: quote.quoteId });
      if (filled.status !== 'confirmed') throw new Error(filled.error ?? 'That did not fill. Try again.');
      useUI.getState().toast(filled.error ?? 'Demo trade done: ' + quote.summary.title);
      // The button stays busy until the new position and balance are on screen.
      await Promise.all([quote.summary.hall !== 'wallet' ? refreshPositions(quote.summary.hall) : undefined, refreshDemo()]);
      after?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      running.current = false;
      setBusy('');
    }
  };
  return { busy, error, setError, review, setReview, place };
}

/** A button that acts on the second tap, for the things that cannot be taken back. */
export function TwoTap({ label, confirm, onConfirm, disabled, className = 'btn' }: { label: string; confirm: string; onConfirm: () => void; disabled?: boolean; className?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button type="button" className={className + (armed ? ' armed' : '')} disabled={disabled} onClick={() => { if (!armed) { setArmed(true); return; } setArmed(false); onConfirm(); }}>
      {armed ? confirm : label}
    </button>
  );
}

/** The review before real money moves: what leaves the wallet and what Jupiter expects to fill. */
export function QuoteCard({ quote, appId, onDone, onCancel }: { quote: QuoteResult; appId: string; onDone: (r: QuoteResult) => void; onCancel: () => void }) {
  const [left, setLeft] = useState(Math.max(0, Math.round((quote.summary.expiresAt - Date.now()) / 1000)));
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState<QuoteResult | null>(null);
  const hall = useUI((st) => st.tradingHall);
  useEffect(() => {
    const t = window.setInterval(() => setLeft(Math.max(0, Math.round((quote.summary.expiresAt - Date.now()) / 1000))), 500);
    return () => clearInterval(t);
  }, [quote]);
  useEffect(() => {
    setQuotePresence({ hall, view: 'quote', quoteId: quote.quoteId });
    return () => setQuotePresence(null);
  }, [quote.quoteId, hall]);
  const s = quote.summary, d = s.details;
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      let r: QuoteResult;
      if (s.demo) r = await tradingApi<QuoteResult>('POST', 'demo/confirm', { quoteId: quote.quoteId });
      else {
        const privyToken = await privyAccessToken(appId);
        if (!privyToken) throw new Error('Your Privy sign-in has expired. Sign in again under Wallet.');
        r = await tradingApi<QuoteResult>('POST', 'confirm', { quoteId: quote.quoteId, privyToken });
      }
      setResult(r);
      if (r.status === 'confirmed') {
        useUI.getState().toast(r.error ? r.error : (s.demo ? 'Demo trade done: ' : 'Done: ') + s.title + '.');
        if (s.demo) void refreshDemo();
        if (s.hall !== 'wallet') { void refreshPositions(s.hall); refreshSoon(s.hall); }
        onDone(r);
      } else if (r.error) setError(r.error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (result?.status === 'confirmed') {
    return (
      <div className="trading-quote" role="status">
        <h3>Done</h3>
        {s.demo && <p className="small">Filled in your demo account. Nothing real moved.</p>}
        {result.error && <p className="notice small">{result.error}</p>}
        {result.signatures?.map((sig) => <p key={sig} className="small">{/^[1-9A-HJ-NP-Za-km-z]{60,}$/.test(sig) ? <a href={`https://solscan.io/tx/${sig}`} target="_blank" rel="noreferrer">View transaction {short(sig)}</a> : `Transaction ${short(sig)}`}</p>)}
        <button className="btn" onClick={onCancel}>Close</button>
      </div>
    );
  }
  // Fees are part of the one total, so the amount signed for is never more than the amount shown.
  const pay = BigInt(s.spendMicro) > 0n ? BigInt(s.spendMicro) + BigInt(s.fee.totalMicro) : 0n;
  return (
    <div className="trading-quote" aria-live="polite">
      <h3>{s.title}</h3>
      <p>{s.description}</p>
      <dl>
        {pay > 0n && <><dt>You pay</dt><dd><strong>{usdc(pay)} {s.demo ? 'demo ' : ''}USDC</strong></dd></>}
        {BigInt(s.spendLamports) > 0n && <><dt>You swap</dt><dd><strong>{sol(s.spendLamports)} SOL</strong></dd></>}
        {d.contracts && <><dt>Contracts</dt><dd>about {d.contracts} at ${d.price}</dd></>}
        {d.size && <><dt>Position size</dt><dd>${d.size}</dd></>}
        {d.entry && <><dt>Entry price</dt><dd>${d.entry}</dd></>}
        {d.liquidation && <><dt>Liquidation price</dt><dd className="down"><strong>${d.liquidation}</strong></dd></>}
        {d.minUsdc && <><dt>You receive at least</dt><dd>{d.minUsdc} USDC</dd></>}
      </dl>
      {s.warnings.map((w) => <p key={w} className="notice warn small">{w}</p>)}
      {error && <p className="notice warn" role="alert">{error}</p>}
      {busy && !s.demo && <p className="small" role="status">This can take up to a minute. Keep this screen open.</p>}
      <div className="row">
        {/* A quote that failed is used up, so there is nothing left to confirm: going back starts a new one. */}
        {(busy || !error) && <button className="btn primary" disabled={busy || left <= 0} onClick={confirm}>{busy ? (s.demo ? 'Filling…' : 'Sending to Solana…') : left > 0 ? (s.demo ? `Confirm demo trade (${left}s)` : `Confirm and sign (${left}s)`) : 'Quote expired'}</button>}
        <button className="btn" onClick={onCancel} disabled={busy}>{left > 0 && !error ? 'Cancel' : 'Back'}</button>
      </div>
    </div>
  );
}
