/**
 * The pm-AMM curve for a short, host-run question, in plain numbers (micro-USDC), with no chain behind it.
 *
 * It is the same curve pm-AMM uses on Solana (the maths comes from pm-AMM's own SDK and the swap formulas are
 * the ones in markets/src/quotes.ts): reserves x (YES) and y (NO) sit on x = L(uΦ(u)+φ(u)−u), y = L(uΦ(u)+φ(u)),
 * u = (y−x)/L, and the price of YES is Φ(u). Liquidity shrinks toward the deadline, L = L0·√(seconds left), so a
 * question that is about to be settled moves ever faster. That is why it suits five-minute markets.
 */
import { math } from '../../markets/src/sdk.js';

const { capitalPhi, phi } = math;

export interface Pool {
  /** YES and NO reserves as of `at`. */
  x: number;
  y: number;
  /** Liquidity constant: the effective liquidity is l0 · √(seconds left). */
  l0: number;
  /** The deadline and the moment the reserves were last brought up to date, in ms. */
  endMs: number;
  at: number;
}
export type Dir = 'usdcToYes' | 'usdcToNo' | 'yesToUsdc' | 'noToUsdc';

const Z_CLAMP = 5.9;
const base = (u: number) => u * capitalPhi(u) + phi(u);

function solve(f: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -40, hi = 40;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
const xFromY = (y: number, L: number) => y - L * solve(base, y / L, true);
const yFromX = (x: number, L: number) => x + solve((v) => base(v) - v, x / L, false) * L;

const secsLeft = (p: Pool, now: number) => Math.max((p.endMs - now) / 1000, 1);

/** A fresh pool at 50%, holding `depthMicro` of each side, running until `endMs`. */
export function newPool(depthMicro: number, now: number, endMs: number): Pool {
  const T = Math.max((endMs - now) / 1000, 1);
  const L = depthMicro / phi(0); // at 50% both reserves are L·φ(0)
  return { x: depthMicro, y: depthMicro, l0: L / Math.sqrt(T), endMs, at: now };
}

/** The pool as it stands at `now`: as time passes the curve tightens and the reserves shrink with it. */
export function atTime(p: Pool, now: number): Pool {
  if (now <= p.at) return p;
  const scale = Math.sqrt(secsLeft(p, now)) / Math.sqrt(secsLeft(p, p.at));
  return { ...p, x: p.x * scale, y: p.y * scale, at: now };
}

export const liquidity = (p: Pool, now: number) => p.l0 * Math.sqrt(secsLeft(p, now));

/** The chance of YES, 0..1. */
export function price(p: Pool, now: number): number {
  const s = atTime(p, now);
  return capitalPhi((s.y - s.x) / liquidity(s, now));
}

/** What `dIn` buys (or sells for), and the pool afterwards. Amounts are micro-USDC or micro-shares. */
export function swap(p: Pool, dir: Dir, dIn: number, now: number): { out: number; pool: Pool } {
  const s = atTime(p, now), L = liquidity(s, now), { x, y } = s;
  const z = (v: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, v));
  let out = 0, nx = x, ny = y;
  switch (dir) {
    case 'usdcToYes': ny = y + dIn; nx = xFromY(ny, L); out = dIn + (x - nx); break;
    case 'usdcToNo': nx = x + dIn; ny = yFromX(nx, L); out = dIn + (y - ny); break;
    case 'yesToUsdc': out = y - L * base(z((y - x - dIn) / L)); nx = x + dIn - out; ny = y - out; break;
    case 'noToUsdc': { const zz = z((y - x + dIn) / L); out = x - L * (base(zz) - zz); ny = y + dIn - out; nx = x - out; break; }
  }
  out = Math.max(0, Math.floor(out));
  return { out, pool: { ...s, x: Math.max(0, nx), y: Math.max(0, ny) } };
}
