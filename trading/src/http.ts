import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {MarketsError,RuleError} from '../../markets/src/service.js';
import { TradingError, type TradingService } from './service.js';
import { isGuestName } from '../../shared/src/signIn.js';

/** Who is asking: resolves a Nakama session token to the game account, by asking Nakama itself. */
export type Authenticate = (bearer: string) => Promise<{ userId: string; username?: string } | null>;

/**
 * `nakamaUrls`: one address, or several separated by commas (for example the local game server and
 * the one a share link uses). A session is accepted when any of them recognises it.
 */
export function nakamaAuthenticator(nakamaUrls: string): Authenticate {
  const urls = nakamaUrls.split(',').map((u) => u.trim()).filter(Boolean);
  const cache = new Map<string, { userId: string; username?: string; until: number }>();
  return async (bearer) => {
    if (!/^[A-Za-z0-9_\-.]{20,4096}$/.test(bearer)) return null;
    const key = createHash('sha256').update(bearer).digest('hex');
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return { userId: hit.userId, username: hit.username };
    for (const url of urls) {
      const res = await fetch(new URL('/v2/account', url), { headers: { authorization: 'Bearer ' + bearer }, signal: AbortSignal.timeout(5000) }).catch(() => null);
      if (!res?.ok) continue;
      const body: any = await res.json().catch(() => null);
      const userId = body?.user?.id;
      if (typeof userId !== 'string' || !userId) continue;
      const username = typeof body?.user?.username === 'string' ? body.user.username : undefined;
      if (cache.size > 10_000) cache.clear();
      cache.set(key, { userId, username, until: Date.now() + 30_000 });
      return { userId, username };
    }
    return null;
  };
}

type Handler = (userId: string, body: any) => unknown | Promise<unknown>;

export function routes(s: TradingService): Record<string, Handler> {
  return {
    'GET /trading/status': (u) => s.status(u),
    'GET /trading/wallet': (u) => s.wallet(u),
    'POST /trading/link': (u, b) => s.link(u, b?.privyToken),
    'POST /trading/acknowledge': (u, b) => s.acknowledge(u, b ?? {}),
    'POST /trading/referrer': (u, b) => s.setReferrer(u, b?.code),
    'POST /trading/withdraw-address': (u, b) => s.setWithdrawAddress(u, b ?? {}),
    'POST /trading/quote': (u, b) => s.quote(u, b),
    'POST /trading/confirm': (u, b) => s.confirm(u, b ?? {}),
    // Prediction Hall
    'POST /trading/predict/markets': (_u, b) => s.predictMarkets(b?.category),
    'GET /trading/predict/forecast': () => s.forecast(),
    // Watch-party questions (demo money only)
    'GET /trading/watch': (u) => s.watch.view(u),
    'POST /trading/watch/buy': (u, b) => s.watch.buy(u, b ?? {}),
    'POST /trading/watch/sell': (u, b) => s.watch.sell(u, b ?? {}),
    'POST /trading/watch/open': (u, b) => s.watch.open(u, b ?? {}),
    'POST /trading/watch/resolve': (u, b) => s.watch.resolve(u, b ?? {}),
    'POST /trading/predict/chart': (_u, b) => s.predictChart(b ?? {}),
    'POST /trading/predict/book': (_u, b) => s.predictBook(b?.marketId),
    'POST /trading/predict/check': (u, b) => s.predictCheck(u, b ?? {}),
    'GET /trading/predict/positions': (u) => s.predictPositions(u),
    'GET /trading/tv/predict': () => s.predictScreens(),
    // Perps Arena
    'GET /trading/perps/markets': () => s.perpsMarkets(),
    'GET /trading/perps/positions': (u) => s.perpsPositions(u),
    'GET /trading/predict/closed': (u) => s.predictClosed(u),
    'GET /trading/perps/closed': (u) => s.perpsClosed(u),
    'GET /trading/tv/perps': () => s.perpsScreens(),
    // Demo accounts: play money at live prices. No wallet, no signing.
    'GET /trading/demo/account': (u) => s.demo.account(u),
    'POST /trading/demo/reset': (u) => s.demo.reset(u),
    'POST /trading/demo/quote': (u, b) => s.demo.quote(u, b),
    'POST /trading/demo/confirm': (u, b) => s.demo.confirm(u, b ?? {}),
    'GET /trading/demo/predict/positions': (u) => s.demo.predictPositions(u),
    'GET /trading/demo/perps/positions': (u) => s.demo.perpsPositions(u),
    'GET /trading/demo/predict/closed': (u) => s.demo.closed(u, 'predict'),
    'GET /trading/demo/perps/closed': (u) => s.demo.closed(u, 'perps'),
    'GET /trading/demo/trend': (u) => s.demo.trendView(u),
    'POST /trading/demo/trend': (u, b) => s.demo.trendSet(u, b ?? {}),
    // The real-money Trend bot: every route answers 404 until the owner switches it on.
    'GET /trading/trend': (u) => s.trendReal.status(u),
    'POST /trading/trend/enable': (u, b) => s.trendReal.enable(u, b ?? {}),
    'POST /trading/trend/disable': (u) => s.trendReal.disable(u),
    // Both halls
    'POST /trading/tv/present': (u, b) => s.tvPresent(u, b ?? {}),
    'POST /trading/tv/leave': (u) => s.tvLeave(u),
    'POST /trading/tv/share': (u, b) => s.setTvShare(u, b?.on),
  };
}

async function readBody(req: IncomingMessage): Promise<{ body: unknown } | { status: number; error: string }> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 16_384) return { status: 413, error: 'Request too large.' };
    chunks.push(c as Buffer);
  }
  try {
    return { body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') };
  } catch {
    return { status: 400, error: 'Bad JSON.' };
  }
}

export function createTradingServer(service: TradingService, authenticate: Authenticate, marketRoutes: Record<string,(key:string,body:any,url:URL)=>unknown> = {}): Server {
  const table = routes(service);
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://local');
      const marketHandler=marketRoutes[`${req.method} ${url.pathname}`];
      const handler = table[`${req.method} ${url.pathname}`] ?? marketHandler;
      // The one request made before there is a game account: it has a Privy login instead of a session.
      const signingIn = url.pathname === '/trading/sign-in';
      if (!handler && !signingIn) return send(404, { error: 'Not found.' });
      if (req.method === 'POST' && !String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(415, { error: 'JSON only.' });
      if (signingIn) {
        if (req.method === 'GET') return send(200, service.signInOffer());
        if (req.method !== 'POST') return send(404, { error: 'Not found.' });
        const read = await readBody(req);
        return 'error' in read ? send(read.status, { error: read.error }) : send(200, await service.signIn((read.body as any)?.privyToken));
      }
      const auth = String(req.headers.authorization ?? '');
      const who = auth.startsWith('Bearer ') ? await authenticate(auth.slice(7)) : null;
      if (!who) return send(401, { error: 'Sign in to the game again.' });
      const userId = who.userId;
      // Judge-mode guests play with test money only: no wallet to attach, and nothing on the real-money markets. Reads are
      // refused too: looking at the real pool race is what keeps the next one opening from the resort's wallet.
      if (isGuestName(who.username) && (Object.hasOwn(marketRoutes, `${req.method} ${url.pathname}`) || (req.method === 'POST' && url.pathname === '/trading/link')))
        return send(403, { error: 'Guest accounts play with test money only. Sign in with your email to use a real wallet.' });
      service.seen(userId, who.username);
      service.limit(userId, 'request');
      let body: unknown = undefined;
      if (req.method === 'POST') {
        const read = await readBody(req);
        if ('error' in read) return send(read.status, { error: read.error });
        body = read.body;
      }
      send(200, marketHandler ? await marketHandler('game:'+userId,body,url) : await handler(userId, body));
    } catch (e) {
      if (e instanceof MarketsError || e instanceof RuleError) return send(400,{error:e.message});
      if (e instanceof TradingError) return send(e.status, { error: e.message });
      const name = (e as Error)?.name;
      if (name === 'PrivyError' || name === 'JupiterError' || name === 'ChainError') return send(502, { error: (e as Error).message });
      if (name === 'SigningRefused') {
        console.error('[trading] refused to sign:', (e as Error).message.slice(0, 500));
        return send(502, { error: 'The server refused to build this transaction because it failed a safety check. Nothing was signed.' });
      }
      // Only the error type: messages from RPC or SDK code could carry an API key from a URL.
      console.error('[trading] unexpected error:', (e as Error)?.name ?? typeof e);
      send(500, { error: 'Something went wrong on the server.' });
    }
  });
}
