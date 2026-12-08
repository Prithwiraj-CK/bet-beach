import type { BotMarket, BotReport, BotTrade } from '../../net/trading';
import { Chart } from './Chart';
import { money, signed, tone } from './format';

const WHY: Record<string, string> = { flip: 'Trend changed', stop: 'Stop-loss', off: 'You turned it off', kill: 'Paused by the resort', you: 'Closed by you', liquidated: 'Liquidated' };
const when = (at: number) => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
/** Opening a long or closing a short buys; the other two sell. */
export const buys = (t: Pick<BotTrade, 'action' | 'side'>) => (t.action === 'open') === (t.side === 'long');

/** How long until the next UTC day, which is when the bot reads the price again. */
export function nextCheck(now: number) {
  const left = Math.ceil((86_400_000 - (now % 86_400_000)) / 60_000);
  return left >= 60 ? `${Math.floor(left / 60)}h ${left % 60}m` : `${left}m`;
}

/** The numbers across the top: everything the bot has made or lost, counting the open position. */
export function BotTotals({ report, openUsd }: { report: BotReport | null; openUsd: number | null }) {
  const total = report ? report.realizedUsd + (openUsd ?? 0) : null;
  return (
    <dl className="bot-totals">
      <div className="bot-total"><dt>Total profit / loss</dt><dd className={total === null ? '' : tone(total)} data-testid="bot-total">{total === null ? '—' : signed(total)}</dd></div>
      <div><dt>Open now</dt><dd className={openUsd === null ? '' : tone(openUsd)}>{openUsd === null ? '—' : signed(openUsd)}</dd></div>
      <div><dt>Closed</dt><dd className={report ? tone(report.realizedUsd) : ''}>{report ? signed(report.realizedUsd) : '—'}</dd></div>
      <div><dt>Won · lost</dt><dd>{report ? `${report.wins} · ${report.losses}` : '—'}</dd></div>
    </dl>
  );
}

/** The price the bot reads, against the average it compares it to. */
export function BotSignal({ asset, market, smaLength }: { asset: string; market: BotMarket | null; smaLength: number }) {
  if (!market) return null;
  const above = market.close > market.average;
  return (
    <div className="bot-signal">
      <p><em className={above ? 'up' : 'down'}>{above ? 'LONG' : 'SHORT'}</em> {asset} closed at <b>{money(market.close)}</b>, {above ? 'above' : 'below'} its {smaLength}-day average of <b>{money(market.average)}</b>.</p>
      <Chart days points={market.points} format={money} ref={{ value: market.average, label: `${smaLength}-day average` }} tone={above ? 'up' : 'down'} label={`${asset} daily closing price, last ${market.points.length} days`} />
    </div>
  );
}

/** The bot's latest buys and sells. */
export function BotTrades({ report }: { report: BotReport | null }) {
  return (
    <section aria-label="Bot trades" className="desk-positions">
      <div className="desk-section-head"><h3>Last buys and sells</h3></div>
      {!report && <p role="status" className="desk-empty">Loading the bot’s trades…</p>}
      {report?.trades.length === 0 && <p className="desk-empty">No trades yet. The bot’s buys and sells appear here.</p>}
      <ul className="bot-trades">
        {report?.trades.map((t) => (
          <li key={t.id}>
            <em className={'bot-tag ' + (buys(t) ? 'buy' : 'sell')}>{buys(t) ? 'BUY' : 'SELL'}</em>
            <span>
              <strong>{t.action === 'open' ? 'Opened' : 'Closed'} {t.side} {t.asset}</strong>
              <small>{[t.price !== null ? 'at ' + money(t.price) : '', t.sizeUsd !== null ? money(t.sizeUsd) : '', when(t.at)].filter(Boolean).join(' · ')}</small>
            </span>
            {t.action === 'close' && t.pnlUsd !== null
              ? <span className={'bot-result ' + tone(t.pnlUsd)}>{signed(t.pnlUsd)}<small>{WHY[t.reason ?? ''] ?? ''}</small></span>
              : <span />}
          </li>
        ))}
      </ul>
    </section>
  );
}
