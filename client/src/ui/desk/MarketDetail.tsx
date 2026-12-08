import { useEffect, useMemo, useState } from 'react';
import { tradingApi, type PredictionEvent, type PredictionMarket } from '../../net/trading';
import { Chart, type ChartPoint } from './Chart';
import { cents, money, timeLeft } from './format';

/** A side that costs the full dollar a winner pays has nothing left to win. */
export const buyable = (price: number) => price > 0 && Math.round(price * 100) < 100;
export const isUpDown = (e: PredictionEvent) => e.markets.length === 2 && e.markets.every((m) => /^(up|down)$/i.test(m.title));

type Range = '1h' | '6h' | '1d' | '1w' | 'max';
const RANGES: { id: Range; label: string }[] = [{ id: '1h', label: '1H' }, { id: '6h', label: '6H' }, { id: '1d', label: '1D' }, { id: '1w', label: '1W' }, { id: 'max', label: 'All' }];
let lastRange: Range = '1d';

const COINS: [RegExp, 'BTC' | 'ETH' | 'SOL'][] = [[/bitcoin|\bbtc\b/i, 'BTC'], [/ethereum|\beth\b/i, 'ETH'], [/solana|\bsol\b/i, 'SOL']];
const coinOf = (title: string) => COINS.find(([re]) => re.test(title))?.[1] ?? null;
const compact = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}K` : `$${Math.round(n)}`);
const pct = (v: number) => `${Math.round(v * 100)}%`;

function useNow(everyMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), everyMs); return () => clearInterval(t); }, [everyMs]);
  return now;
}

/** Loads chart points now and again every `everyMs`, keeping the last good ones when a refresh fails. */
function useSeries(body: object | null, everyMs: number) {
  const [state, setState] = useState<{ points: ChartPoint[] | null; error: string }>({ points: null, error: '' });
  const key = JSON.stringify(body);
  useEffect(() => {
    if (!body) { setState({ points: null, error: '' }); return; }
    let alive = true;
    setState((s) => ({ points: null, error: s.error && '' }));
    const load = () => { if (!document.hidden) tradingApi<{ points: ChartPoint[] }>('POST', 'predict/chart', body).then((r) => { if (alive) setState({ points: r.points, error: '' }); }, (e: Error) => { if (alive) setState((s) => ({ points: s.points, error: e.message })); }); };
    load();
    const t = window.setInterval(load, everyMs);
    return () => { alive = false; clearInterval(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, everyMs]);
  return state;
}

/** The two sides' resting bids, as bars. */
function Book({ marketId }: { marketId: string }) {
  const [book, setBook] = useState<{ yes: [number, number][]; no: [number, number][] } | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setBook(null); setFailed(false);
    const load = () => { if (!document.hidden) tradingApi<{ yes: [number, number][]; no: [number, number][] }>('POST', 'predict/book', { marketId }).then((b) => { if (alive) { setBook(b); setFailed(false); } }, () => { if (alive) setFailed(true); }); };
    load();
    const t = window.setInterval(load, 12_000);
    return () => { alive = false; clearInterval(t); };
  }, [marketId]);
  if (failed && !book) return <p className="desk-fine">The order book is not available right now.</p>;
  if (!book) return <p className="desk-fine" role="status">Loading the order book…</p>;
  if (!book.yes.length && !book.no.length) return <p className="desk-fine">Nobody is bidding on this market right now.</p>;
  const most = Math.max(1, ...book.yes.map((l) => l[1]), ...book.no.map((l) => l[1]));
  const col = (title: string, side: 'yes' | 'no', rows: [number, number][]) => (
    <div className={'book-col ' + side}>
      <h4>{title}</h4>
      {rows.length ? rows.map(([c, size]) => (
        <div key={c} className="book-row" style={{ ['--fill' as string]: `${Math.max(4, (size / most) * 100)}%` }}>
          <span>{c}¢</span><b>{size.toLocaleString('en-US')}</b>
        </div>
      )) : <p className="desk-fine">No bids</p>}
    </div>
  );
  return <div className="book">{col('Buyers of Yes', 'yes', book.yes)}{col('Buyers of No', 'no', book.no)}</div>;
}

export function MarketDetail({ e, selected, onPick, onBack }: {
  e: PredictionEvent; selected: { marketId: string; side: 'yes' | 'no' } | null;
  onPick: (m: PredictionMarket, event: string, side: 'yes' | 'no', label?: string) => void; onBack: () => void;
}) {
  const now = useNow();
  const updown = isUpDown(e);
  const open = useMemo(() => e.markets.filter((m) => m.tradable && (!m.closeTime || m.closeTime > Date.now())), [e]);
  const list = updown ? e.markets : (open.length ? open : e.markets).slice().sort((a, b) => b.yes - a.yes);
  const [id, setId] = useState(list[0]?.marketId);
  const m = list.find((x) => x.marketId === id) ?? list[0];
  const [range, setRange] = useState<Range>(lastRange);

  // Rounds are charted from the coin's own price with the opening price marked; everything else from its chance of Yes.
  const coin = updown && e.interval && e.closeTime ? coinOf(e.title) : null;
  const roundMinutes = e.interval === '5m' ? 5 : 15;
  const openAt = e.closeTime ? e.closeTime - roundMinutes * 60_000 : 0;
  const spotBody = coin && e.closeTime ? { kind: 'spot', asset: coin, minutes: Math.min(120, Math.max(20, Math.ceil((Math.min(now, e.closeTime) - openAt) / 60_000) + 10)) } : null;
  const marketBody = !spotBody && m?.token ? { kind: 'market', token: m.token, range } : null;
  const series = useSeries(spotBody ? { ...spotBody, minutes: Math.ceil(spotBody.minutes / 10) * 10 } : marketBody, spotBody ? 10_000 : 30_000);
  const points = series.points;

  const ended = !!(e.closeTime && e.closeTime <= now);
  let readout: { big: string; note: string; tone: 'up' | 'down' | 'flat' } | null = null;
  let ref: { value: number; label: string } | undefined;
  if (spotBody && points?.length) {
    const start = points.find((x) => x.t >= openAt) ?? points[0], cur = points[points.length - 1];
    ref = { value: start.p, label: 'Round open' };
    const diff = cur.p - start.p;
    readout = { big: money(cur.p), note: ended ? 'Round ended' : diff === 0 ? 'Level with the open' : `${diff > 0 ? 'Up' : 'Down'} ${money(Math.abs(diff))} since the open`, tone: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat' };
  } else if (!spotBody && m) {
    const first = points?.[0], delta = first ? m.yes - first.p : 0;
    readout = { big: pct(m.yes), note: first ? `${delta >= 0 ? '▲' : '▼'} ${Math.abs(Math.round(delta * 100))} pts over this period` : 'chance of Yes', tone: !first || Math.abs(delta) < 0.005 ? 'flat' : delta > 0 ? 'up' : 'down' };
  }
  const change = (r: Range) => { lastRange = r; setRange(r); };
  const pickSide = (market: PredictionMarket, side: 'yes' | 'no', label?: string) => onPick(market, e.title, side, label);

  return (
    <section className="desk-detail" aria-label={`Market: ${e.title}`}>
      <button type="button" className="link desk-back" onClick={onBack}>← All markets</button>
      <header className="desk-detail-head">
        {e.imageUrl && <img src={e.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
        <div>
          <h3>{e.interval ? e.title.split(' - ')[0] : e.title}</h3>
          <small>
            {e.isLive && <span className="desk-live">● Live</span>}
            {e.interval && <span>{e.interval} round</span>}
            <span className="cap">{e.category}</span>
            {e.closeTime && <span>{ended ? 'Ended' : timeLeft(e.closeTime - now)}</span>}
          </small>
        </div>
      </header>

      {!updown && list.length > 1 && (
        <div className="desk-scroller" role="group" aria-label="Choice">
          {list.map((x) => <button key={x.marketId} type="button" className="btn" aria-pressed={x.marketId === m?.marketId} onClick={() => setId(x.marketId)}>{x.title} · {pct(x.yes)}</button>)}
        </div>
      )}

      {readout && (
        <div className="desk-chancehead">
          <b className={readout.tone}>{readout.big}</b>
          <span className={readout.tone}>{readout.note}</span>
        </div>
      )}
      {marketBody && (
        <div className="desk-ranges" role="group" aria-label="Time range">
          {RANGES.map((r) => <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => change(r.id)}>{r.label}</button>)}
        </div>
      )}
      {(spotBody || marketBody) ? (
        points ? <Chart points={points} format={spotBody ? money : pct} ref={ref} floor={spotBody ? undefined : 0} ceil={spotBody ? undefined : 1} tone={readout?.tone} label={spotBody ? `${coin} price` : 'Chance of Yes'} />
          : series.error ? <p className="desk-empty">{series.error}</p> : <div className="chart chart-empty" role="status">Loading the chart…</div>
      ) : <p className="desk-empty">This market has no price history to draw.</p>}
      {points && series.error && <p className="desk-fine">{series.error} Showing the last chart.</p>}

      {m && (updown ? (
        <div className="desk-updown big">
          {e.markets.map((x) => {
            const up = x.title.toLowerCase() === 'up', p = x.buyYesUsd;
            return (
              <button key={x.marketId} type="button" className={'btn ' + (up ? 'yes' : 'no')} aria-pressed={selected?.marketId === x.marketId} disabled={!x.tradable || !buyable(p) || ended} onClick={() => pickSide(x, 'yes', x.title.toUpperCase())}>
                {up ? '↑' : '↓'} {x.title} {p > 0 ? cents(p) : '—'}<small>{buyable(p) ? `pays ${(1 / p).toFixed(2)}×` : p > 0 ? 'nothing to win' : 'no price'}</small>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="desk-updown big">
          <button type="button" className="btn yes" aria-pressed={selected?.marketId === m.marketId && selected.side === 'yes'} disabled={!buyable(m.buyYesUsd) || ended} onClick={() => pickSide(m, 'yes')}>Yes {m.buyYesUsd > 0 ? cents(m.buyYesUsd) : '—'}<small>{buyable(m.buyYesUsd) ? `pays ${(1 / m.buyYesUsd).toFixed(2)}×` : 'nothing to win'}</small></button>
          <button type="button" className="btn no" aria-pressed={selected?.marketId === m.marketId && selected.side === 'no'} disabled={!buyable(m.buyNoUsd) || ended} onClick={() => pickSide(m, 'no')}>No {m.buyNoUsd > 0 ? cents(m.buyNoUsd) : '—'}<small>{buyable(m.buyNoUsd) ? `pays ${(1 / m.buyNoUsd).toFixed(2)}×` : 'nothing to win'}</small></button>
        </div>
      ))}

      <dl className="desk-stats desk-detail-stats">
        <div><dt>Volume</dt><dd>{compact(m?.volumeUsd || e.volumeUsd)}</dd></div>
        <div><dt>Today</dt><dd>{compact(e.volume24hUsd)}</dd></div>
        <div><dt>Closes</dt><dd>{e.closeTime ? (ended ? '—' : timeLeft(e.closeTime - now)) : '—'}</dd></div>
      </dl>

      {m && !updown && (<><h4 className="desk-subhead">Order book</h4><Book marketId={m.marketId} /></>)}
      {m && updown && !spotBody && (<><h4 className="desk-subhead">Order book</h4><Book marketId={(e.markets.find((x) => x.title.toLowerCase() === 'up') ?? m).marketId} /></>)}
    </section>
  );
}
