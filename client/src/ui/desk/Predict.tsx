import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { PREDICT_CATEGORIES, tradingApi, useDemo, usePositions, type ForecastRound, type PredictionEvent, type PredictionMarket, type PredictionPosition, type TradingStatus } from '../../net/trading';
import { cents, maxAmount, money, signed, timeLeft, tone } from './format';
import { QuoteCard, TwoTap, useOrder } from './order';
import { AmountField } from './AmountField';
import { buyable, isUpDown, MarketDetail } from './MarketDetail';

type GateFn = (children: ReactNode) => ReactNode;
interface Pick { marketId: string; side: 'yes' | 'no'; event: string; label?: string; market: PredictionMarket }
const CATEGORY: Record<(typeof PREDICT_CATEGORIES)[number], string> = { 'crypto-live': 'Crypto live', '5m': '5 min', '15m': '15 min', trending: 'Trending', sports: 'Sports', politics: 'Politics', crypto: 'Crypto', economics: 'Economics', culture: 'Culture' };
const OUTCOME: Record<string, string> = { won: 'Won', lost: 'Lost', sold: 'Sold', closed: 'Closed', liquidated: 'Liquidated', refunded: 'Refunded' };
let lastCategory: (typeof PREDICT_CATEGORIES)[number] = 'crypto-live';
let lastAmount = '10';

function useNow() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}
/** Its own clock, so a ticking second redraws a few words and not every market on the desk. */
function Closing({ at }: { at: number }) {
  const now = useNow();
  return <>{at > now ? timeLeft(at - now) : 'Round ended'}</>;
}

export function PredictMarkets({ status, gate, real }: { status: TradingStatus | null; gate: GateFn; real: boolean }) {
  const [category, setCategory] = useState(lastCategory);
  const [query, setQuery] = useState('');
  const [events, setEvents] = useState<PredictionEvent[] | null>(null), [error, setError] = useState('');
  const [pick, setPick] = useState<Pick | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setEvents(null);
    setError('');
    const load = () => { if (!document.hidden) tradingApi<PredictionEvent[]>('POST', 'predict/markets', { category }).then((e) => { if (alive) { setEvents(e); setError(''); } }, (e) => { if (alive) setError(e.message); }); };
    load();
    const timer = window.setInterval(load, 8_000);
    return () => { alive = false; clearInterval(timer); };
  }, [category]);
  // The sheet shows the newest price the list has for what was picked.
  const live = pick && (events?.flatMap((e) => e.markets).find((m) => m.marketId === pick.marketId) ?? pick.market);
  const choose = (market: PredictionMarket, event: string, side: 'yes' | 'no', label?: string) => setPick({ market, marketId: market.marketId, event, side, label });
  const detail = open ? events?.find((e) => e.eventId === open) : null;
  const shown = events?.filter((e) => e.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="desk-cols">
      {detail ? <MarketDetail e={detail} selected={pick && { marketId: pick.marketId, side: pick.side }} onPick={choose} onBack={() => setOpen(null)} /> : <section aria-label="Prediction markets">
        <div className="desk-scroller" role="group" aria-label="Category">
          {PREDICT_CATEGORIES.map((c) => <button key={c} type="button" className="btn" aria-pressed={category === c} onClick={() => { setOpen(null); setCategory(lastCategory = c); }}>{CATEGORY[c]}</button>)}
        </div>
        <input className="desk-search" type="search" aria-label="Search markets" placeholder="Search: Bitcoin, sports, elections…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {error && <p className="notice warn" role="alert">{error}</p>}
        {!events && !error && <p role="status" className="desk-empty">Loading markets from Jupiter…</p>}
        {shown?.length === 0 && <p className="desk-empty">{query ? 'Nothing matches that search.' : 'No open markets in this category right now.'}</p>}
        <ol className="desk-events">
          {shown?.map((e) => <EventCard key={e.eventId} e={e} pick={pick} onPick={choose} onOpen={() => setOpen(e.eventId)} />)}
        </ol>
        <p className="desk-fine">Live prices from Jupiter. A price of 62¢ means the market sees about a 62% chance; a winning contract pays $1.</p>
      </section>}
      <div>{status && gate(<BetList status={status} openOnly />)}</div>
      {pick && live && <BetSheet status={status} gate={gate} real={real} market={live} event={pick.event} label={pick.label} side={pick.side} onSide={(side) => setPick({ ...pick, side })} onClose={() => setPick(null)} />}
    </div>
  );
}

function EventCard({ e, pick, onPick, onOpen }: { e: PredictionEvent; pick: Pick | null; onOpen: () => void; onPick: (m: PredictionMarket, event: string, side: 'yes' | 'no', label?: string) => void }) {
  const [all, setAll] = useState(false);
  const now = Date.now();
  const open = e.markets.filter((m) => m.tradable && (!m.closeTime || m.closeTime > now));
  const shown = all ? open : open.slice(0, 3);
  const ended = !!(e.closeTime && e.closeTime <= now);
  return (
    <li className="desk-event">
      <button type="button" className="desk-event-head" onClick={onOpen} aria-label={`Open ${e.title}: chart and details`}>
        {e.imageUrl && <img src={e.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
        <span className="desk-event-title">
        <strong>{e.interval ? e.title.split(' - ')[0] : e.title}</strong>
        <small>
          {e.isLive && <span className="desk-live">● Live</span>}{e.interval && <span>{e.interval} round</span>}
          {e.volume24hUsd > 0 && <span>${Math.round(e.volume24hUsd).toLocaleString('en-US')} today</span>}
          {e.closeTime && <span><Closing at={e.closeTime} /></span>}
        </small>
        </span>
        <span className="desk-event-chart" aria-hidden="true">Chart ›</span>
      </button>
      {isUpDown(e) ? (
        <div className="desk-updown">
          {e.markets.map((m) => {
            const up = m.title.toLowerCase() === 'up', p = m.buyYesUsd;
            return (
              <button key={m.marketId} type="button" className={'btn ' + (up ? 'yes' : 'no')} aria-pressed={pick?.marketId === m.marketId} disabled={!m.tradable || !buyable(p) || ended} onClick={() => onPick(m, e.title, 'yes', m.title.toUpperCase())}>
                {up ? '↑' : '↓'} {m.title} {p > 0 ? cents(p) : '—'}<small>{buyable(p) ? `pays ${(1 / p).toFixed(2)}×` : p > 0 ? 'nothing to win' : 'no price'}</small>
              </button>
            );
          })}
        </div>
      ) : (
        <ul className="desk-outcomes">
          {shown.map((m) => (
            <li key={m.marketId}>
              <span className="desk-outcome-name" style={{ ['--chance' as string]: `${Math.round(m.yes * 100)}%` }}><span>{m.title}</span><b>{Math.round(m.yes * 100)}%</b></span>
              <button type="button" className="btn yes" aria-pressed={pick?.marketId === m.marketId && pick.side === 'yes'} disabled={!buyable(m.buyYesUsd)} onClick={() => onPick(m, e.title, 'yes')}>Yes {m.buyYesUsd > 0 ? cents(m.buyYesUsd) : '—'}</button>
              <button type="button" className="btn no" aria-pressed={pick?.marketId === m.marketId && pick.side === 'no'} disabled={!buyable(m.buyNoUsd)} onClick={() => onPick(m, e.title, 'no')}>No {m.buyNoUsd > 0 ? cents(m.buyNoUsd) : '—'}</button>
            </li>
          ))}
          {!open.length && <li className="desk-empty">Not taking bets right now.</li>}
          {open.length > 3 && <li><button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${open.length} choices`}</button></li>}
        </ul>
      )}
    </li>
  );
}

/** The bet ticket: slides up over the list, so the market stays where it was. */
function BetSheet({ status, gate, real, market, event, side, label, onSide, onClose }: { status: TradingStatus | null; gate: GateFn; real: boolean; market: PredictionMarket; event: string; side: 'yes' | 'no'; label?: string; onSide: (s: 'yes' | 'no') => void; onClose: () => void }) {
  const [amount, setAmount] = useState(lastAmount);
  const account = useDemo((s) => s.account);
  const order = useOrder();
  const change = (v: string) => setAmount(lastAmount = v);
  const price = side === 'yes' ? market.buyYesUsd : market.buyNoUsd;
  const stake = Number(amount) || 0;
  // Jupiter refuses real bets under 5 USDC; the demo account has no such limit.
  const minBet = real ? 5 : 1;
  const win = price > 0 ? stake / price : 0;
  const free = !real && account ? Number(account.cashMicro) / 1e6 : null;
  const max = status && free !== null ? maxAmount(free, Number(status.fees.predictPercent), 1, status.limits.maxTradeUsd) : null;
  const problem = !(price > 0) ? 'No price right now' : !buyable(price) ? 'This side already costs $1, so it cannot win anything.' : stake < minBet ? `The smallest bet is ${minBet} USDC.`
    : status && stake > status.limits.maxTradeUsd ? `At most ${status.limits.maxTradeUsd} USDC for one bet.`
    : free !== null && stake > free ? 'That is more than your free balance.' : '';
  const name = label ?? side.toUpperCase();
  const now = useNow();
  const ended = !!market.closeTime && market.closeTime <= now;
  // Real bets only: ask whether the shares are there as the ticket opens and as the amount changes, and again every 15 s.
  const asking = real && !ended && !problem && !!status?.ready.trading;
  const wanted = `${market.marketId}:${side}:${stake}`;
  const [shares, setShares] = useState<{ for: string; ok: boolean; reason?: string } | null>(null);
  useEffect(() => {
    if (!asking) return;
    let alive = true;
    const ask = () => tradingApi<{ ok: boolean; reason?: string }>('POST', 'predict/check', { marketId: market.marketId, side, usdc: String(stake) })
      .then((r) => { if (alive) setShares({ for: wanted, ...r }); }, () => { if (alive) setShares({ for: wanted, ok: true }); });
    const first = window.setTimeout(ask, 400), again = window.setInterval(() => { if (!document.hidden) void ask(); }, 15_000);
    return () => { alive = false; clearTimeout(first); clearInterval(again); };
  }, [asking, wanted]);
  const checking = asking && shares?.for !== wanted;
  const short = asking && !checking && shares && !shares.ok ? shares.reason || 'Not enough shares available right now.' : '';
  const blocked = ended ? 'This round has ended. Pick the next one.' : problem || short;
  const buy = () => order.place('buy', { kind: 'predictBuy', marketId: market.marketId, side, usdc: String(stake) }, onClose);
  return (
    <div className="desk-sheet" role="group" aria-label="Place a bet">
      <div className="desk-section-head">
        <div><strong>{label ? `${label} · ${event}` : market.title}</strong>{!label && <small>{event}</small>}</div>
        <button type="button" className="btn desk-x" aria-label="Close bet ticket" onClick={onClose}>✕</button>
      </div>
      {order.review ? gate(<QuoteCard quote={order.review.quote} appId={status!.privyAppId!} onDone={() => { order.setReview(null); onClose(); }} onCancel={() => order.setReview(null)} />) : gate(
        <form onSubmit={(e) => { e.preventDefault(); if (!blocked && !checking) void buy(); }}>
          {(ended || short) && <p className="notice warn" role="alert">{blocked}</p>}
          {!label && (
            <div className="desk-sides" role="group" aria-label="Outcome">
              <button type="button" className="btn yes" aria-pressed={side === 'yes'} onClick={() => onSide('yes')}>Yes {market.buyYesUsd > 0 ? cents(market.buyYesUsd) : '—'}</button>
              <button type="button" className="btn no" aria-pressed={side === 'no'} onClick={() => onSide('no')}>No {market.buyNoUsd > 0 ? cents(market.buyNoUsd) : '—'}</button>
            </div>
          )}
          <AmountField label="Your bet" value={amount} onChange={change} picks={real ? [5, 10, 25, 50] : [1, 5, 10, 25]} free={free} max={max} />
          <div className="desk-payout"><span>You get if {name} wins</span><b>{money(win)}</b><small className="up">{win > stake ? `${signed(win - stake)} profit` : ''}</small></div>
          {order.error && <p className="notice warn" role="alert">{order.error}</p>}
          <button className={'btn desk-go ' + (side === 'yes' && name !== 'DOWN' ? 'long' : 'short')} disabled={!!order.busy || !!blocked || checking || !status?.ready.trading}>
            {order.busy ? 'Placing…' : checking ? 'Checking shares…' : short ? 'No shares right now' : ended ? 'Round ended' : problem || `${real ? 'Review: ' : ''}Bet ${money(stake)} on ${name}`}
          </button>
        </form>,
      )}
    </div>
  );
}

export function Forecast({ status, gate, real }: { status: TradingStatus | null; gate: GateFn; real: boolean }) {
  const [round, setRound] = useState<ForecastRound | null | undefined>(undefined), [error, setError] = useState('');
  const [side, setSide] = useState<'up' | 'down' | null>(null);
  const now = useNow();
  useEffect(() => {
    let alive = true;
    const load = () => { if (!document.hidden) tradingApi<ForecastRound | null>('GET', 'predict/forecast').then((r) => { if (alive) { setRound(r); setError(''); } }, (e) => { if (alive) setError(e.message); }); };
    load();
    const poll = window.setInterval(load, 20_000);
    return () => { alive = false; clearInterval(poll); };
  }, []);
  if (error && !round) return <p className="notice warn" role="alert">{error}</p>;
  if (round === undefined) return <p role="status" className="desk-empty">Loading the BTC round…</p>;
  if (!round) return <p className="desk-empty">No BTC round is scheduled right now. Jupiter schedules them; check back soon.</p>;
  const open = now >= round.openTime && now < round.closeTime, left = Math.max(0, (now >= round.openTime ? round.closeTime : round.openTime) - now);
  const clock = `${Math.floor(left / 3_600_000) ? Math.floor(left / 3_600_000) + ':' : ''}${String(Math.floor((left % 3_600_000) / 60_000)).padStart(2, '0')}:${String(Math.floor((left % 60_000) / 1000)).padStart(2, '0')}`;
  const market = side === 'up' ? round.up : side === 'down' ? round.down : null;
  return (
    <div className="desk-cols">
      <section className="desk-forecast" aria-label="BTC 15-minute round">
        <h3>Will Bitcoin close up or down?</h3>
        <p className="desk-clock"><small>{now >= round.openTime ? 'Closes in' : 'Next round opens in'}</small><b>{clock}</b></p>
        <div className="desk-updown big">
          {(['up', 'down'] as const).map((s) => {
            const m = s === 'up' ? round.up : round.down, p = m?.buyYesUsd ?? 0;
            return (
              <button key={s} type="button" className={'btn ' + (s === 'up' ? 'yes' : 'no')} aria-pressed={side === s} disabled={!open || !m?.tradable || !(p > 0)} onClick={() => setSide(s)}>
                {s === 'up' ? '↑ UP' : '↓ DOWN'} {p > 0 ? cents(p) : ''}<small>{p > 0 ? `pays ${(1 / p).toFixed(2)}×` : open ? 'no price' : 'opens soon'}</small>
              </button>
            );
          })}
        </div>
        <p className="desk-fine">{round.up?.marketId.endsWith('-UP') ? 'UP wins if Bitcoin closes at or above its opening price (Chainlink BTC/USD).' : 'UP wins if Bitcoin finishes the round higher than it started, by the market’s own price source.'} 5 to 250 USDC a bet. It settles by itself.</p>
      </section>
      <div>{status && gate(<BetList status={status} openOnly />)}</div>
      {market && <BetSheet status={status} gate={gate} real={real} market={market} event={round.title} label={side!.toUpperCase()} side="yes" onSide={() => {}} onClose={() => setSide(null)} />}
    </div>
  );
}

/** Bets with their profit and loss. `openOnly` is the short list kept beside the markets. */
export function BetList({ status, openOnly = false }: { status: TradingStatus; openOnly?: boolean }) {
  const rows = usePositions((s) => s.predict), failed = usePositions((s) => s.error), fresh = usePositions((s) => s.fresh);
  const order = useOrder();
  if (order.review) return <QuoteCard quote={order.review.quote} appId={status.privyAppId!} onDone={() => order.setReview(null)} onCancel={() => order.setReview(null)} />;
  const open = rows?.filter((p) => !p.claimed) ?? [];
  const total = open.reduce((sum, p) => sum + p.pnlUsd, 0);
  // An up-or-down bet reads as "UP", not as "YES" on a market called "Up".
  const upDown = (p: PredictionPosition) => p.side === 'yes' && /^(up|down)$/i.test(p.title);
  const word = (p: PredictionPosition) => (upDown(p) ? p.title : p.label ?? p.side).toUpperCase();
  const row = (p: PredictionPosition) => (
    <li key={p.position} className={'desk-position ' + tone(p.pnlUsd) + (fresh.includes(p.position) ? ' fresh' : '')}>
      <div className="desk-position-head">
        <span><em className={p.side === 'no' || word(p) === 'DOWN' ? 'down' : 'up'}>{word(p)}</em> <strong>{upDown(p) ? p.eventTitle : p.title}</strong><small>{[upDown(p) ? '' : p.eventTitle, p.waiting ? 'waiting for the result' : ''].filter(Boolean).join(' · ')}</small></span>
        <span className={'desk-pnl ' + tone(p.pnlUsd)}>{signed(p.pnlUsd)}<small>{p.claimed ? (p.outcome ? OUTCOME[p.outcome] ?? p.outcome : 'Claimed') : `now ${money(p.valueUsd)}`}</small></span>
      </div>
      <dl className="desk-stats">
        <div><dt>Paid</dt><dd>{money(p.costUsd)}</dd></div>
        <div><dt>Contracts</dt><dd>{p.contracts.toFixed(2)}</dd></div>
        <div><dt>Pays if right</dt><dd>{money(p.contracts)}</dd></div>
      </dl>
      {p.claimable && !p.claimed && <button type="button" className="btn desk-close primary" disabled={!!order.busy || !status.ready.trading} onClick={() => void order.place(p.position, { kind: 'predictClaim', position: p.position })}>Claim winnings</button>}
      {!p.claimable && !p.claimed && !p.waiting && p.contracts > 0 && <TwoTap className="btn desk-close" label={`Sell now · about ${money(p.valueUsd)}`} confirm="Tap again to sell" disabled={!!order.busy || !status.ready.trading} onConfirm={() => void order.place(p.position, { kind: 'predictSell', position: p.position })} />}
      {order.busy === p.position && <small role="status">Working…</small>}
    </li>
  );
  return (
    <section aria-label="My bets" className="desk-positions">
      <div className="desk-section-head">
        <h3>Your open bets{open.length ? ` · ${open.length}` : ''}</h3>
        {!!open.length && <b className={tone(total)} data-testid="open-pnl">{signed(total)}</b>}
      </div>
      {failed && <p className="notice warn small" role="alert">{failed}</p>}
      {order.error && <p className="notice warn" role="alert">{order.error}</p>}
      {!rows && !failed && <p role="status" className="desk-empty">Loading your bets…</p>}
      {rows && !open.length && <p className="desk-empty">No open bets. Pick Yes or No on a market and it appears here with live profit and loss.</p>}
      <ul className="desk-list">{open.map(row)}</ul>
    </section>
  );
}
