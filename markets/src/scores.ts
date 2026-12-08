/**
 * The arena leaderboard. A right call scores 1 point, or 2 when it went against the crowd (your
 * side had less staked on it than the other side). Net is what came back minus what went in,
 * across settled questions; refunded (VOID) questions count for nothing either way. A practice
 * question (only one side called, every stake returned) scores points but no money.
 */
export interface ScoreMarket {
  id: string;
  outcome: 'yes' | 'no' | 'void' | null;
  closedAt: number | null;
  /** Only one side called it: stakes were returned, and the call scores points only. */
  practice?: boolean;
  stakes: { who: string; side: 'yes' | 'no'; usdc: number }[];
  trades: { who: string; direction: string; usdc: number; received: number }[];
  payouts: { who: string; usdc: number }[];
}

export interface Score {
  key: string;
  points: number;
  calls: number;
  wins: number;
  contrarianWins: number;
  hitRate: number;
  net: number;
  streak: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function scoreboard(markets: ScoreMarket[], skip: (key: string) => boolean = () => false): Score[] {
  const scores = new Map<string, Score & { history: boolean[] }>();
  const get = (key: string) => {
    let s = scores.get(key);
    if (!s) scores.set(key, (s = { key, points: 0, calls: 0, wins: 0, contrarianWins: 0, hitRate: 0, net: 0, streak: 0, history: [] }));
    return s;
  };
  const settled = markets.filter((m) => m.outcome === 'yes' || m.outcome === 'no').sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0));
  for (const m of settled) {
    const total = { yes: 0, no: 0 };
    for (const s of m.stakes) total[s.side] += s.usdc;
    const sides = new Map<string, 'yes' | 'no'>();
    for (const s of m.stakes) sides.set(s.who, s.side);
    for (const [who, side] of sides) {
      if (skip(who)) continue;
      const s = get(who), right = side === m.outcome;
      const contrarian = total[side] < total[side === 'yes' ? 'no' : 'yes'];
      s.calls++;
      s.history.push(right);
      if (right) { s.wins++; s.points += contrarian ? 2 : 1; if (contrarian) s.contrarianWins++; }
    }
    if (m.practice) continue;
    const flows = new Map<string, number>();
    const add = (who: string, usdc: number) => flows.set(who, (flows.get(who) ?? 0) + usdc);
    for (const s of m.stakes) add(s.who, -s.usdc);
    for (const t of m.trades) add(t.who, t.direction.startsWith('usdcTo') ? -t.usdc : t.received);
    for (const p of m.payouts) add(p.who, p.usdc);
    for (const [who, n] of flows) if (!skip(who)) get(who).net += n;
  }
  return [...scores.values()]
    .map(({ history, ...s }) => {
      let streak = 0;
      for (let i = history.length - 1; i >= 0 && history[i]; i--) streak++;
      return { ...s, streak, net: round2(s.net), hitRate: s.calls ? Math.round((s.wins / s.calls) * 100) : 0 };
    })
    .filter((s) => s.calls > 0 || s.net !== 0)
    .sort((a, b) => b.points - a.points || b.net - a.net || b.hitRate - a.hitRate);
}
