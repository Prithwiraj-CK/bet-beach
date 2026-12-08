/** How the desks write numbers, and the sums behind their quick buttons. */
export const short = (a: string) => a.slice(0, 4) + '…' + a.slice(-4);

export const usdc = (micro: string | number | bigint) => {
  const v = BigInt(String(micro).split('.')[0] || '0'), neg = v < 0n, a = neg ? -v : v;
  return `${neg ? '-' : ''}${a / 1_000_000n}.${((a % 1_000_000n) / 10_000n).toString().padStart(2, '0')}`;
};

export const money = (n: number) => {
  const sign = n < 0 ? '-' : '', v = Math.abs(n);
  return v >= 10_000 ? `${sign}$${Math.round(v).toLocaleString('en-US')}` : `${sign}$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

/** Profit and loss always carries its sign; a change too small to show is not called a loss. */
export const signed = (n: number) => (Math.abs(n) < 0.005 ? '$0.00' : (n > 0 ? '+' : '-') + money(Math.abs(n)));
export const signedPct = (n: number) => (Math.abs(n) < 0.005 ? '0.00%' : (n > 0 ? '+' : '') + n.toFixed(2) + '%');
export const tone = (n: number) => (n >= 0.005 ? 'up' : n <= -0.005 ? 'down' : 'flat');
export const cents = (p: number) => `${Math.round(p * 100)}¢`;

/** A round counts down by the second; a market that closes months from now says how many days. */
export function timeLeft(ms: number) {
  const s = Math.floor(ms / 1000), days = Math.floor(s / 86400), hours = Math.floor(s / 3600);
  if (days >= 2) return `${days} days left`;
  if (hours >= 1) return `${hours}h ${Math.floor(s / 60) % 60}m left`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} remaining`;
}

/**
 * The largest amount the "Max" button can offer: what is free, less room for the desk fee, which is
 * charged on top (on the amount times the leverage), and never above the desk's cap for one trade.
 * Rounded down to a whole cent, so the order it fills in is always affordable.
 */
export function maxAmount(freeUsd: number, feePercent: number, leverage: number, capUsd: number): number {
  const fee = Number.isFinite(feePercent) && feePercent > 0 ? feePercent / 100 : 0;
  const fits = freeUsd / (1 + fee * leverage);
  return Math.max(0, Math.floor(Math.min(fits, capUsd) * 100 + 1e-6) / 100);
}

/** A rough liquidation price for the order form; the filled position carries the exact one. */
export const roughLiquidation = (price: number, side: 'long' | 'short', leverage: number) => {
  // The collateral as a share of the position, less the closing fee and the margin Jupiter keeps back.
  const move = Math.max(0, 1 / leverage - 0.0032);
  return price * (side === 'long' ? 1 - move : 1 + move);
};

export type ClosedSort = 'recent' | 'profit' | 'loss';
/** Recent puts the newest first, Profit the biggest gain first, Loss the biggest loss first. */
export function sortClosed<T extends { at: number; pnlUsd: number }>(rows: T[], sort: ClosedSort): T[] {
  return [...rows].sort((a, b) => (sort === 'profit' ? b.pnlUsd - a.pnlUsd : sort === 'loss' ? a.pnlUsd - b.pnlUsd : 0) || b.at - a.at);
}
