/** A finished trade, as the desk's Closed tab lists it, for both halls and both kinds of account. */
export interface ClosedTrade {
  id: string;
  title: string;
  detail: string;
  /** won, lost, sold, refunded, closed or liquidated. */
  outcome: string;
  /** What was put in and what came back, when the source says. */
  paidUsd: number | null;
  backUsd: number | null;
  pnlUsd: number;
  at: number;
}

const usd = (micro: unknown) => Number(micro ?? 0) / 1e6;
const text = (value: unknown) => String(value ?? '').slice(0, 80);

/**
 * Jupiter's prediction history lists every order step. A bet is finished where money is settled:
 * a sale that filled, a claimed payout, or a lost position. Wallets and signatures are left out.
 */
export function closedBets(events: any[]): ClosedTrade[] {
  const out: ClosedTrade[] = [];
  for (const e of events) {
    const outcome = e?.eventType === 'payout_claimed' ? 'won' : e?.eventType === 'position_lost' ? 'lost' : e?.eventType === 'order_filled' && e?.isBuy === false ? 'sold' : null;
    if (!outcome || e.realizedPnl == null || !Number.isFinite(Number(e.realizedPnl))) continue;
    const pnl = usd(e.realizedPnl);
    const back = outcome === 'won' ? usd(e.payoutAmountUsd) : outcome === 'sold' ? usd(e.netProceedsUsd) : 0;
    const market = text(e.marketMetadata?.title), event = text(e.eventMetadata?.title);
    out.push({
      id: String(e.id ?? out.length),
      title: event || market || 'Prediction',
      detail: [e.isYes === false ? 'NO' : 'YES', event && market !== event ? market : ''].filter(Boolean).join(' · '),
      outcome, paidUsd: back - pnl, backUsd: back, pnlUsd: pnl, at: Number(e.timestamp ?? 0) * 1000,
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Jupiter's perps trade list: every reduction of a position carries its profit or loss, in dollars. */
export function closedPerps(trades: any[]): ClosedTrade[] {
  const out: ClosedTrade[] = [];
  for (const t of trades) {
    if (!t || t.action === 'Increase' || t.pnl == null || !Number.isFinite(Number(t.pnl))) continue;
    const size = Number(t.size), price = Number(t.price);
    out.push({
      id: String(t.txHash ?? 'trade') + ':' + out.length,
      title: `${text(t.positionName).replace(/-PERP$/, '')} ${t.side === 'short' ? 'short' : 'long'}`,
      detail: [
        Number.isFinite(size) ? `size $${size.toFixed(2)}` : '',
        Number.isFinite(price) ? `at $${price.toLocaleString('en-US', { maximumFractionDigits: 2 })}` : '',
        t.orderType === 'Trigger' ? 'take-profit or stop-loss' : '',
      ].filter(Boolean).join(' · '),
      outcome: t.orderType === 'Liquidation' ? 'liquidated' : 'closed', paidUsd: null, backUsd: null, pnlUsd: Number(t.pnl), at: Number(t.createdTime ?? 0) * 1000,
    });
  }
  return out.sort((a, b) => b.at - a.at);
}
