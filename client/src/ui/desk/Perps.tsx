import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { privyAccessToken, refreshPositions, refreshSoon, tradingApi, useDemo, usePositions, type PerpAsset, type PerpMarket, type PerpPosition, type RealTrendStatus, type TradingStatus, type TrendStatus } from '../../net/trading';
import { maxAmount, money, roughLiquidation, signed, signedPct, tone } from './format';
import { QuoteCard, TwoTap, useOrder } from './order';
import { AmountField } from './AmountField';
import { BotSignal, BotTotals, BotTrades, nextCheck } from './BotBoard';

const ASSETS: PerpAsset[] = ['SOL', 'ETH', 'BTC'];
const LEVERAGE_PICKS = [2, 3, 5, 10, 20];
/** The form is kept while a tab is changed or the desk is reopened. */
let draft = { asset: 'SOL' as PerpAsset, side: 'long' as 'long' | 'short', amount: '20', leverage: 3 };

export function PerpsTrade({ status, gate, real }: { status: TradingStatus | null; gate: (c: ReactNode) => ReactNode; real: boolean }) {
  const [markets, setMarkets] = useState<PerpMarket[] | null>(null), [error, setError] = useState('');
  const [form, setForm] = useState(draft);
  const set = (change: Partial<typeof draft>) => setForm((f) => (draft = { ...f, ...change }));
  const account = useDemo((s) => s.account);
  const order = useOrder();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    const load = () => { if (!document.hidden) tradingApi<PerpMarket[]>('GET', 'perps/markets').then((m) => { if (alive) { setMarkets(m); setError(''); } }, (e) => { if (alive) setError(e.message); }); };
    load();
    const t = window.setInterval(load, 4_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const m = markets?.find((x) => x.asset === form.asset);
  const maxLeverage = status?.limits.maxLeverage ?? 20;
  const leverage = Math.min(form.leverage, maxLeverage);
  const amount = Number(form.amount) || 0;
  const size = amount * leverage;
  const liq = m ? roughLiquidation(m.price, form.side, leverage) : 0;
  const free = !real && account ? Number(account.cashMicro) / 1e6 : null;
  const max = status && free !== null ? maxAmount(free, Number(status.fees.perpsPercent), leverage, status.limits.maxTradeUsd) : null;
  // Jupiter refuses real positions under 10 USDC of collateral; the demo account has no such limit.
  const minAmount = real ? 10 : 1;
  const problem = amount < minAmount ? `The smallest position is ${minAmount} USDC.`
    : status && amount > status.limits.maxTradeUsd ? `At most ${status.limits.maxTradeUsd} USDC for one trade.`
    : free !== null && amount > free ? 'That is more than your free balance.' : '';
  const open = () => order.place('open', { kind: 'perpsOpen', asset: form.asset, side: form.side, usdc: String(amount), leverage },
    () => window.setTimeout(() => list.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 400));

  return (
    <div className="desk-cols">
      <section aria-label="Open a position" className="desk-ticket">
        <div className="desk-assets" role="group" aria-label="Market">
          {ASSETS.map((a) => {
            const x = markets?.find((y) => y.asset === a);
            return (
              <button key={a} type="button" className="btn desk-asset" aria-pressed={form.asset === a} onClick={() => set({ asset: a })}>
                <b>{a}</b><span>{x ? money(x.price) : '…'}</span>{x && <small className={tone(x.change24hPct)}>{signedPct(x.change24hPct)}</small>}
              </button>
            );
          })}
        </div>
        {m && m.high24h > m.low24h && (
          <div className="desk-range" aria-label={`24 hour range ${money(m.low24h)} to ${money(m.high24h)}`}>
            <small>24h low {money(m.low24h)}</small>
            <span><i style={{ left: `${Math.max(0, Math.min(100, ((m.price - m.low24h) / (m.high24h - m.low24h)) * 100))}%` }} /></span>
            <small>high {money(m.high24h)}</small>
          </div>
        )}
        {error && <p className="notice warn" role="alert">{error}</p>}
        {order.review ? gate(<QuoteCard quote={order.review.quote} appId={status!.privyAppId!} onDone={() => { order.review?.after?.(); order.setReview(null); }} onCancel={() => order.setReview(null)} />) : gate(
          <form onSubmit={(e) => { e.preventDefault(); if (!problem) void open(); }}>
            <div className="desk-sides" role="group" aria-label="Direction">
              <button type="button" className="btn yes" aria-pressed={form.side === 'long'} onClick={() => set({ side: 'long' })}>Long ↑<small>price goes up</small></button>
              <button type="button" className="btn no" aria-pressed={form.side === 'short'} onClick={() => set({ side: 'short' })}>Short ↓<small>price goes down</small></button>
            </div>
            <AmountField label="You put in" value={form.amount} onChange={(v) => set({ amount: v })} picks={real ? [10, 25, 50, 100] : [1, 10, 25, 100]} free={free} max={max} />
            <div className="desk-leverage">
              <div className="desk-label"><span>Leverage</span><b>{leverage.toFixed(leverage % 1 ? 1 : 0)}×</b></div>
              <input type="range" aria-label="Leverage" min={1.1} max={maxLeverage} step={0.1} value={leverage} onChange={(e) => set({ leverage: Number(e.target.value) })} />
              <div className="desk-picks" role="group" aria-label="Quick leverage">
                {LEVERAGE_PICKS.filter((x) => x <= maxLeverage).map((x) => <button type="button" key={x} className="btn" aria-pressed={leverage === x} onClick={() => set({ leverage: x })}>{x}×</button>)}
              </div>
            </div>
            <dl className="desk-stats">
              <div><dt>Position</dt><dd>{size > 0 ? money(size) : '—'}</dd></div>
              <div><dt>Liquidation near</dt><dd className={leverage >= 10 ? 'down' : ''}>{m && size > 0 ? money(liq) : '—'}</dd></div>
              <div><dt>If {form.asset} moves 1%</dt><dd>{size > 0 ? '±' + money(size / 100) : '—'}</dd></div>
            </dl>
            {order.error && <p className="notice warn" role="alert">{order.error}</p>}
            <button className={'btn desk-go ' + (form.side === 'long' ? 'long' : 'short')} disabled={!!order.busy || !!problem || !status?.ready.trading}>
              {order.busy === 'open' ? 'Placing…' : problem || `${real ? 'Review ' : ''}${form.side === 'long' ? 'Long' : 'Short'} ${form.asset} · ${money(size)}`}
            </button>
          </form>,
        )}
      </section>
      <div ref={list}>{status && gate(<PerpList status={status} />)}</div>
    </div>
  );
}

/** The Trade bot tab: the trend bot, with demo money or the player's own wallet. */
export function PerpsBot({ status, gate, real }: { status: TradingStatus | null; gate: (c: ReactNode) => ReactNode; real: boolean }) {
  return real ? (status ? <>{gate(<RealTrendBot status={status} />)}</> : null) : <TrendBot />;
}

/**
 * The same bot for real money, with the player's own wallet. The server answers 404 until the owner switches it on,
 * and then this section is simply not drawn.
 */
function RealTrendBot({ status }: { status: TradingStatus }) {
  const [t, setT] = useState<RealTrendStatus | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false), [amount, setAmount] = useState('25');
  useEffect(() => {
    let alive = true;
    // A trade list Jupiter did not send this time keeps the one already shown; a missed refresh keeps the screen.
    const load = () => { if (!document.hidden) tradingApi<RealTrendStatus>('GET', 'trend').then((x) => { if (alive) setT((old) => ({ ...x, report: x.report ?? old?.report, market: x.market ?? old?.market })); }, () => {}); };
    load();
    const id = window.setInterval(load, 5_000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  if (!t) return null;
  const run = (go: () => Promise<RealTrendStatus>) => {
    setBusy(true); setError('');
    go().then((x) => { setT(x); void refreshPositions('perps'); refreshSoon('perps'); }, (e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const turnOn = () => run(async () => {
    const privyToken = await privyAccessToken(status.privyAppId!);
    if (!privyToken) throw new Error('Sign in with Privy again.');
    return tradingApi<RealTrendStatus>('POST', 'trend/enable', { consent: true, consentVersion: t.consentVersion, collateralUsd: Number(amount), privyToken });
  });
  const turnOff = () => run(() => tradingApi<RealTrendStatus>('POST', 'trend/disable', {}));
  const amountOk = Number(amount) >= t.minUsd && Number(amount) <= t.capUsd;
  const running = t.enabled || t.state !== 'idle';
  const p = t.live;
  return (
    <section aria-label="Trend bot with real money (experimental)" className="bot">
      <div className="desk-section-head">
        <h3>Trade bot · real money</h3>
        <span className={'bot-state' + (t.state === 'frozen' || t.paused ? ' warn' : running ? ' on' : '')}>{t.state === 'frozen' ? 'Stopped' : t.paused ? 'Paused' : running ? 'On' : 'Off'}</span>
      </div>
      {t.paused && <p className="notice warn small" role="status">The trend bot is paused by the resort. It will not open anything.</p>}
      {t.note && <p className="notice warn small" role="status">{t.note}</p>}
      {error && <p className="notice warn small" role="alert">{error}</p>}
      <BotTotals report={t.report ?? null} openUsd={p ? p.pnlUsd : null} />
      <div className="desk-cols">
        <div>
          {p ? (
            <div className={'desk-position ' + tone(p.pnlUsd)}>
              <div className="desk-position-head">
                <span><em className={p.side === 'long' ? 'up' : 'down'}>{p.side.toUpperCase()} {p.leverage.toFixed(1)}×</em> <strong>{t.asset}</strong><small>{t.state === 'closing' ? 'Closing…' : `${t.collateralUsd} USDC in`}</small></span>
                <span className={'desk-pnl ' + tone(p.pnlUsd)} data-testid="trend-real-pnl">{signed(p.pnlUsd)}<small>{signedPct(p.pnlPct)}</small></span>
              </div>
              <dl className="desk-stats">
                <div><dt>Size</dt><dd>{money(p.sizeUsd)}</dd></div>
                <div><dt>Entry</dt><dd>{money(p.entryPrice)}</dd></div>
                <div><dt>Now</dt><dd>{money(p.markPrice)}</dd></div>
                <div><dt>Stops itself at</dt><dd className="down">{signed(-p.collateralUsd * t.stopLossPercent / 100)}</dd></div>
              </dl>
            </div>
          ) : running && (
            <p className="desk-empty">
              {t.state === 'frozen' ? 'Stopped. Nothing more will be opened. Check your positions.'
                : t.state === 'opening' ? 'Opening a position…' : t.state === 'closing' ? 'Closing the position…'
                : t.state === 'open' ? 'Reading the open position…' : `On with ${t.collateralUsd} USDC. Nothing is open yet.`}
            </p>
          )}
          {!running && (
            <div className="bot-start">
              <p className="desk-fine">Each day it checks whether SOL’s last daily close is above its {t.smaLength}-day average: above, it goes long; below, short. Turn it off any time to close its position.</p>
              <label className="desk-field"><span>USDC to use ({t.minUsd}–{t.capUsd})</span>
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
              </label>
              <label className="desk-fine"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> I understand this uses real money.</label>
              <button type="button" className="btn desk-go long" disabled={busy || t.paused || !agree || !amountOk} onClick={turnOn}>{busy ? 'Working…' : 'Turn on the trend bot'}</button>
            </div>
          )}
          <BotSignal asset={t.asset} market={t.market ?? null} smaLength={t.smaLength} />
          {running && t.state !== 'frozen' && <p className="desk-fine">It reads the price once a day. Next check in {nextCheck(Date.now())}.</p>}
          {(t.enabled || t.state === 'open' || t.state === 'opening') && <button type="button" className="btn bot-off" disabled={busy} onClick={turnOff}>{busy ? 'Working…' : 'Turn off and close the position'}</button>}
        </div>
        <BotTrades report={t.report ?? null} />
      </div>
    </section>
  );
}

/** An experimental auto-trader for the demo account. */
function TrendBot() {
  const [trend, setTrend] = useState<TrendStatus | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<PerpAsset | null>(null);
  // A switch changed while a refresh is on its way must not be undone by that older answer.
  const changes = useRef(0);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      const seen = changes.current;
      tradingApi<TrendStatus>('GET', 'demo/trend').then((t) => { if (alive && seen === changes.current) setTrend(t); }, () => {});
    };
    load();
    const id = window.setInterval(load, 5_000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  const change = (asset: PerpAsset, enabled: boolean, leverage: number) => {
    setBusy(true); setError(''); changes.current++; setChosen(asset);
    tradingApi<TrendStatus>('POST', 'demo/trend', { asset, enabled, leverage })
      // The answer carries the settings only; the prices and trades already shown stay.
      .then((next) => setTrend((old) => old ? { ...old, ...next, assets: next.assets.map((a) => ({ ...old.assets.find((x) => x.asset === a.asset), ...a })) } : next),
        (e: Error) => setError(e.message))
      .finally(() => { changes.current++; setBusy(false); });
  };
  if (!trend) return null;
  const shown = trend.assets.find((a) => a.asset === chosen) ?? trend.assets.find((a) => a.enabled) ?? trend.assets[0];
  const openUsd = trend.open?.length ? trend.open.reduce((sum, p) => sum + p.pnlUsd, 0) : null;
  const on = trend.assets.some((a) => a.enabled);
  return (
    <section aria-label="Trend bot (experimental)" className="bot">
      <div className="desk-section-head"><h3>Trade bot · demo money</h3><span className={'bot-state' + (on ? ' on' : '')}>{on ? 'On' : 'Off'}</span></div>
      <p className="desk-fine">Each day it checks whether the last daily close is above its {trend.smaLength}-day average: above, it goes long; below, short. Pick a market and turn it on.</p>
      {error && <p className="notice warn small" role="alert">{error}</p>}
      <BotTotals report={trend.report ?? null} openUsd={openUsd} />
      <div className="desk-cols">
        <div>
          <ul className="desk-list">
            {trend.assets.map((a) => {
              const p = trend.open?.find((x) => x.asset === a.asset);
              return (
                <li key={a.asset} className={'desk-position ' + (p ? tone(p.pnlUsd) : '')}>
                  <div className="desk-position-head">
                    <span><strong>{a.asset}</strong><small>{p ? `${p.side} ${money(p.sizeUsd)} from ${money(p.entryPrice)}` : a.enabled ? 'On, nothing open yet' : 'Off'}</small></span>
                    {p && <span className={'desk-pnl ' + tone(p.pnlUsd)}>{signed(p.pnlUsd)}<small>{signedPct(p.pnlPct)}</small></span>}
                    <label><input type="checkbox" checked={a.enabled} disabled={busy} onChange={(e) => change(a.asset, e.target.checked, a.leverage)} /> {a.enabled ? 'On' : 'Off'}</label>
                  </div>
                  <div className="desk-picks" role="group" aria-label={`${a.asset} bot leverage`}>
                    {Array.from({ length: trend.maxLeverage }, (_, i) => i + 1).map((x) => <button type="button" key={x} className="btn" aria-pressed={a.leverage === x} disabled={busy} onClick={() => change(a.asset, a.enabled, x)}>{x}×</button>)}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="row trading-chips" role="group" aria-label="Chart market">
            {trend.assets.map((a) => <button key={a.asset} type="button" className="btn" aria-pressed={shown.asset === a.asset} onClick={() => setChosen(a.asset)}>{a.asset} chart</button>)}
          </div>
          <BotSignal asset={shown.asset} market={shown.market ?? null} smaLength={trend.smaLength} />
          {on && <p className="desk-fine">It reads the price once a day. Next check in {nextCheck(Date.now())}.</p>}
        </div>
        <BotTrades report={trend.report ?? null} />
      </div>
    </section>
  );
}

/** Open positions with their profit and loss, which moves while the desk is open. */
export function PerpList({ status }: { status: TradingStatus }) {
  const rows = usePositions((s) => s.perps), failed = usePositions((s) => s.error), fresh = usePositions((s) => s.fresh);
  const order = useOrder();
  if (order.review) return <QuoteCard quote={order.review.quote} appId={status.privyAppId!} onDone={() => order.setReview(null)} onCancel={() => order.setReview(null)} />;
  const total = rows?.reduce((sum, p) => sum + p.pnlUsd, 0) ?? 0;
  return (
    <section aria-label="Open positions" className="desk-positions">
      <div className="desk-section-head">
        <h3>Open positions{rows?.length ? ` · ${rows.length}` : ''}</h3>
        {!!rows?.length && <b className={tone(total)} data-testid="open-pnl">{signed(total)}</b>}
      </div>
      {failed && <p className="notice warn small" role="alert">{failed}</p>}
      {order.error && <p className="notice warn" role="alert">{order.error}</p>}
      {!rows && !failed && <p role="status" className="desk-empty">Loading your positions…</p>}
      {rows?.length === 0 && <p className="desk-empty">Nothing open. Your trades appear here with live profit and loss.</p>}
      <ul className="desk-list">
        {rows?.map((p) => <PerpRow key={p.positionPubkey} p={p} fresh={fresh.includes(p.positionPubkey)} busy={order.busy} disabled={!status.ready.trading}
          onClose={() => void order.place(p.positionPubkey, { kind: 'perpsClose', position: p.positionPubkey })} />)}
      </ul>
    </section>
  );
}

function PerpRow({ p, fresh, busy, disabled, onClose }: { p: PerpPosition; fresh: boolean; busy: string; disabled: boolean; onClose: () => void }) {
  // How much of the way from entry to liquidation the price still has to travel.
  const room = Math.max(0, Math.min(100, ((p.markPrice - p.liquidationPrice) / (p.entryPrice - p.liquidationPrice || 1)) * 100));
  return (
    <li className={'desk-position ' + tone(p.pnlUsd) + (fresh ? ' fresh' : '')}>
      <div className="desk-position-head">
        <span><em className={p.side === 'long' ? 'up' : 'down'}>{p.side.toUpperCase()} {p.leverage.toFixed(p.leverage % 1 ? 1 : 0)}×</em> <strong>{p.asset}</strong>{p.bot && <small> · bot</small>}</span>
        <span className={'desk-pnl ' + tone(p.pnlUsd)}>{signed(p.pnlUsd)}<small>{signedPct(p.pnlPct)}</small></span>
      </div>
      <dl className="desk-stats">
        <div><dt>Size</dt><dd>{money(p.sizeUsd)}</dd></div>
        <div><dt>Entry</dt><dd>{money(p.entryPrice)}</dd></div>
        <div><dt>Now</dt><dd>{money(p.markPrice)}</dd></div>
        <div><dt>Liquidation</dt><dd className="down">{money(p.liquidationPrice)}</dd></div>
      </dl>
      <div className="desk-room" title="Distance left before liquidation"><span className={room < 35 ? 'low' : ''} style={{ width: `${room}%` }} /></div>
      <TwoTap className="btn desk-close" label="Close position" confirm={`Tap again to close · ${signed(p.pnlUsd)}`} disabled={disabled || !!busy} onConfirm={onClose} />
      {busy === p.positionPubkey && <small role="status">Closing…</small>}
    </li>
  );
}
