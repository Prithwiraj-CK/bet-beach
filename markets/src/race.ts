import { createHash, randomBytes } from 'node:crypto';
import { POOL_RACE, RACE_SAMPLE_MS, RACE_SWIMMERS, raceSwimmer, type RaceSwimmer } from '../../shared/src/race.js';
import type { Outcome, Phase } from './logic.js';

/**
 * How a pool race is run. The result comes only from the two swimmers' public form and a random
 * 32-byte seed. The seed's fingerprint (its SHA-256) is written into the on-chain market name before
 * anyone can bet, and the seed itself is published after the finish, so anyone can re-run the race
 * and see that the result was fixed before the first bet and never changed.
 */
export const RACE = {
  bettingMinutes: 1.5, tradingMinutes: 6, startBeforeCloseMs: 35_000,
  /** New races stop this long after the last person left the pool, or when the resort wallet runs this low. */
  idleMinutes: 10, minBuilderSol: 0.3,
  /** A finished race stays up this long once its bets are paid, so players see who won and what landed. A slow payout cannot hold the pool past the second figure. */
  showResultMs: 20_000, maxResultMs: 90_000,
} as const;
const STEP = RACE_SAMPLE_MS / 1000;

export interface RaceSpec {
  /** Swimmer ids: lane A is the market's YES, lane B its NO. */
  a: string;
  b: string;
  seed: string;
  commit: string;
  /** Chance lane A wins, from form alone, in percent. */
  formA: number;
  /**
   * The public drand round that finishes the seed. It is published only when the race starts, so nobody,
   * the server included, can know the winner while bets are open. Races without a round (older ones)
   * run from `seed` alone.
   */
  round?: number;
  /** That round's public randomness (hex), once it exists. */
  beacon?: string;
  /** True when the beacon could not be fetched and the race ran from the server's seed alone (test money only). */
  fallback?: boolean;
}

/** drand "quicknet": a public random number every 3 seconds that nobody can predict or change. */
export const DRAND = {
  chain: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  genesis: 1692803367, period: 3,
  relays: ['https://api.drand.sh', 'https://drand.cloudflare.com'],
} as const;
/** The round published at or just after `ms`. */
export const drandRound = (ms: number) => Math.max(1, Math.ceil((ms / 1000 - DRAND.genesis) / DRAND.period) + 1);
/** When `round` is published. */
export const drandTime = (round: number) => (DRAND.genesis + (round - 1) * DRAND.period) * 1000;

/** Marker for a race that went ahead from the server's seed alone because drand did not answer. */
export const NO_BEACON = 'none';

/**
 * The seed that decides the race: the server's secret seed (fingerprinted before betting) mixed with the
 * public beacon (unknown until the race starts). Null while the beacon is still to come.
 */
export function raceSeed(spec: Pick<RaceSpec, 'seed' | 'round' | 'beacon'>): string | null {
  if (spec.round === undefined) return spec.seed;
  if (!spec.beacon) return null;
  return createHash('sha256').update(spec.seed + ':' + spec.beacon).digest('hex');
}

/** The finished race of a spec, or null while its beacon is missing. */
export function specRun(spec: RaceSpec): RaceRun | null {
  const seed = raceSeed(spec);
  return seed === null ? null : runRace(spec.a, spec.b, seed);
}

/**
 * Asks two independent drand relays for a round and accepts it only when both agree. Anything else
 * (an error, a missing round, a mismatch) is "not yet": the caller tries again.
 */
export async function fetchBeacon(round: number, fetcher: typeof fetch = fetch): Promise<string | null> {
  const ask = async (relay: string) => {
    const res = await fetcher(`${relay}/${DRAND.chain}/public/${round}`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const body: any = await res.json();
    return body?.round === round && typeof body.randomness === 'string' && /^[0-9a-f]{64}$/.test(body.randomness) ? body.randomness as string : null;
  };
  const answers = await Promise.all(DRAND.relays.map((r) => ask(r).catch(() => null)));
  return answers.every((a) => a !== null && a === answers[0]) ? answers[0] : null;
}

export interface RaceRun {
  /** Metres covered at every sample, per lane. */
  tracks: [number[], number[]];
  /** Seconds each swimmer took. */
  times: [number, number];
  winner: 'yes' | 'no';
}

export const fingerprint = (seed: string) => createHash('sha256').update(seed).digest('hex').slice(0, 8);

/** A small seeded generator (sfc32), keyed from the whole seed through SHA-256. */
function generator(key: string): () => number {
  const h = createHash('sha256').update(key).digest();
  let a = h.readUInt32LE(0), b = h.readUInt32LE(4), c = h.readUInt32LE(8), d = h.readUInt32LE(12);
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 12; i++) next();
  return next;
}

/** One swimmer's race, in metres per sample, until they touch the wall. */
function swim(s: RaceSwimmer, random: () => number): { track: number[]; time: number } {
  const track = [0];
  // A good or bad day, and a rhythm that drifts: this is what makes an underdog possible.
  const day = 1 + (random() - 0.5) * 0.09;
  let rhythm = 0, metres = 0, t = 0;
  while (metres < POOL_RACE.distance) {
    const done = metres / POOL_RACE.distance;
    rhythm = rhythm * 0.9 + (random() - 0.5) * 0.07;
    const base = 1.02 + s.speed * 0.021;
    const tired = 1 - Math.max(0, done - 0.4) * (10 - s.stamina) * 0.026;
    const sprint = done > 0.75 ? 1 + s.kick * 0.009 : 1;
    // Never faster than 1.38 m/s: the quickest possible race outlasts the market's close.
    const speed = Math.max(0.8, Math.min(1.38, base * day * tired * sprint * (1 + rhythm)));
    const next = metres + speed * STEP;
    if (next >= POOL_RACE.distance) { t += (POOL_RACE.distance - metres) / speed; metres = POOL_RACE.distance; }
    else { metres = next; t += STEP; }
    track.push(Math.round(metres * 100) / 100);
  }
  return { track, time: Math.round(t * 1000) / 1000 };
}

export function runRace(a: string, b: string, seed: string): RaceRun {
  const one = swim(raceSwimmer(a), generator(seed + ':a:' + a)), two = swim(raceSwimmer(b), generator(seed + ':b:' + b));
  // Times are to the millisecond; a dead heat goes to the seed, not to a lane.
  const aWins = one.time !== two.time ? one.time < two.time : generator(seed + ':tie')() < 0.5;
  return { tracks: [one.track, two.track], times: [one.time, two.time], winner: aWins ? 'yes' : 'no' };
}

const odds = new Map<string, number>();
/** Lane A's chance from form alone: the same race run 2,000 times with throwaway seeds. */
export function formChance(a: string, b: string): number {
  const key = a + '|' + b;
  let hit = odds.get(key);
  if (hit === undefined) {
    let wins = 0;
    for (let i = 0; i < 2000; i++) if (runRace(a, b, 'form-' + i).winner === 'yes') wins++;
    odds.set(key, (hit = Math.round(wins / 20)));
  }
  return hit;
}

/** Two swimmers who are worth betting on: neither starts with less than a 1 in 5 chance. */
export function drawRace(random: () => number = Math.random, seed = randomBytes(32).toString('hex')): RaceSpec {
  const pairs: [string, string][] = [];
  for (const x of RACE_SWIMMERS) for (const y of RACE_SWIMMERS) if (x.id !== y.id) { const p = formChance(x.id, y.id); if (p >= 20 && p <= 80) pairs.push([x.id, y.id]); }
  const [a, b] = pairs[Math.floor(random() * pairs.length) % pairs.length];
  return { a, b, seed, commit: fingerprint(seed), formA: formChance(a, b) };
}

export const raceQuestion = (r: RaceSpec) => `Pool race #${r.commit}: will ${raceSwimmer(r.a).name} beat ${raceSwimmer(r.b).name}?`;

/** Whether the pool still belongs to its last race (`over` is when both swimmers have finished), so the next one has to wait. */
export function poolTaken(last: { phase: Phase; outcome: Outcome | null; closedAt: number | null }, over: number, now: number) {
  // A race that was called off has nothing to show.
  if (last.phase === 'refunding' || last.outcome === 'void') return false;
  if (now < over) return last.phase !== 'closed';
  return now < Math.min(over + RACE.maxResultMs, (last.closedAt ?? Infinity) + RACE.showResultMs);
}

export const raceStart = (marketEnd: number) => marketEnd - RACE.startBeforeCloseMs;
/** When the slower swimmer has touched the wall. */
export const raceOver = (marketEnd: number, run: RaceRun) => raceStart(marketEnd) + Math.ceil(Math.max(...run.times) * 1000);

/** What may be shown at `now`: nothing from the future, and the seed only once both have finished. */
export function raceView(spec: RaceSpec, marketEnd: number, now: number) {
  const run = specRun(spec);
  const startAt = raceStart(marketEnd);
  // Until the beacon arrives nothing about the result exists, so only the start line is shown.
  if (!run) return { a: spec.a, b: spec.b, commit: spec.commit, formA: spec.formA, startAt, round: spec.round ?? null, beacon: null, tracks: [[0], [0]] as [number[], number[]], times: [null, null] as [number | null, number | null], winner: null, seed: null, over: false };
  const elapsed = now - startAt;
  const upTo = elapsed < 0 ? 1 : Math.floor(elapsed / RACE_SAMPLE_MS) + 1;
  const over = now >= raceOver(marketEnd, run);
  const finish = (i: 0 | 1) => (elapsed >= run.times[i] * 1000 ? run.times[i] : null);
  const first = run.winner === 'yes' ? 0 : 1;
  return {
    a: spec.a, b: spec.b, commit: spec.commit, formA: spec.formA, startAt,
    round: spec.round ?? null, beacon: over && spec.beacon && spec.beacon !== NO_BEACON ? spec.beacon : null,
    tracks: [run.tracks[0].slice(0, upTo), run.tracks[1].slice(0, upTo)] as [number[], number[]],
    times: [finish(0), finish(1)] as [number | null, number | null],
    winner: finish(first) === null ? null : run.winner,
    seed: over ? spec.seed : null,
    over,
  };
}
