/** Match the browser's bounded catch-up instead of flooding input after a paused timer. */
export function nextLoadTick(previous: number, now: number, interval: number) {
  const next = previous + interval;
  const late = Math.max(0, now - next);
  return late >= interval * 2
    ? { deadline: now + interval, skipped: Math.floor(late / interval), late }
    : { deadline: next, skipped: 0, late };
}
