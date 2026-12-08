import { useEffect, useState } from 'react';
import { deskApi, type ClosedTrade, type Hall } from '../../net/trading';
import { money, signed, sortClosed, tone, type ClosedSort } from './format';

const SORTS: [ClosedSort, string][] = [['recent', 'Recent'], ['profit', 'Profit'], ['loss', 'Loss']];
const OUTCOME: Record<string, string> = { won: 'Won', lost: 'Lost', sold: 'Sold', closed: 'Closed', liquidated: 'Liquidated', refunded: 'Refunded', 'stop-loss': 'Stop-loss', 'trend flip': 'Trend flip' };
// Remembered while the game is open, so switching tabs keeps the chosen order.
let lastSort: ClosedSort = 'recent';
const when = (at: number) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Finished trades with what each one made or lost. */
export function ClosedList({ hall }: { hall: Hall }) {
  const [rows, setRows] = useState<ClosedTrade[] | null>(null);
  const [error, setError] = useState('');
  const [sort, setSort] = useState<ClosedSort>(lastSort);
  useEffect(() => {
    let alive = true, timer = 0;
    const load = async () => {
      if (!document.hidden) {
        try {
          const next = await deskApi<ClosedTrade[]>('GET', hall + '/closed');
          if (alive) { setRows(next); setError(''); }
        } catch (e) {
          // The list already on screen stays.
          if (alive) setError((e as Error).message);
        }
      }
      if (alive) timer = window.setTimeout(load, 12_000);
    };
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [hall]);
  const total = rows?.reduce((sum, t) => sum + t.pnlUsd, 0) ?? 0;
  return (
    <section aria-label="Closed trades" className="desk-positions">
      <div className="desk-section-head">
        <h3>Closed{rows?.length ? ` · ${rows.length}` : ''}</h3>
        {!!rows?.length && <b className={tone(total)}>{signed(total)}</b>}
      </div>
      <div className="row trading-chips" role="group" aria-label="Sort closed trades">
        {SORTS.map(([id, label]) => <button key={id} type="button" className="btn" aria-pressed={sort === id} onClick={() => { lastSort = id; setSort(id); }}>{label}</button>)}
      </div>
      {error && <p className="notice warn small" role="alert">{error}</p>}
      {!rows && !error && <p role="status" className="desk-empty">Loading your closed trades…</p>}
      {rows?.length === 0 && <p className="desk-empty">Nothing closed yet. Finished trades are listed here with their profit or loss.</p>}
      <ul className="desk-list">
        {rows && sortClosed(rows, sort).map((t) => (
          <li key={t.id} className={'desk-position ' + tone(t.pnlUsd)}>
            <div className="desk-position-head">
              <span><strong>{t.title}</strong><small>{[t.detail, when(t.at)].filter(Boolean).join(' · ')}</small></span>
              <span className={'desk-pnl ' + tone(t.pnlUsd)}>{signed(t.pnlUsd)}<small>{OUTCOME[t.outcome] ?? t.outcome}</small></span>
            </div>
            {t.paidUsd !== null && t.backUsd !== null && (
              <dl className="desk-stats">
                <div><dt>Paid</dt><dd>{money(t.paidUsd)}</dd></div>
                <div><dt>Got back</dt><dd>{money(t.backUsd)}</dd></div>
              </dl>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
