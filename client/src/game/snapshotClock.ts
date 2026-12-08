/**
 * Where a server snapshot belongs on the timeline other players are drawn from.
 * Arrival times wobble, and bunch up, far more than the server's tick does, so
 * players timed by arrival keep speeding up, pausing and jumping. Keep the tick
 * spacing and drift gently towards arrival instead.
 */
import { TICK_RATE } from '@afterlife/shared';

/** Further than this from where the tick says it should be (ms) and the old spacing is stale. */
const RESYNC = 200;
const PULL = 0.1;
const LEAD = 50;

export function snapshotClock(): (tick: number, now: number) => number {
  let last: { t: number; tick: number } | undefined;
  return (tick, now) => {
    let t = now;
    if (last) {
      const due = last.t + (tick - last.tick) * 1000 / TICK_RATE;
      if (Math.abs(now - due) < RESYNC) t = due + (now - due) * PULL;
      t = Math.max(last.t, Math.min(t, now + LEAD));
    }
    last = { t, tick };
    return t;
  };
}
