import { REFERRAL_SHARE_PERCENT } from './constants.js';

/** Rounding is always down, so a player is never charged more than the rate. */

export interface FeeSplit {
  total: bigint;
  treasury: bigint;
  referrer: bigint;
  /** Why the referrer's share went to the treasury instead, when it did. */
  referralNote?: 'referrer-wallet-unfunded';
}

export function formatSol(lamports: bigint): string {
  const negative = lamports < 0n;
  const v = negative ? -lamports : lamports;
  const whole = v / 1_000_000_000n;
  const frac = (v % 1_000_000_000n).toString().padStart(9, '0');
  return `${negative ? '-' : ''}${whole}.${frac}`;
}

export function parseSolToLamports(text: string): bigint | null {
  const t = text.trim();
  if (!/^\d{1,9}(\.\d{1,9})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return BigInt(whole) * 1_000_000_000n + BigInt(frac.padEnd(9, '0'));
}


// ---------- USDC fees for the Prediction Hall and the Perps Arena ----------

/** No single USDC fee above 25 USDC, whatever the size. */
export const USDC_FEE_CAP_MICRO = 25_000_000n;

/** `bps` basis points of `basisMicro` micro-USDC, rounded down, capped. Rates outside 0–500 bps count as 0. */
export function usdcFee(basisMicro: bigint, bps: number): bigint {
  if (basisMicro <= 0n || !Number.isInteger(bps) || bps <= 0 || bps > 500) return 0n;
  const fee = (basisMicro * BigInt(bps)) / 10_000n;
  return fee < USDC_FEE_CAP_MICRO ? fee : USDC_FEE_CAP_MICRO;
}

/**
 * 20% to the referrer's USDC account when it exists, the rest to the treasury. A referrer with no
 * USDC account yet gets nothing this time (creating one would cost the player rent): the treasury
 * takes it and the note says why.
 */
export function splitUsdcFee(total: bigint, referrer: { hasUsdcAccount: boolean } | null): FeeSplit {
  if (total <= 0n) return { total: 0n, treasury: 0n, referrer: 0n };
  if (!referrer) return { total, treasury: total, referrer: 0n };
  const share = (total * REFERRAL_SHARE_PERCENT) / 100n;
  if (share === 0n) return { total, treasury: total, referrer: 0n };
  if (!referrer.hasUsdcAccount) return { total, treasury: total, referrer: 0n, referralNote: 'referrer-wallet-unfunded' };
  return { total, treasury: total - share, referrer: share };
}

/** Micro-USDC as "12.50" for players and screens; never rounded up. */
export function formatUsdc(micro: bigint): string {
  const neg = micro < 0n, v = neg ? -micro : micro;
  const cents = v / 10_000n;
  return `${neg ? '-' : ''}${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}

/** "12.5" → 12500000n micro-USDC. Null when it is not a plain positive amount with at most 6 decimals. */
export function parseUsdc(text: string): bigint | null {
  const t = String(text ?? '').trim();
  if (!/^\d{1,7}(\.\d{1,6})?$/.test(t)) return null;
  const [w, f = ''] = t.split('.');
  return BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, '0'));
}
