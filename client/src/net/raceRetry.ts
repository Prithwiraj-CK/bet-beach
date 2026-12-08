/** A check or two can fail (the share link's tunnel reconnecting, a busy devnet) while a race carries on, so what is on show stays this long. */
export const RACE_GRACE_MS = 30_000;

/** What to do after a check of the pool race failed: whether to keep what is on show, and how soon to ask again. */
export function afterFailedCheck(sinceAnswerMs: number, watching: boolean) {
  const keep = sinceAnswerMs < RACE_GRACE_MS;
  return { keep, retryMs: keep ? 2000 : watching ? 10_000 : 60_000 };
}
