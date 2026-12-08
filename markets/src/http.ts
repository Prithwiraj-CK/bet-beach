import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { RuleError } from './logic.js';
import { MarketsError, type MarketsService } from './service.js';

/** Resolves a Nakama session token to the game account, by asking the game server. */
export type Authenticate = (bearer: string) => Promise<{ userId: string; username?: string } | null>;

export function nakamaAuthenticator(nakamaUrls: string): Authenticate {
  const urls = nakamaUrls.split(',').map((u) => u.trim()).filter(Boolean);
  const cache = new Map<string, { userId: string; username?: string; until: number }>();
  return async (bearer) => {
    if (!/^[A-Za-z0-9_\-.]{20,4096}$/.test(bearer)) return null;
    const key = createHash('sha256').update(bearer).digest('hex');
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit;
    for (const url of urls) {
      const res = await fetch(new URL('/v2/account', url), { headers: { authorization: 'Bearer ' + bearer }, signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (!res?.ok) continue;
      const body: any = await res.json().catch(() => null);
      const userId = body?.user?.id;
      if (typeof userId !== 'string' || !userId) continue;
      const entry = { userId, username: typeof body?.user?.username === 'string' ? body.user.username : undefined, until: Date.now() + 30_000 };
      if (cache.size > 10_000) cache.clear();
      cache.set(key, entry);
      return entry;
    }
    return null;
  };
}

type Handler = (key: string, body: any, url: URL) => unknown;

export function routes(s: MarketsService): Record<string, Handler> {
  return {
    'GET /markets/list': (k, _b, url) => s.list(k, url.searchParams.get('arena') === '1'),
    'GET /markets/price': (_k, _b, url) => s.livePrice(url.searchParams.get('symbol')),
    'GET /markets/leaderboard': () => s.leaderboard(),
    // The pool race has its own path, so it stays on this devnet service whatever serves the hall.
    'GET /race/now': (k, _b, url) => s.race(k, url.searchParams.get('watch') === '1'),
    'POST /race/stake': (k, b) => s.raceStake(k, b),
    'POST /race/trade': (k, b) => s.raceTrade(k, b),
    'GET /markets/wallet': (k) => s.wallet_(k),
    'GET /markets/positions': (k) => s.positions(k),
    'GET /markets/feed': (_k, _b, url) => s.feed(Number(url.searchParams.get('after') ?? 0) || 0),
    'POST /markets/faucet': (k) => s.faucet(k),
    'POST /markets/create': (k, b) => s.create(k, b),
    'POST /markets/stake': (k, b) => s.stake(k, b),
    'POST /markets/trade': (k, b) => s.trade(k, b),
    'GET /markets/bookie': (k) => s.bookie(k),
    'POST /markets/bookie/deposit': (k, b) => s.bookieDeposit(k, b),
    'POST /markets/bookie/withdraw': (k, b) => s.bookieWithdraw(k, b),
    'POST /markets/report': (k, b) => s.report(k, b),
    'POST /markets/dispute': (k, b) => s.disputeResult(k, b),
    'POST /markets/vote': (k, b) => s.vote(k, b),
  };
}

export function createMarketsServer(service: MarketsService, authenticate: Authenticate): Server {
  const table = routes(service);
  return createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://local');
      // Public, read-only: the numbers page, the leaderboard and link previews for shared questions.
      if (req.method === 'GET' && url.pathname === '/markets/stats') return send(200, service.stats());
      if (req.method === 'GET' && url.pathname === '/markets/public-leaderboard') return send(200, service.leaderboard(20));
      const share = req.method === 'GET' && url.pathname.match(/^\/markets\/share\/([A-Za-z0-9_-]{4,40})$/);
      if (share) {
        const html = await service.sharePage(share[1]);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=30', 'x-content-type-options': 'nosniff' });
        return res.end(html);
      }
      const handler = table[`${req.method} ${url.pathname}`];
      if (!handler) return send(404, { error: 'Not found.' });
      if (req.method === 'POST' && !String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(415, { error: 'JSON only.' });
      const auth = String(req.headers.authorization ?? '');
      const who = auth.startsWith('Bearer ') ? await authenticate(auth.slice(7)) : null;
      if (!who) return send(401, { error: 'Sign in to the game again.' });
      const key = 'game:' + who.userId;
      service.seen(key, who.username ?? 'player');
      // Reads (the pool every second, the arena's screens) have a roomier allowance than actions.
      service.limit(key, url.pathname.startsWith('/race/') || req.method !== 'POST' ? 'read' : 'request');
      let body: unknown;
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > 8_192) return send(413, { error: 'Request too large.' });
          chunks.push(c as Buffer);
        }
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { return send(400, { error: 'Bad JSON.' }); }
      }
      send(200, await handler(key, body, url));
    } catch (e) {
      if (e instanceof MarketsError || e instanceof RuleError) return send(400, { error: e.message });
      console.warn('[markets] request failed:', (e as Error).message?.slice(0, 300));
      send(500, { error: friendly(e as Error) });
    }
  });
}

/** Chain errors are long and technical; players get one plain line. */
export function friendly(e: Error): string {
  const m = String(e?.message ?? '');
  if (/429|Too Many Requests/i.test(m)) return 'Solana devnet is busy. Try again in a few seconds.';
  if (/insufficient|0x1\b/i.test(m)) return 'Not enough test funds for that. Use the faucet.';
  if (/SlippageExceeded|6007/.test(m)) return 'The price moved. Try again.';
  if (/blockhash|timeout|timed out/i.test(m)) return 'Solana took too long to answer. Check again in a moment before retrying.';
  return 'That did not go through on Solana. Try again shortly.';
}
