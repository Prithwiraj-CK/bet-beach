import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { marketsApi, requestId, timeLeft, type MarketQuote } from '../net/markets';

/**
 * The Bookie Booth: be the house. Put USDC into a pm-AMM market as liquidity, watch what the position is worth, take it out when you
 * like, and see how you rank against the other bookies. The server does the maths; this only shows it and sends the taps.
 */
interface Position {
  shares: number; deposited: number; value: number; pnl: number; pnlPct: number; poolSharePct: number;
  releasedValue: number; releasedYes: number; releasedNo: number; ifYes: number; ifNo: number;
}
interface Pool {
  id: string; question: string; kind: string; chanceYes: number; marketEnd: number; poolUsdc: number; dailyCostPct: number; costToEndPct?: number;
  secondsLeft: number; canDeposit: boolean; bookies: number; mine: Position | null; link: string;
}
interface Me { rank: number; deposited: number; returned: number; open: number; pnl: number; pnlPct: number }
interface Row { rank: number; name: string; deposited: number; pnl: number; pnlPct: number; mine: boolean }
interface Booth {
  real?: { enabled: boolean; allowed: boolean; maxDepositUsd: number };
  rules: { minUsdc: number; maxUsdc: number; minMinutesLeft: number } | null;
  pools: Pool[]; me: Me | null; board: Row[]; bookies: number;
}

const money = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(2));
/** Expected cost until the market ends; an older service only sends the per-day rate, so scale that by the time left. */
export const costToEnd = (p: { dailyCostPct: number; costToEndPct?: number; secondsLeft: number }) => p.costToEndPct ?? Math.min(100, p.dailyCostPct * Math.max(0, p.secondsLeft) / 86_400);
const signed = (n: number) => (n >= 0 ? '+' : '−') + money(Math.abs(n));
const signedPct = (n: number) => (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(1) + '%';
const tone = (n: number) => (n > 0.005 ? 'gain' : n < -0.005 ? 'loss' : '');

export function BookieBooth({ shared, gate }: { shared: boolean; gate: (content: ReactNode) => ReactNode }) {
  const [data, setData] = useState<Booth | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState<{ text: string; link?: string; warn?: boolean } | null>(null);
  const [pending, setPending] = useState<{ quote: MarketQuote; done: (r: any) => { text: string; link?: string } } | null>(null);
  const unit = shared ? 'USDC' : 'test USDC';

  const load = useCallback(async () => {
    try { setData(await marketsApi<Booth>('GET', 'bookie')); setError(''); } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => {
    void load();
    const id = window.setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => clearInterval(id);
  }, [load]);

  /** One tap at a time. Real money goes through a quote and a confirm; test money goes straight through with a request id. */
  const act = async (label: string, fn: () => Promise<{ text: string; link?: string } | null>) => {
    if (busy) return;
    setBusy(label); setNote(null);
    try { const r = await fn(); if (r) setNote(r); } catch (e) { setNote({ text: (e as Error).message, warn: true }); }
    setBusy(''); void load();
  };
  const deposit = (p: Pool, usdc: number) => act('deposit', async () => {
    const done = (r: { link: string }) => ({ text: `You are a bookie on this market with ${usdc} ${unit}.`, link: r.link });
    if (shared) { setPending({ quote: await marketsApi<MarketQuote>('POST', 'quote', { action: 'lpDeposit', input: { id: p.id, usdc } }), done }); return { text: 'Review the deposit before confirming.' }; }
    return done(await marketsApi<{ link: string }>('POST', 'bookie/deposit', { requestId: requestId(), id: p.id, usdc }));
  });
  const withdraw = (p: Pool, percent: number) => act('withdraw', async () => {
    const done = (r: { link: string; usdc?: number; note?: string | null }) => ({ text: r.note ?? `Took ${percent}% out${r.usdc ? `: ${money(r.usdc)} ${unit} back in your wallet` : ''}.`, link: r.link });
    if (shared) { setPending({ quote: await marketsApi<MarketQuote>('POST', 'quote', { action: 'lpWithdraw', input: { id: p.id, percent } }), done }); return { text: 'Review before confirming.' }; }
    return done(await marketsApi<{ link: string; usdc: number; note: string | null }>('POST', 'bookie/withdraw', { requestId: requestId(), id: p.id, percent }));
  });
  const confirm = () => { if (!pending) return; const p = pending; void act('confirm', async () => { const r = await marketsApi<any>('POST', 'confirm', { quoteId: p.quote.quoteId }); setPending(null); return p.done(r); }); };

  const off = shared && data?.real && !data.real.enabled;
  const closed = shared && data?.real && data.real.enabled && !data.real.allowed;

  return (
    <section className="bookie" aria-label="Bookie Booth">
      <div className="bookie-pitch">
        <h3>Be the house</h3>
        <p className="small">Put {unit} into a market so other players can trade against it. You earn bragging rights, not fees: bookies who do well top the board. <b>Expect to lose money.</b> By the end of a market a bookie is expected to get back about half of what went in, spread evenly over its life instead of all at the end. The 2% trading fee goes to the protocol and the market's creator.</p>
      </div>
      {off && <p className="notice warn">Real-money bookies are switched off. You can still see your pools and take money out.</p>}
      {closed && <p className="notice warn">Real-money bookies are open to invited players only for now. You can still take money out.</p>}
      {error && <p className="notice warn">{error}</p>}
      {note && <p className={'notice' + (note.warn ? ' warn' : '')} role="status">{note.text} {note.link && <a href={note.link} target="_blank" rel="noreferrer">See it on chain</a>}</p>}
      {pending && <Confirm quote={pending.quote} busy={!!busy} onConfirm={confirm} onCancel={() => setPending(null)} />}

      {data?.me && (
        <dl className="bookie-me" aria-label="Your bookie book">
          <div><dt>Rank</dt><dd>#{data.me.rank} of {data.bookies}</dd></div>
          <div><dt>Put in</dt><dd>{money(data.me.deposited)}</dd></div>
          <div><dt>Back so far</dt><dd>{money(data.me.returned)}</dd></div>
          <div><dt>Still in pools</dt><dd>{money(data.me.open)}</dd></div>
          <div><dt>Profit / loss</dt><dd className={tone(data.me.pnl)}>{signed(data.me.pnl)} ({signedPct(data.me.pnlPct)})</dd></div>
        </dl>
      )}

      {data && !data.pools.length && !error && <p className="notice">No market is taking liquidity right now. Ask a question in <b>Ask a question</b> and it appears here once it is trading.</p>}
      <ul className="markets-list">
        {data?.pools.map((p) => <PoolCard key={p.id} p={p} rules={data.rules} unit={unit} busy={!!busy} canPut={!off && !closed} cap={shared ? data.real?.maxDepositUsd : undefined} onDeposit={deposit} onWithdraw={withdraw} gate={gate} shared={shared} />)}
      </ul>

      {data && data.board.length > 0 && (
        <div className="bookie-board">
          <h3>Bookie leaderboard</h3>
          <ol>{data.board.map((r) => (
            <li key={r.rank} className={r.mine ? 'mine' : ''}>
              <span className="rank">#{r.rank}</span><span className="who">{r.name}{r.mine ? ' (you)' : ''}</span>
              <span className="put">{money(r.deposited)} in</span><span className={'pnl ' + tone(r.pnl)}>{signed(r.pnl)} · {signedPct(r.pnlPct)}</span>
            </li>
          ))}</ol>
        </div>
      )}
    </section>
  );
}

function PoolCard({ p, rules, unit, busy, canPut, cap, onDeposit, onWithdraw, gate, shared }: {
  p: Pool; rules: Booth['rules']; unit: string; busy: boolean; canPut: boolean; cap?: number;
  onDeposit: (p: Pool, usdc: number) => void; onWithdraw: (p: Pool, percent: number) => void; gate: (c: ReactNode) => ReactNode; shared: boolean;
}) {
  const [amount, setAmount] = useState(5);
  const max = Math.min(rules?.maxUsdc ?? 100, cap ?? Infinity);
  const left = timeLeft(p.marketEnd);
  const okAmount = Number.isFinite(amount) && amount >= (rules?.minUsdc ?? 1) && amount <= max;
  const mine = p.mine;
  return (
    <li className="markets-card bookie-pool">
      <div className="markets-card-head" style={{ cursor: 'default' }}>
        <span className="q">{p.kind === 'price' ? '📈 ' : ''}{p.question}</span>
        <span className="markets-phase">{left} left</span>
      </div>
      <div className="markets-odds" aria-label={`Chance of YES ${p.chanceYes}%`}>
        <span className="yes">YES {p.chanceYes}%</span>
        <span className="bar"><span style={{ width: `${Math.max(2, Math.min(98, p.chanceYes))}%` }} /></span>
        <span className="no">NO {Math.round((100 - p.chanceYes) * 10) / 10}%</span>
      </div>
      <p className="small muted bookie-facts">Pool {money(p.poolUsdc)} {unit} · {p.bookies} bookie{p.bookies === 1 ? '' : 's'} · expected cost about {costToEnd(p).toFixed(0)}% of what goes in by the market's end</p>
      {mine && (
        <dl className="bookie-mine" aria-label="Your stake in this market">
          <div><dt>Your share</dt><dd>{mine.poolSharePct.toFixed(1)}%</dd></div>
          <div><dt>Worth now</dt><dd>{money(mine.value)}</dd></div>
          <div><dt>Put in</dt><dd>{money(mine.deposited)}</dd></div>
          <div><dt>Profit / loss</dt><dd className={tone(mine.pnl)}>{signed(mine.pnl)} ({signedPct(mine.pnlPct)})</dd></div>
          <div><dt>Released to you so far</dt><dd>{money(mine.releasedValue)}</dd></div>
          <div><dt>If YES / if NO wins</dt><dd>{money(mine.ifYes)} / {money(mine.ifNo)}</dd></div>
        </dl>
      )}
      {mine && (
        <div className="row bookie-out" role="group" aria-label="Take money out">
          <span className="small muted">Take out</span>
          {[25, 50, 100].map((pc) => <button key={pc} type="button" className="btn" disabled={busy} onClick={() => onWithdraw(p, pc)}>{pc}%</button>)}
        </div>
      )}
      {p.canDeposit && canPut && (shared ? gate(
        <DepositRow amount={amount} setAmount={setAmount} max={max} min={rules?.minUsdc ?? 1} unit={unit} disabled={busy || !okAmount} onGo={() => onDeposit(p, amount)} />,
      ) : <DepositRow amount={amount} setAmount={setAmount} max={max} min={rules?.minUsdc ?? 1} unit={unit} disabled={busy || !okAmount} onGo={() => onDeposit(p, amount)} />)}
      {!p.canDeposit && !mine && <p className="small muted">Too close to its end for new liquidity.</p>}
    </li>
  );
}

function DepositRow({ amount, setAmount, max, min, unit, disabled, onGo }: { amount: number; setAmount: (n: number) => void; max: number; min: number; unit: string; disabled: boolean; onGo: () => void }) {
  return (
    <div className="row bookie-in">
      <label className="markets-field"><span>Put in ({unit})</span>
        <input type="number" inputMode="decimal" min={min} max={max} step="1" value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></label>
      <button type="button" className="btn primary" disabled={disabled} onClick={onGo}>Be the house</button>
    </div>
  );
}

function Confirm({ quote, busy, onConfirm, onCancel }: { quote: MarketQuote; busy: boolean; onConfirm: () => void; onCancel: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  const expired = now >= quote.expiresAt;
  return (
    <section className="trading-quote" aria-label="Confirm Bookie Booth action">
      <h3>{quote.summary.title}</h3>
      <p>{quote.summary.description}</p>
      <dl><dt>From your shared wallet</dt><dd>{quote.summary.spendUsdc.toFixed(2)} USDC</dd></dl>
      <p className="small">{quote.summary.fee}</p>
      <p className="small">{expired ? 'Quote expired. Cancel and get a new quote.' : `Quote expires in ${Math.ceil((quote.expiresAt - now) / 1000)}s.`}</p>
      <div className="row"><button className="btn primary" disabled={busy || expired} onClick={onConfirm}>{busy ? 'Confirming…' : 'Confirm with shared wallet'}</button><button className="btn" disabled={busy} onClick={onCancel}>Cancel</button></div>
    </section>
  );
}
