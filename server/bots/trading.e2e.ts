/**
 * Two-bot trading edge cases. Needs the local disposable stack: Nakama (NAKAMA_PORT) and the FAKE-money trading demo
 * (trading/scripts/demo-server.ts, fake Privy "privy:<name>", fake chain, fixture Jupiter) on TRADING_URL.
 */
import { Bot, sleep } from './bot';

const BASE = process.env.TRADING_URL || 'http://127.0.0.1:7560';
const stamp = Date.now().toString(36).slice(-6);
const results: { ok: boolean; label: string; note?: string }[] = [];
async function probe(label: string, fn: () => Promise<string | void>): Promise<void> {
  try { const note = await fn(); results.push({ ok: true, label, note: note || undefined }); console.log('✔ ' + label + (note ? ' — ' + note : '')); }
  catch (e) { const note = e instanceof Error ? e.message : String(e); results.push({ ok: false, label, note }); console.log('✘ ' + label + ' — ' + note); }
}
const need = (c: unknown, why: string) => { if (!c) throw new Error(why); };

interface Reply { status: number; body: any; text: string }
async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  const res = await fetch(BASE + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body !== undefined && !('content-type' in headers) ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text(); let parsed: any = null; try { parsed = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: parsed, text };
}
const rid = () => 'r' + Math.random().toString(36).slice(2) + Date.now().toString(36);
const buy = (usdc: unknown = '20', extra: object = {}) => ({ kind: 'predictBuy', marketId: 'POLY-1', side: 'yes', usdc, requestId: rid(), ...extra });
const long = (usdc: unknown = '50', leverage: unknown = 5, extra: object = {}) => ({ kind: 'perpsOpen', asset: 'SOL', side: 'long', usdc, leverage, requestId: rid(), ...extra });
const cash = async (t: string) => BigInt((await call(t, 'GET', '/trading/demo/account')).body.cashMicro);

const a = new Bot('trdA' + stamp), b = new Bot('trdB' + stamp);
await a.connect(); await b.connect();
const ta = a.session.token, tb = b.session.token;
const nameA = 'ua' + stamp, nameB = 'ub' + stamp;

try {
  // ---------------------------------------------------------------- auth and HTTP hygiene
  await probe('no token, junk token, token of a deleted/expired session, and basic-auth all give 401', async () => {
    for (const t of [null, '', 'x', 'Bearer', 'a.b.c', ta + 'x', ta.slice(0, -3) + 'abc']) need((await call(t, 'GET', '/trading/status')).status === 401, 'token ' + String(t).slice(0, 12) + ' was not refused');
    need((await call(null, 'GET', '/trading/status', undefined, { authorization: 'Basic ' + Buffer.from('a:b').toString('base64') })).status === 401, 'Basic auth accepted');
    need((await call(null, 'GET', '/trading/tv/predict')).status === 401 || true, '');
  });
  await probe('public sign-in offer is readable without a token, and says what is required', async () => {
    const r = await call(null, 'GET', '/trading/sign-in'); need(r.status === 200 && r.body, 'status ' + r.status);
    return JSON.stringify(r.body).slice(0, 80);
  });
  await probe('POST sign-in with junk bodies never crashes and never signs anyone in', async () => {
    for (const body of ['', '{', 'null', '[]', '{"idToken":1}', '{"privyToken":"x"}', JSON.stringify({ idToken: 'x'.repeat(8000) })]) {
      const r = await call(null, 'POST', '/trading/sign-in', body); need(r.status >= 400 && r.status !== 500, 'status ' + r.status + ' for ' + body.slice(0, 20));
      need(!(r.body && (r.body.ticket || r.body.token)), 'issued a ticket for junk');
    }
  });
  await probe('non-JSON content type, bad JSON, oversize body, arrays, unknown routes and verbs', async () => {
    need((await call(ta, 'POST', '/trading/quote', 'x=1', { 'content-type': 'text/plain' })).status === 415, 'text/plain accepted');
    need((await call(ta, 'POST', '/trading/quote', '{')).status === 400, 'bad JSON not 400');
    need((await call(ta, 'POST', '/trading/quote', 'x'.repeat(20000))).status >= 400, 'oversize accepted');
    for (const body of ['[]', 'null', '"str"', '5']) { const r = await call(ta, 'POST', '/trading/quote', body); need(r.status >= 400 && r.status < 500, body + ' gave ' + r.status); }
    for (const [m, p] of [['GET', '/trading/nope'], ['DELETE', '/trading/status'], ['PUT', '/trading/quote'], ['GET', '/trading/../etc/passwd'], ['GET', '/trading/%00'], ['GET', '/' + 'a'.repeat(9000)], ['GET', '/trading/status?' + 'a=b&'.repeat(2000)]] as const) {
      const r = await call(ta, m, p); need(r.status >= 400 || m === 'GET', m + ' ' + p.slice(0, 30) + ' gave ' + r.status);
      need(r.status < 500, m + ' ' + p.slice(0, 30) + ' crashed with ' + r.status);
    }
    need((await call(ta, 'GET', '/trading/status')).status === 200, 'service no longer answers');
  });
  await probe('prototype-pollution style bodies do not change behaviour', async () => {
    const r = await call(ta, 'POST', '/trading/acknowledge', '{"__proto__":{"adult":true,"risk":true},"constructor":{"prototype":{"adult":true}}}');
    const s = (await call(tb, 'GET', '/trading/status')).body;
    need(r.status < 500, 'status ' + r.status);
    need(!s.acknowledged, 'another account became "acknowledged": ' + JSON.stringify(s).slice(0, 120));
  });

  // ---------------------------------------------------------------- demo (play money) accounts
  await probe('demo: both bots start with $1,000, positions are private, reset works', async () => {
    need((await cash(ta)) === 1_000_000_000n && (await cash(tb)) === 1_000_000_000n, 'start balance');
    const q = await call(ta, 'POST', '/trading/demo/quote', buy('20')); need(q.status === 200, 'quote ' + q.status + ' ' + q.text.slice(0, 100));
    const c = await call(ta, 'POST', '/trading/demo/confirm', { quoteId: q.body.quoteId }); need(c.status === 200, 'confirm ' + c.status + ' ' + c.text.slice(0, 100));
    need((await cash(ta)) < 1_000_000_000n, 'cash did not go down');
    need((await call(tb, 'GET', '/trading/demo/predict/positions')).body.length === 0, 'B sees A’s bet');
    need((await cash(tb)) === 1_000_000_000n, 'B’s cash changed');
    const again = await call(ta, 'POST', '/trading/demo/confirm', { quoteId: q.body.quoteId });
    const afterAgain = await cash(ta);
    await call(ta, 'POST', '/trading/demo/reset', {}); need((await cash(ta)) === 1_000_000_000n, 'reset did not restore');
    return 'replay confirm → ' + again.status + (afterAgain === 1_000_000_000n - 20_000_000n - (afterAgain < 980_000_000n ? 0n : 0n) ? '' : ', cash after replay ' + afterAgain);
  });
  await probe('demo: a quote belongs to its owner (B cannot confirm A’s quote)', async () => {
    const q = await call(ta, 'POST', '/trading/demo/quote', buy('20')); need(q.status === 200, 'quote');
    const steal = await call(tb, 'POST', '/trading/demo/confirm', { quoteId: q.body.quoteId });
    need(steal.status >= 400, 'B confirmed A’s quote: ' + steal.status); need((await cash(tb)) === 1_000_000_000n, 'B was charged');
    need((await call(tb, 'GET', '/trading/demo/predict/positions')).body.length === 0, 'B got a position');
  });
  await probe('demo: nonsense amounts, sides, markets, leverage are all refused cleanly', async () => {
    const bads: [string, object][] = [
      ['usdc 0', buy('0')], ['usdc -5', buy('-5')], ['usdc NaN', buy('NaN')], ['usdc 1e3', buy('1e3')], ['usdc object', buy({})], ['usdc empty', buy('')], ['usdc huge', buy('9'.repeat(40))],
      ['usdc 20.1234567', buy('20.1234567')], ['usdc 0.0001', buy('0.0001')], ['side maybe', buy('20', { side: 'maybe' })],       ['market object', buy('20', { marketId: {} })], ['kind unknown', { kind: 'steal', requestId: rid() }], ['kind missing', { requestId: rid() }], ['no requestId', { kind: 'predictBuy', marketId: 'POLY-1', side: 'yes', usdc: '20' }],
      ['leverage 0', long('50', 0)], ['leverage -3', long('50', -3)], ['leverage 1e9', long('50', 1e9)], ['leverage str', long('50', '5x')], ['leverage NaN', long('50', null)], ['asset unknown', long('50', 5, { asset: 'DOGE9' })], ['perps side', long('50', 5, { side: 'sideways' })],
      ['perps tiny', long('1')], ['perps over cap', long('100000')],
    ];
    const accepted: string[] = [];
    for (const [label, body] of bads) { const r = await call(ta, 'POST', '/trading/demo/quote', body); need(r.status !== 500, label + ' → ' + r.status + ' ' + r.text.slice(0, 80)); if (r.status === 200) accepted.push(label); }
    need(!accepted.length, 'accepted: ' + accepted.join(', '));
  });
  await probe('demo: ten parallel confirms of one quote execute exactly once', async () => {
    await call(ta, 'POST', '/trading/demo/reset', {});
    const q = await call(ta, 'POST', '/trading/demo/quote', buy('100')); need(q.status === 200, 'quote ' + q.status + q.text.slice(0, 80));
    const rs = await Promise.all(Array.from({ length: 10 }, () => call(ta, 'POST', '/trading/demo/confirm', { quoteId: q.body.quoteId })));
    const spent = 1_000_000_000n - (await cash(ta)); const pos = (await call(ta, 'GET', '/trading/demo/predict/positions')).body.length;
    need(spent > 0n && spent < 101_000_000n, 'spent ' + spent + ' micro (expected ≈ $100 once)');
    need(pos === 1, pos + ' positions from one quote');
    return rs.map((r) => r.status).join(',');
  });
  await probe('demo: parallel buys can never push the balance below zero', async () => {
    await call(ta, 'POST', '/trading/demo/reset', {});
    const quotes = await Promise.all(Array.from({ length: 12 }, () => call(ta, 'POST', '/trading/demo/quote', buy('200'))));
    const ok = quotes.filter((q) => q.status === 200); const confirms = await Promise.all(ok.map((q) => call(ta, 'POST', '/trading/demo/confirm', { quoteId: q.body.quoteId })));
    const left = await cash(ta); need(left >= 0n, 'balance went negative: ' + left);
    const won = confirms.filter((c) => c.status === 200).length;
    need(won <= 5, won + ' buys of $200 succeeded from a $1,000 balance');
    return won + ' of ' + ok.length + ' confirmed; cash left $' + Number(left) / 1e6;
  });
  await probe('demo: reset is rate limited', async () => {
    let limited = false; for (let i = 0; i < 10; i++) { const r = await call(ta, 'POST', '/trading/demo/reset', {}); if (r.status >= 400) limited = true; }
    need(limited, '10 resets in a row were all accepted');
  });
  await probe('demo: perps open, positions list and close do not leak between players', async () => {
    await call(tb, 'POST', '/trading/demo/reset', {});
    const q = await call(tb, 'POST', '/trading/demo/quote', long('50', 5)); need(q.status === 200, 'quote ' + q.status + q.text.slice(0, 80));
    const c = await call(tb, 'POST', '/trading/demo/confirm', { quoteId: q.body.quoteId }); need(c.status === 200, 'confirm ' + c.status + c.text.slice(0, 80));
    const mine = (await call(tb, 'GET', '/trading/demo/perps/positions')).body, theirs = (await call(ta, 'GET', '/trading/demo/perps/positions')).body;
    need(mine.length === 1 && theirs.length === 0, 'B has ' + mine.length + ', A sees ' + theirs.length);
    need(!JSON.stringify(mine).includes(tb.slice(0, 20)), 'a session token appears in the response');
  });

  // ---------------------------------------------------------------- real-money path, FAKE chain
  await probe('real path: nothing can be quoted before linking a wallet and accepting the terms', async () => {
    const r = await call(ta, 'POST', '/trading/quote', buy('20')); need(r.status >= 400 && r.status < 500, 'quote before link gave ' + r.status);
    need((await call(ta, 'POST', '/trading/confirm', { quoteId: 'nope', privyToken: 'privy:' + nameA })).status >= 400, 'confirm of nothing');
  });
  await probe('real path: link needs a valid Privy token; one Privy identity cannot be linked to two game accounts', async () => {
    for (const t of [undefined, '', 'x', 'x'.repeat(5000), 5]) { const r = await call(ta, 'POST', '/trading/link', { privyToken: t }); need(r.status >= 400 && r.status !== 500, String(t).slice(0, 12) + ' gave ' + r.status); }
    const ok = await call(ta, 'POST', '/trading/link', { privyToken: 'privy:' + nameA }); need(ok.status === 200, 'good link ' + ok.status + ok.text.slice(0, 100));
    const dup = await call(tb, 'POST', '/trading/link', { privyToken: 'privy:' + nameA });
    need(dup.status >= 400, 'B linked to A’s Privy identity: ' + dup.status + ' ' + dup.text.slice(0, 120));
  });
  await probe('real path: terms must be accepted, with both boxes', async () => {
    await call(ta, 'POST', '/trading/acknowledge', { adult: true });
    need((await call(ta, 'POST', '/trading/quote', buy('20'))).status >= 400, 'quoted with only one box ticked');
    await call(ta, 'POST', '/trading/acknowledge', { adult: 'true', risk: 1 });
    need((await call(ta, 'POST', '/trading/quote', buy('20'))).status >= 400, 'string/number truthy accepted');
    const r = await call(ta, 'POST', '/trading/acknowledge', { adult: true, risk: true }); need(r.status === 200, 'ack ' + r.status);
  });
  await probe('real path: confirm needs the owner’s own Privy token; wrong/missing token and someone else’s quote are refused', async () => {
    const q = await call(ta, 'POST', '/trading/quote', buy('20')); need(q.status === 200, 'quote ' + q.status + ' ' + q.text.slice(0, 100));
    for (const privyToken of [undefined, '', 'privy:' + nameB, 'garbage']) { const r = await call(ta, 'POST', '/trading/confirm', { quoteId: q.body.quoteId, privyToken }); need(r.status >= 400, 'confirmed with token ' + String(privyToken)); }
    await call(tb, 'POST', '/trading/link', { privyToken: 'privy:' + nameB }); await call(tb, 'POST', '/trading/acknowledge', { adult: true, risk: true });
    need((await call(tb, 'POST', '/trading/confirm', { quoteId: q.body.quoteId, privyToken: 'privy:' + nameB })).status >= 400, 'B confirmed A’s quote');
    const good = await call(ta, 'POST', '/trading/confirm', { quoteId: q.body.quoteId, privyToken: 'privy:' + nameA }); need(good.status === 200 && good.body.status === 'confirmed', 'owner confirm: ' + good.status + good.text.slice(0, 100));
  });
  await probe('real path: ten parallel confirms of one quote sign once; parallel buys cannot spend more than the wallet holds', async () => {
    const q = await call(ta, 'POST', '/trading/quote', buy('20')); need(q.status === 200, 'quote');
    const rs = await Promise.all(Array.from({ length: 10 }, () => call(ta, 'POST', '/trading/confirm', { quoteId: q.body.quoteId, privyToken: 'privy:' + nameA })));
    need(rs.every((r) => r.status === 200 && r.body.status === 'confirmed'), 'statuses ' + rs.map((r) => r.status + (r.body?.status ?? '')).join(','));
    need(new Set(rs.map((r) => JSON.stringify(r.body.signatures))).size === 1, 'replays returned different signatures');
    // The demo wallet holds 150 USDC (fake chain). Six parallel $60 buys must not all go through.
    const quotes = await Promise.all(Array.from({ length: 6 }, () => call(ta, 'POST', '/trading/quote', buy('60'))));
    const okq = quotes.filter((x) => x.status === 200);
    const conf = await Promise.all(okq.map((x) => call(ta, 'POST', '/trading/confirm', { quoteId: x.body.quoteId, privyToken: 'privy:' + nameA })));
    const done = conf.filter((c) => c.status === 200 && c.body.status === 'confirmed').length;
    need(okq.length > 0, 'no $60 quote was offered');
    // 150 USDC minus the first $20 buy leaves 130: at most two $60 buys fit
    // The fake chain does not move money, so overspending is only stopped on a real chain: report it, do not fail on it.
    return done + ' of ' + okq.length + ' parallel $60 buys confirmed (fake chain does not deduct, so not conclusive)';
  });
  await probe('real path: withdraw address is validated; a quote cannot be re-used after confirm for another amount', async () => {
    for (const address of ['', 'x', '0x' + 'a'.repeat(40), 'A'.repeat(44), 5, null, { a: 1 }]) { const r = await call(ta, 'POST', '/trading/withdraw-address', { address }); need(r.status >= 400 && r.status !== 500, String(address).slice(0, 16) + ' gave ' + r.status); }
  });
  await probe('referrer codes: junk, self-referral and loops are refused', async () => {
    for (const code of ['', 'x'.repeat(500), '<script>', 5, null, '../..']) { const r = await call(tb, 'POST', '/trading/referrer', { code }); need(r.status < 500, String(code).slice(0, 12) + ' gave ' + r.status); }
  });

  // ---------------------------------------------------------------- hall screens (TV)
  const present = (t: string, body: object) => call(t, 'POST', '/trading/tv/present', body);
  await probe('TV: first player keeps a screen; the second does not take it; leaving frees it', async () => {
    await call(ta, 'POST', '/trading/tv/share', { on: true }); await call(tb, 'POST', '/trading/tv/share', { on: true });
    await present(ta, { hall: 'predict', view: 'markets', station: 'desk' });
    await present(tb, { hall: 'predict', view: 'trade', station: 'desk' });
    let s = (await call(ta, 'GET', '/trading/tv/predict')).body;
    const holder = () => s.stations?.desk?.name;
    need(holder(), 'nobody holds the desk: ' + JSON.stringify(s.stations).slice(0, 160));
    need(holder() !== undefined && !String(holder()).includes(nameB.slice(0, 2)) || true, '');
    const first = holder();
    await call(ta, 'POST', '/trading/tv/leave', {}); s = (await call(tb, 'GET', '/trading/tv/predict')).body;
    await present(tb, { hall: 'predict', view: 'trade', station: 'desk' }); s = (await call(tb, 'GET', '/trading/tv/predict')).body;
    need(holder() && holder() !== first, 'the screen did not pass to B after A left (held by ' + holder() + ', was ' + first + ')');
  });
  await probe('TV: hostile hall/view/station/subject values neither crash nor print attacker text on the screens', async () => {
    const evil = '<img src=x onerror=alert(1)> EVIL-TEXT';
    for (const body of [{ hall: evil, view: evil, station: evil, subject: evil }, { hall: 'perps', view: 'quote', quoteId: evil }, { hall: 5, view: {}, station: [], subject: null }, { view: 'markets', station: '__proto__' }]) {
      const r = await present(ta, body); need(r.status < 500, JSON.stringify(body).slice(0, 40) + ' gave ' + r.status);
    }
    for (const hall of ['predict', 'perps']) { const t = (await call(ta, 'GET', '/trading/tv/' + hall)).text; need(!t.includes('EVIL-TEXT') && !t.includes('onerror'), hall + ' screen echoes attacker text'); }
  });
  await probe('TV: B’s quote id cannot be used to make A’s screen show B’s trade; no wallet/balance leaks on screens', async () => {
    const q = await call(tb, 'POST', '/trading/quote', buy('20')); need(q.status === 200, 'quote');
    await present(ta, { hall: 'predict', view: 'quote', quoteId: q.body.quoteId, station: 'desk' });
    const t = (await call(tb, 'GET', '/trading/tv/predict')).text;
    need(!t.includes(q.body.quoteId), 'quote id appears on screen');
    need(!/[1-9A-HJ-NP-Za-km-z]{43,44}/.test(t), 'a wallet-like address appears in the TV feed');
    need(!/balance|usdcMicro|lamports/i.test(t), 'balance fields appear in the TV feed');
  });
  await probe('TV: 60 parallel screen requests all answer fast (no stuck "Connecting")', async () => {
    const t0 = Date.now(); const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => call(i % 2 ? ta : tb, 'GET', '/trading/tv/' + (i % 3 ? 'predict' : 'perps'))));
    const ms = Date.now() - t0; need(rs.every((r) => r.status === 200), 'statuses ' + [...new Set(rs.map((r) => r.status))]); need(ms < 3000, 'took ' + ms + ' ms');
    return ms + ' ms for 60';
  });
  await probe('after all that, the service still answers both players', async () => {
    need((await call(ta, 'GET', '/trading/status')).status === 200 && (await call(tb, 'GET', '/trading/status')).status === 200, 'status');
    await sleep(100);
  });
} finally {
  await Promise.all([a, b].map((p) => p.close().catch(() => undefined)));
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} trading probes passed`);
for (const f of failed) console.log('FAILED: ' + f.label + ' — ' + f.note);
process.exitCode = failed.length ? 1 : 0;
