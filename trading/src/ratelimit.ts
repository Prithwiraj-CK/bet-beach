/** Sliding-window limits per player and per kind of request, kept in memory. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private readonly now: () => number = Date.now) {}

  /** Records a hit and returns true when it is within `limit` per `windowMs`. */
  allow(key: string, limit: number, windowMs = 60_000): boolean {
    const t = this.now();
    const list = (this.hits.get(key) ?? []).filter((x) => x > t - windowMs);
    if (list.length >= limit) {
      this.hits.set(key, list);
      return false;
    }
    list.push(t);
    this.hits.set(key, list);
    if (this.hits.size > 50_000) this.prune(t - windowMs);
    return true;
  }

  private prune(before: number) {
    for (const [k, v] of this.hits) if (!v.some((x) => x > before)) this.hits.delete(k);
  }
}
