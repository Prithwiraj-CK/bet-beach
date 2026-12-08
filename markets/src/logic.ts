/**
 * The fair-settlement layer on top of pm-AMM bet vaults. On chain, a bet vault holds the stakes,
 * prices the market and pays out; but its resolver alone picks the result, with no dispute
 * process. Here the resort's server is that resolver, and it only resolves the way this process
 * decides:
 *
 *   betting  → friends stake YES or NO (the vault's commit window)
 *   trading  → the vault launched a pm-AMM market anyone can trade
 *   awaiting → trading ended; the market's creator reports YES, NO or VOID
 *   proposed → anyone who staked can dispute until `disputeUntil`; otherwise the report stands
 *   voting   → after a dispute (or a creator who never reported) each staker votes once;
 *              most votes wins, a tie or no votes means VOID
 *   decided  → the server resolves on chain (YES/NO), or lets the vault refund (VOID)
 *   refunding→ the vault could not launch (too little staked, or one-sided): stakes go back
 *   practice → a price question only one side called: stakes go back now, and the call is still
 *              scored from Pyth at the end time, for points only (no money moves)
 *   closed   → paid out
 *
 * Price questions skip reporting: they are decided from the Pyth price at the end time. Pool races
 * skip it too: they are decided when both swimmers have finished.
 * Nothing here does I/O, so it is tested directly.
 */

import type { RaceSpec } from './race.js';

export type Outcome = 'yes' | 'no' | 'void';
export type Phase = 'betting' | 'trading' | 'awaiting' | 'proposed' | 'voting' | 'decided' | 'refunding' | 'practice' | 'closed';

export interface PriceSpec {
  feedId: string; symbol: string; threshold: number;
  /** An arena round on one of Jupiter's 5-minute windows: settled from Jupiter's result, not from `threshold`. */
  jup?: { start: number; marketId: string | null };
}

export interface MarketRecord {
  id: string;
  vault: string;
  market: string | null;
  kind: 'friends' | 'price' | 'race';
  question: string;
  creator: string;
  createdAt: number;
  commitEnd: number;
  marketEnd: number;
  phase: Phase;
  proposed: Outcome | null;
  disputeUntil: number | null;
  disputedBy: string | null;
  disputeReason: string | null;
  voteUntil: number | null;
  outcome: Outcome | null;
  price: PriceSpec | null;
  race?: RaceSpec | null;
}

export interface Windows { proposeMs: number; disputeMs: number; voteMs: number }

export class RuleError extends Error {}

export function cleanQuestion(raw: unknown): string {
  const q = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (q.length < 8) throw new RuleError('Write a question of at least 8 characters.');
  if (!q.endsWith('?')) throw new RuleError('End the question with a question mark, so YES and NO are clear.');
  // pm-AMM stores market names in at most 64 bytes.
  if (Buffer.byteLength(q, 'utf8') > 64) throw new RuleError('Keep the question under 64 characters.');
  return q;
}

/** pm-AMM will not launch a market with less trading time than this left. Past that point a bet vault can only be refunded. */
export const LAUNCH_NEEDS_MS = 300_000;

export const DURATIONS = {
  /** How long friends can stake before the market opens for trading. */
  betting: { min: 60_000, max: 7 * 86_400_000 },
  /** How long the market trades before the result. pm-AMM needs 300 s left at launch, so 6 minutes leaves room. */
  trading: { min: 360_000, max: 30 * 86_400_000 },
} as const;

export function checkDurations(bettingMs: number, tradingMs: number) {
  const ok = (v: number, r: { min: number; max: number }) => Number.isFinite(v) && v >= r.min && v <= r.max;
  if (!ok(bettingMs, DURATIONS.betting)) throw new RuleError('Staking must stay open between 1 minute and 7 days.');
  if (!ok(tradingMs, DURATIONS.trading)) throw new RuleError('Trading must last between 6 minutes and 30 days.');
}

export const STAKE = { min: 1, max: 100 } as const;
export function checkStake(usdc: number): number {
  if (!Number.isFinite(usdc) || usdc < STAKE.min) throw new RuleError('The smallest stake is 1 USDC.');
  if (usdc > STAKE.max) throw new RuleError('The largest stake is 100 USDC.');
  return Math.floor(usdc * 1e6) / 1e6;
}

/** One call per player per question: once you have staked, your call is locked in. */
export function checkOneCall(existing: { side: 'yes' | 'no'; usdc: number }[]) {
  const first = existing[0];
  if (first) throw new RuleError(`You already called ${first.side.toUpperCase()} with ${first.usdc} on this question. Your call is locked in.`);
}

/** A staker keeps to one side, as in a bet between friends. They may add to it. */
export function checkSide(existing: { side: 'yes' | 'no' }[], side: 'yes' | 'no') {
  const other = existing.find((b) => b.side !== side);
  if (other) throw new RuleError(`You already backed ${other.side.toUpperCase()} here. You can add to that side only.`);
}

/** The phase a market is in once time alone has moved it (before any report or vote). */
export function timePhase(m: MarketRecord, now: number): Phase {
  if (m.phase !== 'betting' && m.phase !== 'trading') return m.phase;
  if (now < m.commitEnd) return 'betting';
  if (!m.market) return 'betting'; // waiting for the server to launch (or refund)
  return now < m.marketEnd ? 'trading' : 'awaiting';
}

export function propose(m: MarketRecord, who: string, outcome: Outcome, now: number, w: Windows): void {
  if (m.kind === 'price') throw new RuleError('Price questions settle automatically from Pyth.');
  if (m.kind === 'race') throw new RuleError('Pool races settle themselves when the swimmers finish.');
  if (who !== m.creator) throw new RuleError('Only the person who asked this question can report the result.');
  if (timePhase(m, now) !== 'awaiting') throw new RuleError(now < m.marketEnd ? 'Wait until trading ends before reporting the result.' : 'This market is not waiting for a result.');
  if (now >= m.marketEnd + w.proposeMs) throw new RuleError('The time to report has passed; the stakers are voting instead.');
  m.phase = 'proposed';
  m.proposed = outcome;
  m.disputeUntil = now + w.disputeMs;
}

export function dispute(m: MarketRecord, isStaker: boolean, who: string, reason: unknown, now: number, w: Windows): void {
  if (m.phase !== 'proposed' || m.disputeUntil === null || now >= m.disputeUntil) throw new RuleError('There is no reported result to dispute right now.');
  if (!isStaker) throw new RuleError('Only people who staked on this market can dispute it.');
  const why = String(reason ?? '').replace(/\s+/g, ' ').trim();
  if (why.length < 4) throw new RuleError('Say briefly why the result is wrong.');
  m.phase = 'voting';
  m.disputedBy = who;
  m.disputeReason = why.slice(0, 140);
  m.voteUntil = now + w.voteMs;
}

export function checkVote(m: MarketRecord, isStaker: boolean, now: number): void {
  if (m.phase !== 'voting' || m.voteUntil === null || now >= m.voteUntil) throw new RuleError('Voting is not open on this market.');
  if (!isStaker) throw new RuleError('Only people who staked on this market can vote.');
}

/** One vote per staker (the latest counts). Most votes wins; a tie or no votes is VOID. */
export function tally(votes: readonly { who: string; choice: Outcome }[]): Outcome {
  const latest = new Map<string, Outcome>();
  for (const v of votes) latest.set(v.who, v.choice);
  const count: Record<Outcome, number> = { yes: 0, no: 0, void: 0 };
  for (const c of latest.values()) count[c]++;
  const ranked = (Object.entries(count) as [Outcome, number][]).sort((a, b) => b[1] - a[1]);
  return ranked[0][1] === 0 || ranked[0][1] === ranked[1][1] ? 'void' : ranked[0][0];
}

/**
 * Advance a market whose deadlines have passed. Returns true when it changed. `priceAtEnd` is the
 * Pyth price at `marketEnd` for price questions, once known; `raceResult` the winner of a finished
 * pool race.
 */
export function advance(m: MarketRecord, votes: readonly { who: string; choice: Outcome }[], now: number, w: Windows, priceAtEnd?: number | 'missed' | null, outsideResult?: Outcome | null): boolean {
  const before = JSON.stringify([m.phase, m.outcome, m.voteUntil]);
  const t = timePhase(m, now);
  if (t !== m.phase && (m.phase === 'betting' || m.phase === 'trading')) m.phase = t;
  if (m.phase === 'awaiting') {
    if (m.kind === 'price' && m.price?.jup) {
      if (outsideResult) decide(m, outsideResult);
    } else if (m.kind === 'price') {
      if (priceAtEnd === 'missed') decide(m, 'void');
      else if (priceAtEnd != null && m.price) decide(m, priceAtEnd > m.price.threshold ? 'yes' : 'no');
    } else if (m.kind === 'race') {
      if (outsideResult) decide(m, outsideResult);
    } else if (now >= m.marketEnd + w.proposeMs) {
      m.phase = 'voting'; // the creator went quiet: the stakers decide
      m.voteUntil = now + w.voteMs;
    }
  }
  if (m.phase === 'proposed' && m.disputeUntil !== null && now >= m.disputeUntil) decide(m, m.proposed ?? 'void');
  if (m.phase === 'voting' && m.voteUntil !== null && now >= m.voteUntil) decide(m, tally(votes));
  return JSON.stringify([m.phase, m.outcome, m.voteUntil]) !== before;
}

function decide(m: MarketRecord, outcome: Outcome) {
  m.phase = 'decided';
  m.outcome = outcome;
}

/** Implied chance of YES from the stakes, for display before the market launches. */
export function stakeOdds(yes: number, no: number): number {
  return yes + no > 0 ? Math.round((yes / (yes + no)) * 1000) / 10 : 50;
}
