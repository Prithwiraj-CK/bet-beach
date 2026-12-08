/**
 * The big screens in the Prediction Hall and the Perps Arena. Everyone in a hall sees what the
 * player at a desk is doing and the latest confirmed trades there.
 *
 * Every line on the screen is written here from the server's own data (market names from Jupiter's
 * list, quote descriptions the server built, confirmed transactions), never from text a player
 * typed. Players appear by their game name only: no wallet address, balance or withdrawal is shown.
 */
export type Hall = 'predict' | 'perps';
export type TvView = 'markets' | 'forecast' | 'trade' | 'bets' | 'quote' | 'positions' | 'wallet' | 'referral' | 'closed';

export interface TvPresenter {
  name: string;
  /** One sentence, for example "is browsing the markets". */
  line: string;
  /** A second line for quotes: the exact fee about to be paid. */
  detail?: string;
  at: number;
}

/** The four trading TVs in each hall. Each serves one player at a time. */
export const TV_STATIONS = ['tv1', 'tv2', 'tv3', 'tv4'] as const;
export type TvStation = (typeof TV_STATIONS)[number];
export const tvStation = (v: unknown): TvStation | undefined => TV_STATIONS.find((s) => s === v);

/** What a screen shows while someone has it. A player who turned sharing off appears only as `private`. */
export type TvStationUse = { private: true } | { private?: false; name: string; line: string; detail?: string };

export interface TvEvent {
  name: string;
  /** "opened a 5× SOL long" */
  line: string;
  at: number;
  signature?: string;
}

export const TV_PRESENTER_MS = 30_000;
const MAX_EVENTS = 8;

export class TradingTV {
  private presenters = new Map<string, TvPresenter>();
  private events: TvEvent[] = [];
  /** Who has each screen. The first player there keeps it until they leave or stop reporting. */
  private held = new Map<TvStation, { userId: string; at: number; hidden: boolean }>();

  /** False (and nothing shown) when the screen is held by somebody else, e.g. two players pressing at the same moment. */
  present(userId: string, p: TvPresenter, station?: TvStation): boolean {
    if (station && !this.claim(userId, station, p.at, false)) return false;
    this.presenters.set(userId, p);
    if (this.presenters.size > 500) this.prune(p.at);
    return true;
  }

  /** Takes or keeps a screen for this player. False when somebody else has it. */
  claim(userId: string, station: TvStation, at: number, hidden: boolean): boolean {
    this.prune(at);
    const holder = this.held.get(station);
    if (holder && holder.userId !== userId) return false;
    // One screen per player: moving to another frees the first.
    for (const [key, value] of this.held) if (value.userId === userId && key !== station) this.held.delete(key);
    this.held.set(station, { userId, at, hidden });
    return true;
  }

  leave(userId: string): void {
    this.presenters.delete(userId);
    for (const [key, value] of this.held) if (value.userId === userId) this.held.delete(key);
  }

  /** Stops showing what a player does, without freeing their screen. */
  hide(userId: string): void {
    this.presenters.delete(userId);
    for (const value of this.held.values()) if (value.userId === userId) value.hidden = true;
  }

  event(e: TvEvent): void {
    this.events.unshift(e);
    this.events.length = Math.min(this.events.length, MAX_EVENTS);
  }

  /** The most recent active presenter (others are listed as also at the desk) and the latest trades. */
  snapshot(now: number) {
    this.prune(now);
    const active = [...this.presenters.values()].sort((a, b) => b.at - a.at);
    const stations: Partial<Record<TvStation, TvStationUse>> = {};
    for (const [station, holder] of this.held) {
      const shown = holder.hidden ? undefined : this.presenters.get(holder.userId);
      stations[station] = shown ? { name: shown.name, line: shown.line, detail: shown.detail } : { private: true };
    }
    return { presenter: active[0] ?? null, alsoAtDesk: active.slice(1, 4).map((p) => p.name), events: this.events.slice(), stations };
  }

  private prune(now: number) {
    for (const [k, v] of this.presenters) if (now - v.at > TV_PRESENTER_MS) this.presenters.delete(k);
    for (const [k, v] of this.held) if (now - v.at > TV_PRESENTER_MS) this.held.delete(k);
  }
}

/** Game names are already limited by Nakama; this keeps the screen tidy whatever they contain. */
export function tvName(username: string | undefined): string {
  const clean = String(username ?? '').replace(/[^\p{L}\p{N}_ .-]/gu, '').trim().slice(0, 16);
  return clean || 'A player';
}
