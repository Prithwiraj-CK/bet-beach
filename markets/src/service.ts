import { JUP_ROUND_MS, type JupRounds } from './jup.js';
import { randomBytes } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { Chain, explorer, toUsdc, txLink, type MarketSigner } from './chain.js';
import { PROGRAM_ID, type MarketsConfig } from './config.js';
import { advance, checkDurations, checkOneCall, checkSide, checkStake, checkVote, cleanQuestion, dispute, propose, RuleError, stakeOdds, timePhase, type MarketRecord, type Outcome, type Windows, LAUNCH_NEEDS_MS } from './logic.js';
import { FEEDS, Pyth, type FeedSymbol } from './pyth.js';
import type { BetVaultAccount, MarketAccount, SwapDirection } from './sdk.js';
import { scoreboard } from './scores.js';
import type { MarketRow, Store } from './store.js';
import { drandRound, drawRace, fetchBeacon, NO_BEACON, poolTaken, RACE, raceOver, raceQuestion, raceStart, raceView, specRun } from './race.js';
import { raceSwimmer } from '../../shared/src/race.js';
import { builderKeypair, playerKeypair, requestFaucet } from './wallets.js';
import { BOOKIE, checkDeposit, checkPercent, leaderboard, poolFacts, position, previewDeposit, type OpenValue } from './bookie.js';
import { marketState } from './quotes.js';

/** Most free devnet SOL handed out per rolling day: to everyone together, and to one player. */
const DAILY_SOL_ALL = 2, DAILY_SOL_PLAYER = 0.1;
/**
 * When the public test faucet is capped, the resort wallet gives a starter itself: one per player a day, a day's total
 * for everyone, and never below what it keeps for its own rounds.
 */
export const STARTER = { usdc: 100, dailyAll: 1500, keep: 200, refillBelow: 1000 } as const;

export class MarketsError extends Error {}

/** Pool races are opened by their own house key. */
export const RACE_HOUSE = 'house:race';
/** Two house wallets put a little test money on each swimmer, at the form odds, so one player alone can bet. */
/** How long a started race waits for its public random number before it falls back (test money) or is called off (real money). */
const BEACON_GRACE_MS = 20_000;
export const RACE_COVER = { yes: 'house:cover-a', no: 'house:cover-b', total: 40 } as const;
const isHouse = (key: string) => key.startsWith('house:');
/**
 * Call It Arena runs one kind of market: SOL up or down over each of Jupiter's 5-minute windows, on test
 * money only (this service's devnet instance, never one that signs with players' real wallets). Staking
 * on a window closes as it starts, the market trades on pm-AMM while it runs, and Jupiter's result settles
 * it. The house puts the same test USDC on both sides so that every round has a pm-AMM market.
 */
export const HOUSE = 'house:arena';
export const ROUND = {
  symbol: 'SOL' as FeedSymbol, idleMinutes: 10, minBuilderSol: 0.3,
  /** A window is only opened for staking if it starts at least this far ahead. */
  leadMs: 75_000,
  /** The on-chain market outlives the window by this much: pm-AMM refuses to launch with under 300 s left. */
  settleMs: 90_000,
  /** Trading stops this long before the window ends, when the outcome is all but known. */
  stopMs: 10_000,
  /** With no result from Jupiter this long after a window, the round is void. */
  giveUpMs: 30 * 60_000,
  /** The house's test USDC on each side. */
  cover: 20,
};
/** When players can last trade a market. Jupiter rounds close with their window, before the market's own end. */
const tradingEnds = (m: MarketRecord) => (m.price?.jup ? m.price.jup.start + JUP_ROUND_MS - ROUND.stopMs : m.marketEnd);
const hhmm = (ms: number) => new Date(ms).toISOString().slice(11, 16);
/** The arena's only income: this share of what a player wins on one of its rounds, in test USDC. Nothing when they lose or break even. */
export const ARENA_FEE = 0.05;

const TRADE: Record<string, { direction: SwapDirection; label: string }> = {
  buyYes: { direction: 'usdcToYes', label: 'bought YES' },
  buyNo: { direction: 'usdcToNo', label: 'bought NO' },
  sellYes: { direction: 'yesToUsdc', label: 'sold YES' },
  sellNo: { direction: 'noToUsdc', label: 'sold NO' },
};

interface Deps {
  config: () => MarketsConfig;
  store: Store;
  chain: Chain;
  pyth: Pyth;
  /** Jupiter's 5-minute SOL rounds. Without it the arena opens none. */
  jup?: JupRounds;
  now?: () => number;
  /** Fetches a drand round's randomness (null until it exists). Tests supply their own. */
  beacon?: (round: number) => Promise<string | null>;
  /** On a service that signs with players' own wallets, whether real-money pool races may run right now. Never true by default. */
  realRace?: () => boolean;
  sharedWallet?: {
    wallet(key: string): MarketSigner;
    ensureFunded(key: string, minUsdc: number): Promise<void>;
  };
}

/**
 * Friends' prediction markets on pm-AMM bet vaults. Players are identified by key: `game:<id>` for
 * a game account. Each key has a
 * devnet wallet the server signs for, so staking or trading is one tap.
 */
export class MarketsService {
  private readonly rate = new Map<string, { minute: number; count: number }>();
  private ticking = false;

  constructor(private readonly d: Deps) {}

  private now() { return this.d.now?.() ?? Date.now(); }
  private cfg() { return this.d.config(); }
  private windows(): Windows {
    const c = this.cfg();
    return { proposeMs: c.proposeMinutes * 60_000, disputeMs: c.disputeMinutes * 60_000, voteMs: c.voteMinutes * 60_000 };
  }
  private builder(key: string) { return this.d.sharedWallet ? this.d.sharedWallet.wallet(key) : builderKeypair(this.cfg().masterSecret); }
  private wallet(key: string): MarketSigner { if (this.d.sharedWallet) return this.d.sharedWallet.wallet(key); return playerKeypair(this.cfg().masterSecret, key); }
  /** Something changed: the next read fetches fresh chain state. */
  /** Links follow the network the service really runs on: a devnet rehearsal of the real-money path links to devnet. */
  private get onMainnet() { return !!this.d.sharedWallet && this.d.chain.settings?.network !== 'devnet'; }
  private explorer(value: string) { return this.onMainnet ? `https://solscan.io/account/${value}` : explorer(value); }
  private txLink(value: string) { return this.onMainnet ? `https://solscan.io/tx/${value}` : txLink(value); }

  private changed() { this.cached = null; }

  /** Per-player limit: 40 requests and 8 chain actions a minute. */
  limit(key: string, kind: 'read' | 'request' | 'action') {
    const minute = Math.floor(this.now() / 60_000), k = key + ':' + kind;
    const r = this.rate.get(k);
    const count = r && r.minute === minute ? r.count + 1 : 1;
    this.rate.set(k, { minute, count });
    if (count > (kind === 'read' ? 400 : kind === 'request' ? 40 : 8)) throw new MarketsError('Slow down a little and try again in a minute.');
  }

  seen(key: string, name: string) { this.d.store.seen(key, name); }

  // ---------- wallets ----------

  /** One funding at a time for each player, so two requests never both hand out money. */
  private funding = new Map<string, Promise<void>>();
  /** Makes sure a player's devnet wallet has test USDC and a little SOL for fees. */
  ensureFunded(key: string, minUsdc = 5): Promise<void> {
    const before = this.funding.get(key)?.catch(() => {}) ?? Promise.resolve();
    const next = before.then(() => this.fund(key, minUsdc));
    this.funding.set(key, next);
    void next.catch(() => {}).then(() => { if (this.funding.get(key) === next) this.funding.delete(key); });
    return next;
  }

  private async fund(key: string, minUsdc: number): Promise<void> {
    if (this.d.sharedWallet) return this.d.sharedWallet.ensureFunded(key, minUsdc);
    const wallet = this.wallet(key).publicKey;
    const b = await this.d.chain.balances(wallet);
    const p = this.d.store.player(key);
    const now = this.now();
    if (b.usdc < minUsdc) {
      let faucetSaid: string | undefined, got = false;
      if (!p?.last_faucet || now - p.last_faucet > 3_600_000) {
        const r = await requestFaucet(wallet.toBase58(), 'player');
        // Only a delivery counts: a refused request must not lock the player out for an hour.
        if (r.ok) { this.d.store.setFaucet(key, now); got = true; } else faucetSaid = r.error;
      }
      if (!got && !(await this.starter(key, wallet, now))) {
        throw new MarketsError(faucetSaid ? `No free test money right now: ${faucetSaid}` : 'You are out of test USDC. More is free again within a day.');
      }
    }
    // Fees and account rent: top up from the resort's wallet when low (devnet SOL has no value).
    const sol = (await this.d.chain.balances(wallet)).sol;
    if (sol < 0.012) {
      // The resort wallet pays these out of its own devnet SOL, so a day's total is capped (all players, and each player).
      const dayAgo = now - 86_400_000, amount = 0.02 - sol;
      if (this.d.store.solGranted(dayAgo) + amount > DAILY_SOL_ALL || this.d.store.solGranted(dayAgo, key) + amount > DAILY_SOL_PLAYER) {
        if (sol < 0.005) throw new MarketsError('Free test SOL for fees has run out for today. Try again tomorrow.');
        return;
      }
      await this.d.chain.sendSol(this.builder(key) as import('@solana/web3.js').Keypair, wallet, amount);
      this.d.store.recordSolGrant(key, amount, now);
    }
  }

  /** The resort wallet's own test USDC for a player the faucet could not serve. False when it may not or cannot. */
  private async starter(key: string, wallet: PublicKey, now: number): Promise<boolean> {
    const dayAgo = now - 86_400_000;
    if (this.d.store.usdcGranted(dayAgo, key) > 0 || this.d.store.usdcGranted(dayAgo) + STARTER.usdc > STARTER.dailyAll) return false;
    const builder = this.builder(key) as import('@solana/web3.js').Keypair;
    const reserve = (await this.d.chain.balances(builder.publicKey)).usdc;
    // Keep the reserve stocked whenever the faucet allows it; nobody waits for this.
    if (reserve < STARTER.refillBelow) void requestFaucet(builder.publicKey.toBase58(), 'player').catch(() => {});
    if (reserve - STARTER.usdc < STARTER.keep) return false;
    await this.d.chain.sendUsdc(builder, wallet, STARTER.usdc);
    this.d.store.recordUsdcGrant(key, STARTER.usdc, now);
    return true;
  }

  /** When a player with no test money was last funded without asking, so a refusal is not retried on every look. */
  private welcomed = new Map<string, number>();
  async wallet_(key: string) {
    const address = this.wallet(key).publicKey.toBase58();
    let b = await this.d.chain.balances(new PublicKey(address));
    // A new account (or an empty one) gets its test money by itself, the first time it looks.
    if (!this.d.sharedWallet && b.usdc < 1 && this.now() - (this.welcomed.get(key) ?? 0) > 600_000) {
      this.welcomed.set(key, this.now());
      await this.ensureFunded(key, 1).catch((e) => console.warn('[markets] could not fund a new test wallet:', (e as Error).message.slice(0, 120)));
      b = await this.d.chain.balances(new PublicKey(address));
    }
    return { address, explorer: this.explorer(address), usdc: b.usdc, sol: b.sol, network: this.onMainnet ? 'Solana mainnet' : 'Solana devnet (test money)', sharedWallet: !!this.d.sharedWallet };
  }

  async faucet(key: string) {
    if (this.d.sharedWallet) throw new MarketsError('The faucet is only available for devnet test funds.');
    this.limit(key, 'action');
    await this.ensureFunded(key, 900);
    return this.wallet_(key);
  }

  // ---------- reading ----------

  private arenaSeen = new Map<string, number>();
  /** Players who looked at the arena in the last two minutes. */
  arenaCrowd() { const since = this.now() - 120_000; return [...this.arenaSeen.values()].filter((t) => t > since).length; }

  async list(key: string | null, inArena = false) {
    if (key && inArena) this.arenaSeen.set(key, this.now());
    // A round every 5 minutes would push everyone's own questions off the list, so the arena's are counted apart.
    const rows = [...this.d.store.recentMarkets(40, HOUSE), ...this.d.store.marketsBy(HOUSE, 8)];
    const { vaults, byMarket } = await this.chainState(rows);
    return rows.map((r) => this.view(r, vaults.get(r.vault) ?? null, r.market ? byMarket.get(r.market) ?? null : null, key));
  }

  /** Every player polls the list; chain reads are shared for a few seconds so devnet RPC is not flooded. */
  private cached: { at: number; ids: string; value: Promise<{ vaults: Map<string, BetVaultAccount | null>; byMarket: Map<string, MarketAccount | null> }> } | null = null;
  invalidate() { this.cached = null; }
  private chainState(rows: MarketRow[]) {
    const ids = rows.map((r) => r.vault + ':' + (r.market ?? '')).join(',');
    if (this.cached && this.cached.ids === ids && this.now() - this.cached.at < 4000) return this.cached.value;
    const value = (async () => {
      const vaultList = await this.d.chain.vaults(rows.map((r) => new PublicKey(r.vault)));
      const launched = rows.filter((r) => r.market).map((r) => new PublicKey(r.market!));
      const marketAccounts = await this.d.chain.markets(launched);
      const vaults = new Map(rows.map((r, i) => [r.vault, vaultList[i]] as const));
      const byMarket = new Map(launched.map((pk, i) => [pk.toBase58(), marketAccounts[i]] as const));
      return { vaults, byMarket };
    })();
    value.catch(() => { if (this.cached?.value === value) this.cached = null; });
    this.cached = { at: this.now(), ids, value };
    return value;
  }

  private view(r: MarketRow, vault: BetVaultAccount | null, market: MarketAccount | null, key: string | null) {
    const now = this.now();
    const stakes = this.d.store.stakes(r.id);
    const yes = vault ? toUsdc(vault.yesTotal) : stakes.filter((s) => s.side === 'yes').reduce((n, s) => n + s.usdc, 0);
    const no = vault ? toUsdc(vault.noTotal) : stakes.filter((s) => s.side === 'no').reduce((n, s) => n + s.usdc, 0);
    let priceYes = stakeOdds(yes, no);
    if (market && !market.resolved) { try { priceYes = Math.round(this.d.chain.price(market) * 1000) / 10; } catch { /* keep stake odds */ } }
    const mine = key ? stakes.filter((s) => s.who === key) : [];
    const isStaker = mine.length > 0;
    const phase = timePhase(r, now);
    const votes = this.d.store.votes(r.id);
    return {
      id: r.id, kind: r.kind, question: r.question, phase, outcome: r.outcome,
      creator: this.d.store.name(r.creator), mineCreated: key === r.creator, house: r.creator === HOUSE,
      commitEnd: r.commitEnd, marketEnd: r.marketEnd, disputeUntil: r.disputeUntil, voteUntil: r.voteUntil,
      proposed: r.proposed, disputeReason: r.disputeReason, disputedBy: r.disputedBy ? this.d.store.name(r.disputedBy) : null,
      price: r.price && !r.price.jup ? { symbol: r.price.symbol, threshold: r.price.threshold } : null,
      jupiter: r.price?.jup ? { start: r.price.jup.start, end: r.price.jup.start + JUP_ROUND_MS, upChance: this.jupChance.get(r.id) ?? null } : null,
      stakes: { yes, no, pot: yes + no, people: new Set(stakes.filter((s) => r.creator !== HOUSE || !isHouse(s.who)).map((s) => s.who)).size },
      chanceYes: priceYes,
      my: {
        bought: key ? this.d.store.bought(r.id, key) : null,
        side: mine[0]?.side ?? null, staked: mine.reduce((n, s) => n + s.usdc, 0), isStaker,
        vote: key ? votes.find((v) => v.who === key)?.choice ?? null : null,
        canPropose: key === r.creator && r.kind === 'friends' && phase === 'awaiting',
        canDispute: isStaker && r.phase === 'proposed' && (r.disputeUntil ?? 0) > now,
        canVote: isStaker && r.phase === 'voting' && (r.voteUntil ?? 0) > now,
      },
      votes: votes.length,
      links: { vault: this.explorer(r.vault), market: r.market ? this.explorer(r.market) : null },
      launched: !!r.market,
      tradable: !!market && !market.resolved && now < tradingEnds(r),
    };
  }

  async positions(key: string) {
    const out: { id: string; question: string; yes: number; no: number }[] = [];
    const owner = this.wallet(key).publicKey;
    for (const r of this.d.store.recentMarkets(40)) {
      if (!r.market || r.phase === 'closed') continue;
      const t = await this.d.chain.outcomeTokens(new PublicKey(r.market), owner);
      if (t.yes || t.no) out.push({ id: r.id, question: r.question, yes: t.yes / 1e6, no: t.no / 1e6 });
    }
    return out;
  }

  feed(after: number) { return this.d.store.activity(after, 30); }

  // ---------- actions ----------

  private once<T>(key: string, requestId: unknown, run: () => Promise<T>): Promise<T> {
    const id = String(requestId ?? '');
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new MarketsError('Missing request id.');
    const prior = this.d.store.request(key, id);
    if (prior.done) return Promise.resolve(prior.result as T);
    return run().then((r) => { this.d.store.finishRequest(key, id, r); return r; }, (e) => { if (e?.name === 'MarketSubmissionUncertain') this.d.store.finishRequest(key, id, { pending: true }); else this.d.store.forgetRequest(key, id); throw e; });
  }

  async preview(key: string, action: string, body: any) {
    if (action === 'create') {
      checkDurations(Math.round(Number(body?.bettingMinutes)*60000), Math.round(Number(body?.tradingMinutes)*60000));
      if (body?.kind === 'price') {
        if (!(String(body.symbol) in FEEDS) || !(Number(body.threshold)>0) || !Number.isFinite(Number(body.threshold))) throw new MarketsError('Choose a coin and a valid target price.');
        const current=await this.d.pyth.price(body.symbol as FeedSymbol);
        if(this.now()/1000-current.publishTime>180)throw new MarketsError('That price feed is stale. Try a different coin or wait for fresh on-chain prices.');
      } else cleanQuestion(body?.question);
      return { title: 'Create a pm-AMM market', spendUsdc: 0, description: 'Your wallet pays Solana rent and network fees. It also pays for launching and settling this market. Stakes and payouts use each participant’s own wallet.', fee: 'No stake charged to create. Solana rent and fees apply.' };
    }
    const m = this.mustGet(body?.id);
    if (action === 'stake') {
      const side = body?.side;
      if (side !== 'yes' && side !== 'no') throw new MarketsError('Pick YES or NO.');
      const amount = checkStake(Number(body.usdc));
      if (timePhase(m,this.now()) !== 'betting' || this.now()>=m.commitEnd-3000) throw new MarketsError('Staking has closed.');
      checkSide(this.d.store.stakes(m.id).filter(s=>s.who===key),side);
      return {title: `Stake ${amount} USDC on ${side.toUpperCase()}`,spendUsdc:amount,description:m.question,fee:'No desk fee on stakes. Solana fees apply.'};
    }
    if (action !== 'trade') throw new MarketsError('Unknown market action.');
    const t=TRADE[String(body?.action)], amount=Number(body?.amount);
    if (!t || !Number.isFinite(amount) || amount<.5 || amount>100) throw new MarketsError('Trade between 0.5 and 100.');
    if (!m.market || this.now()>=tradingEnds(m)) throw new MarketsError('Trading has closed.');
    const account=(await this.d.chain.markets([new PublicKey(m.market)]))[0];
    if (!account || account.resolved) throw new MarketsError('This market is not trading.');
    const q=this.d.chain.quote(account,t.direction,Math.floor(amount*1e6));
    if (!(q.out>0)) throw new MarketsError('The trade is too small.');
    return {title: `${t.label} · ${amount}`,spendUsdc:t.direction.startsWith('usdc')?amount:0,description:m.question,fee:`Protocol fee ${q.fee/1e6} USDC, included in the quote. Solana fees apply.`,expectedOut:q.out/1e6,quotedMinOutput:Math.floor(q.out*.99)};
  }

  async create(key: string, body: any) {
    this.limit(key, 'action');
    return this.once(key, body?.requestId, () => this.createMarket(key, body));
  }

  private async createMarket(key: string, body: any) {
    {
      const kind = body?.kind === 'price' ? 'price' : 'friends';
      const bettingMs = Math.round(Number(body?.bettingMinutes) * 60_000);
      const tradingMs = Math.round(Number(body?.tradingMinutes) * 60_000);
      checkDurations(bettingMs, tradingMs);
      let question: string, price: MarketRecord['price'] = null;
      const window = key === HOUSE && Number.isFinite(body?.jupStart) ? Number(body.jupStart) : null;
      if (window !== null) {
        question = cleanQuestion(`SOL up ${new Date(window).toISOString().slice(5, 10)} ${hhmm(window)}-${hhmm(window + JUP_ROUND_MS)} UTC?`);
        price = { feedId: FEEDS.SOL.feedId, symbol: 'SOL', threshold: 0, jup: { start: window, marketId: null } };
      } else if (kind === 'price') {
        const symbol = String(body?.symbol ?? '') as FeedSymbol;
        if (!(symbol in FEEDS)) throw new MarketsError('Pick SOL or BTC.');
        const threshold = Number(body?.threshold);
        if (!Number.isFinite(threshold) || threshold <= 0) throw new MarketsError('Enter a price to beat.');
        const when = new Date(this.now() + bettingMs + tradingMs).toISOString().slice(5, 16).replace('T', ' ');
        question = cleanQuestion(`${symbol} above $${threshold.toLocaleString('en-US')} at ${when} UTC?`);
        price = { feedId: FEEDS[symbol].feedId, symbol, threshold };
      } else question = cleanQuestion(body?.question);
      const cfg = this.cfg();
      const created = await this.d.chain.createBetVault(this.builder(key), {
        name: question, commitSecs: Math.round(bettingMs / 1000), marketSecs: Math.round(tradingMs / 1000), minTotal: 2, voidGraceSecs: cfg.voidGraceSecs,
      });
      const vault = (await this.d.chain.vaults([new PublicKey(created.betVaultPda)]))[0];
      const now = this.now();
      const row: MarketRow = {
        id: randomBytes(4).toString('hex'), vault: created.betVaultPda, market: null, kind, question, creator: key, createdAt: now,
        // A round's staking never runs into its own window, whatever the chain's clock says.
        commitEnd: Math.min(vault ? vault.commitEndTs.toNumber() * 1000 : now + bettingMs, window ?? Infinity), marketEnd: vault ? vault.marketEndTs.toNumber() * 1000 : now + bettingMs + tradingMs,
        phase: 'betting', proposed: null, disputeUntil: null, disputedBy: null, disputeReason: null, voteUntil: null, outcome: null, price, closedAt: null,
      };
      this.d.store.saveMarket(row);
      this.d.store.log(row.id, `${this.d.store.name(key)} asked: ${question}`);
      this.changed();
      return { id: row.id, vault: row.vault, link: this.explorer(row.vault), signature: this.txLink(created.signature) };
    }
  }

  private mustGet(id: unknown): MarketRow {
    const m = this.d.store.market(String(id ?? ''));
    if (!m) throw new MarketsError('That market was not found.');
    return m;
  }

  async stake(key: string, body: any) {
    this.limit(key, 'action');
    return this.once(key, body?.requestId, async () => {
      const m = this.mustGet(body?.id);
      const side = body?.side === 'no' ? 'no' : body?.side === 'yes' ? 'yes' : null;
      if (!side) throw new MarketsError('Pick YES or NO.');
      const usdc = checkStake(Number(body?.usdc));
      if (timePhase(m, this.now()) !== 'betting' || this.now() >= m.commitEnd - 3000) throw new MarketsError('Staking on this question has closed. You can still trade it once it opens.');
      const mine = this.d.store.stakes(m.id).filter((s) => s.who === key);
      if (m.creator === HOUSE) checkOneCall(mine); else checkSide(mine, side);
      await this.ensureFunded(key, usdc);
      const sig = await this.d.chain.betCommit(this.wallet(key), new PublicKey(m.vault), side, usdc);
      this.d.store.addStake(m.id, { who: key, side, usdc, sig, at: this.now() });
      const text = `${this.d.store.name(key)} staked ${usdc} on ${side.toUpperCase()}: ${m.question}`;
      this.d.store.log(m.id, text);
      this.changed();
      return { signature: sig, link: this.txLink(sig) };
    });
  }

  async trade(key: string, body: any) {
    this.limit(key, 'action');
    return this.once(key, body?.requestId, async () => {
      const m = this.mustGet(body?.id);
      const t = TRADE[String(body?.action)];
      if (!t) throw new MarketsError('Unknown trade.');
      if (!m.market || this.now() >= tradingEnds(m)) throw new MarketsError('This market is not trading right now.');
      const amount = Number(body?.amount);
      if (!Number.isFinite(amount) || amount < 0.5 || amount > 100) throw new MarketsError('Trade between 0.5 and 100.');
      if (t.direction.startsWith('usdc')) await this.ensureFunded(key, amount);
      const r = await this.d.chain.swap(this.wallet(key), new PublicKey(m.market), t.direction, Math.floor(amount * 1e6), body?.quotedMinOutput);
      this.d.store.addTrade(m.id, key, t.direction, amount, r.expectedOut / 1e6, r.signature, this.now());
      const text = `${this.d.store.name(key)} ${t.label} for ${amount}: ${m.question}`;
      this.d.store.log(m.id, text);
      this.changed();
      return { signature: r.signature, link: this.txLink(r.signature), received: r.expectedOut / 1e6, fee: r.fee / 1e6 };
    });
  }

  // ---------- the Bookie Booth ----------

  /** Everyone's liquidity positions, valued once every few seconds and shared by all players polling the board. */
  private boardCache: { at: number; value: Promise<{ open: OpenValue[] }> } | null = null;
  private async bookieOpen(): Promise<OpenValue[]> {
    if (this.boardCache && this.now() - this.boardCache.at < 5000) return (await this.boardCache.value).open;
    const value = (async () => {
      const pairs = this.d.store.lpPairs().map((p) => ({ ...p, row: this.d.store.market(p.market_id) })).filter((p) => p.row?.market);
      const marketIds = [...new Set(pairs.map((p) => p.row!.market!))];
      const accounts = new Map(marketIds.map((id, i) => [id, i] as const));
      const loaded = await this.d.chain.markets(marketIds.map((id) => new PublicKey(id)));
      const lps = await this.d.chain.lpPositions(pairs.map((p) => ({ market: new PublicKey(p.row!.market!), owner: this.wallet(p.who).publicKey })));
      const secs = Math.floor(this.now() / 1000);
      const open: OpenValue[] = [];
      pairs.forEach((p, i) => {
        const account = loaded[accounts.get(p.row!.market!)!];
        const pos = account ? position(account, lps[i], secs) : null;
        if (pos) open.push({ who: p.who, marketId: p.market_id, value: pos.value });
      });
      return { open };
    })();
    value.catch(() => { if (this.boardCache?.value === value) this.boardCache = null; });
    this.boardCache = { at: this.now(), value };
    return (await value).open;
  }

  /** The Booth: markets taking liquidity, this player's stake in each, and the bookies' ranking. */
  async bookie(key: string) {
    const secs = Math.floor(this.now() / 1000);
    const rows = this.d.store.recentMarkets(40).filter((r) => r.market && r.kind !== 'race');
    const mineIds = new Set(this.d.store.lpPairs().filter((p) => p.who === key).map((p) => p.market_id));
    for (const id of mineIds) { const r = this.d.store.market(id); if (r?.market && !rows.some((x) => x.id === r.id)) rows.push(r); }
    const accounts = await this.d.chain.markets(rows.map((r) => new PublicKey(r.market!)));
    const owner = this.wallet(key).publicKey;
    const lps = await this.d.chain.lpPositions(rows.map((r) => ({ market: new PublicKey(r.market!), owner })));
    const pools = rows.flatMap((r, i) => {
      const account = accounts[i];
      if (!account) return [];
      const facts = poolFacts(account, secs), mine = position(account, lps[i], secs);
      if (!facts.open && !mine) return [];
      return [{
        id: r.id, question: r.question, kind: r.kind, chanceYes: Math.round(marketState(account, secs).price * 1000) / 10,
        marketEnd: r.marketEnd, poolUsdc: facts.poolUsdc, dailyCostPct: facts.dailyCostPct, costToEndPct: facts.costToEndPct, secondsLeft: facts.secondsLeft,
        canDeposit: facts.open && facts.secondsLeft >= BOOKIE.minSecondsLeft, bookies: this.d.store.lpBookies(r.id).length, mine,
        link: this.explorer(r.market!),
      }];
    });
    const board = leaderboard(this.d.store.lpLedger(), await this.bookieOpen());
    const rank = board.findIndex((b) => b.who === key);
    const me = rank >= 0 ? { ...board[rank], rank: rank + 1 } : null;
    return {
      rules: { minUsdc: BOOKIE.minUsdc, maxUsdc: BOOKIE.maxUsdc, minMinutesLeft: BOOKIE.minSecondsLeft / 60 },
      pools: pools.sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0) || b.secondsLeft - a.secondsLeft),
      me: me ? { rank: me.rank, deposited: me.deposited, returned: me.returned, open: me.open, pnl: me.pnl, pnlPct: me.pnlPct } : null,
      board: board.slice(0, 10).map((b, i) => ({ rank: i + 1, name: this.d.store.name(b.who), deposited: b.deposited, pnl: b.pnl, pnlPct: b.pnlPct, mine: b.who === key })),
      bookies: board.length,
    };
  }

  /** What a deposit or a withdrawal will do, for the confirm step: nothing is signed here. */
  async bookiePreview(key: string, action: 'lpDeposit' | 'lpWithdraw', body: any) {
    const m = this.mustGet(body?.id);
    if (m.kind === 'race' || !m.market) throw new MarketsError('That market is not taking liquidity.');
    const account = (await this.d.chain.markets([new PublicKey(m.market)]))[0];
    if (!account) throw new MarketsError('That market is not on chain.');
    if (action === 'lpDeposit') {
      const usdc = checkDeposit(body?.usdc);
      const facts = poolFacts(account, Math.floor(this.now() / 1000));
      if (!facts.open || facts.secondsLeft < BOOKIE.minSecondsLeft) throw new MarketsError(`This market is too close to its end. Liquidity closes ${BOOKIE.minSecondsLeft / 60} minutes before.`);
      const p = previewDeposit(account, usdc, Math.floor(this.now() / 1000));
      return {
        title: `Be the house: put ${usdc} USDC into this market`, spendUsdc: usdc, description: m.question,
        fee: `You would own about ${p.poolSharePct.toFixed(1)}% of the pool. Bookies are expected to lose money on average: the paper's own estimate is about half of what goes in by the end, spread evenly over the market's life. Swap fees go to the protocol and the market's creator, not to bookies. Solana fees apply.`,
      };
    }
    const percent = checkPercent(body?.percent);
    return { title: `Take out ${percent}% of your liquidity`, spendUsdc: 0, description: m.question, fee: 'You get your share of the pool back as USDC where YES and NO can be paired, and any odd YES or NO tokens stay in your wallet. Solana fees apply.' };
  }

  async bookieDeposit(key: string, body: any) {
    this.limit(key, 'action');
    return this.once(key, body?.requestId, async () => {
      const m = this.mustGet(body?.id);
      if (m.kind === 'race' || !m.market) throw new MarketsError('That market is not taking liquidity.');
      const usdc = checkDeposit(body?.usdc);
      const market = new PublicKey(m.market);
      const account = (await this.d.chain.markets([market]))[0];
      const facts = account ? poolFacts(account, Math.floor(this.now() / 1000)) : null;
      if (!facts?.open || facts.secondsLeft < BOOKIE.minSecondsLeft) throw new MarketsError(`This market is too close to its end. Liquidity closes ${BOOKIE.minSecondsLeft / 60} minutes before.`);
      await this.ensureFunded(key, usdc);
      const sig = await this.d.chain.lpDeposit(this.wallet(key), market, usdc);
      this.d.store.addLp(m.id, key, 'deposit', usdc, 0, null, sig, this.now());
      this.d.store.log(m.id, `${this.d.store.name(key)} became a bookie with ${usdc} USDC on: ${m.question}`);
      this.changed(); this.boardCache = null;
      return { signature: sig, link: this.txLink(sig) };
    });
  }

  async bookieWithdraw(key: string, body: any) {
    this.limit(key, 'action');
    return this.once(key, body?.requestId, async () => {
      const m = this.mustGet(body?.id);
      if (!m.market) throw new MarketsError('That market is not on chain.');
      const percent = checkPercent(body?.percent);
      const market = new PublicKey(m.market), owner = this.wallet(key).publicKey;
      const [lp] = await this.d.chain.lpPositions([{ market, owner }]);
      if (!lp || lp.shares.isZero()) throw new MarketsError('You have no liquidity in this market.');
      const burn = percent === 100 ? lp.shares : lp.shares.muln(percent).divn(100);
      if (burn.isZero()) throw new MarketsError('That is too small to take out.');
      const [tokensBefore, balanceBefore] = await Promise.all([this.d.chain.outcomeTokens(market, owner), this.d.chain.balances(owner)]);
      const sig = await this.d.chain.lpWithdraw(this.wallet(key), market, burn);
      const tokensAfter = await this.d.chain.outcomeTokens(market, owner);
      // The program pays a withdrawal out as YES and NO tokens. Equal amounts of both are worth exactly 1 USDC each pair.
      const gotYes = Math.max(0, tokensAfter.yes - tokensBefore.yes), gotNo = Math.max(0, tokensAfter.no - tokensBefore.no);
      const pair = Math.floor(Math.min(gotYes, gotNo));
      let paired: string | null = null;
      let note: string | null = null, pairedRaw = pair;
      if (pair >= 1) {
        try { paired = await this.d.chain.redeemPair(this.wallet(key), market, pair); }
        catch (e) { pairedRaw = 0; note = 'Your liquidity is out, but turning the YES and NO tokens back into USDC did not go through. They are safe in your wallet.'; console.warn('[markets] pairing after a withdrawal failed:', (e as Error).message?.slice(0, 200)); }
      }
      const balanceAfter = await this.d.chain.balances(owner);
      const account = (await this.d.chain.markets([market]))[0];
      const price = account ? marketState(account, Math.floor(this.now() / 1000)).price : 0.5;
      const leftover = ((gotYes - pairedRaw) * price + (gotNo - pairedRaw) * (1 - price)) / 1e6;
      const back = Math.max(0, balanceAfter.usdc - balanceBefore.usdc);
      this.d.store.addLp(m.id, key, 'withdraw', Math.round(back * 1e6) / 1e6, Math.round(leftover * 1e6) / 1e6, burn.toString(), paired ?? sig, this.now());
      this.d.store.log(m.id, `${this.d.store.name(key)} took ${percent}% out of the pool on: ${m.question}`);
      this.changed(); this.boardCache = null;
      return { signature: sig, link: this.txLink(paired ?? sig), usdc: back, leftoverTokens: leftover, note };
    });
  }

  report(key: string, body: any) {
    this.limit(key, 'action');
    const m = this.mustGet(body?.id);
    const outcome = (['yes', 'no', 'void'] as const).find((o) => o === body?.outcome);
    if (!outcome) throw new MarketsError('Pick YES, NO or VOID.');
    propose(m, key, outcome, this.now(), this.windows());
    this.d.store.saveMarket(m);
    const text = `${this.d.store.name(key)} reported ${outcome.toUpperCase()} for: ${m.question}. Stakers can dispute for ${this.cfg().disputeMinutes} minutes.`;
    this.d.store.log(m.id, text);
    this.changed();
    return { ok: true };
  }

  disputeResult(key: string, body: any) {
    this.limit(key, 'action');
    const m = this.mustGet(body?.id);
    dispute(m, this.d.store.stakes(m.id).some((s) => s.who === key), key, body?.reason, this.now(), this.windows());
    this.d.store.saveMarket(m);
    const text = `${this.d.store.name(key)} disputed the result of: ${m.question}. Stakers vote for ${this.cfg().voteMinutes} minutes.`;
    this.d.store.log(m.id, text);
    this.changed();
    return { ok: true };
  }

  vote(key: string, body: any) {
    this.limit(key, 'action');
    const m = this.mustGet(body?.id);
    const choice = (['yes', 'no', 'void'] as const).find((o) => o === body?.choice);
    if (!choice) throw new MarketsError('Vote YES, NO or VOID.');
    checkVote(m, this.d.store.stakes(m.id).some((s) => s.who === key), this.now());
    this.d.store.vote(m.id, key, choice, this.now());
    return { ok: true };
  }

  // ---------- the settlement loop ----------

  /** Moves every open market forward: launch, decide, resolve on chain, pay everyone. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.maybeStartRace().catch((e) => console.warn(`[markets] race: ${(e as Error).name || 'Error'}`));
      await this.maybeStartRound().catch((e) => console.warn('[markets] round:', (e as Error).message.slice(0, 200)));
      for (const m of this.d.store.openMarkets()) {
        try { await this.step(m); } catch (e) { console.warn(`[markets] ${m.id}: progress paused (${(e as Error).name || 'Error'}: ${String((e as Error).message ?? '').slice(0, 160)})`); }
      }
    } finally { this.ticking = false; }
  }

  private async step(m: MarketRow) {
    const now = this.now();
    if (m.kind === 'race') await this.ensureBeacon(m, now);
    if (m.price?.jup) await this.watchJupiter(m, now);
    const vaultPk = new PublicKey(m.vault);
    // 1. Staking closed: launch the market, or refund when it cannot launch.
    if (!m.market && now >= m.commitEnd && m.phase === 'betting') {
      const v = (await this.d.chain.vaults([vaultPk]))[0];
      if (!v) return;
      const yes = toUsdc(v.yesTotal), no = toUsdc(v.noTotal), odds = yes + no > 0 ? yes / (yes + no) : 0;
      const solo = m.kind === 'price' && (yes > 0) !== (no > 0);
      if (v.launched) {
        m.market=v.market.toBase58();m.phase='trading';this.d.store.saveMarket(m);this.changed();
      } else if (solo && !this.d.sharedWallet) {
        // Nobody took the other side, so nobody's money is at risk. The call still counts, for points.
        m.phase = 'practice';
        this.d.store.saveMarket(m);
        const at = new Date(m.marketEnd).toISOString().slice(11, 16);
        this.d.store.log(m.id, `Only ${yes > 0 ? 'YES' : 'NO'} was called on "${m.question}", so it is a practice round: every stake goes back now, and the call still scores points at ${at} UTC.`);
        this.changed();
      } else if (yes === 0 || no === 0 || yes + no < toUsdc(v.minTotal) || odds < 0.01 || odds > 0.99) {
        m.phase = 'refunding';
        this.d.store.saveMarket(m);
        const text = yes + no === 0
          ? `Nobody called "${m.question}". The next round starts soon.`
          : `Not enough on both sides of "${m.question}". Every stake is being returned.`;
        this.d.store.log(m.id, text);
        this.changed();
      } else if (now > m.marketEnd - LAUNCH_NEEDS_MS) {
        // Earlier tries did not get through in time, and the program refuses a late launch.
        m.phase = 'refunding';
        this.d.store.saveMarket(m);
        this.d.store.log(m.id, `"${m.question}" could not open its live market in time. Every stake is being returned.`);
        this.changed();
      } else {
        const launched = await this.d.chain.launch(this.builder(m.creator), vaultPk);
        m.market = launched.marketPda;
        m.phase = 'trading';
        this.d.store.saveMarket(m);
        const text = `"${m.question}" is now trading at ${Math.round(odds * 100)}% YES. Anyone can buy YES or NO until it ends.`;
        this.d.store.log(m.id, text);
        this.changed();
      }
    }
    if (m.phase === 'refunding') return this.refundAll(m);
    if (m.phase === 'practice') return this.practice(m);
    // 2. Deadlines: reports, disputes, votes, price checks.
    let settlePrice: number | 'missed' | null = null;
    if (m.kind === 'price' && m.price && !m.price.jup && timePhase(m, now) === 'awaiting') {
      const p = await this.d.pyth.settlingPrice(m.price.symbol as FeedSymbol, Math.ceil(m.marketEnd / 1000));
      if (p === 'missed') {
        settlePrice = p;
        this.d.store.log(m.id, `The ${m.price.symbol} price at the deadline was not caught in time, so this question is void and every stake is returned.`);
      } else if (p) {
        settlePrice = p.price;
        this.d.store.log(m.id, `Pyth ${m.price.symbol}/USD was $${p.price.toFixed(4)} at ${new Date(p.publishTime * 1000).toISOString().slice(11, 19)} UTC (target $${m.price.threshold}).`);
      }
    }
    let raceResult: Outcome | null = null;
    if (m.kind === 'race' && m.race && timePhase(m, now) === 'awaiting') {
      const run = specRun(m.race);
      // Real-money races never fall back to the server's own seed: with no beacon they are called off and refunded.
      if (!run && m.race.round !== undefined && this.d.sharedWallet && now > raceStart(m.marketEnd) + BEACON_GRACE_MS) {
        this.d.store.log(m.id, 'The public random number for this race never arrived. The race is called off and stakes are returned.');
        raceResult = 'void';
      } else if (run && now >= raceOver(m.marketEnd, run)) {
        raceResult = run.winner;
        const name = raceSwimmer(run.winner === 'yes' ? m.race.a : m.race.b).name;
        this.d.store.log(m.id, `${name} wins the pool race in ${run.times[run.winner === 'yes' ? 0 : 1].toFixed(2)} s.`);
        this.d.store.log(m.id, `Race seed #${m.race.commit}: ${m.race.seed}${m.race.round !== undefined && m.race.beacon && m.race.beacon !== NO_BEACON ? ` · drand round ${m.race.round}: ${m.race.beacon}` : ''}`);
      }
    }
    const jupResult = m.price?.jup && timePhase(m, now) === 'awaiting' ? await this.jupOutcome(m, now) : null;
    if (advance(m, this.d.store.votes(m.id), now, this.windows(), settlePrice, jupResult ?? raceResult)) {
      this.d.store.saveMarket(m);
      if (m.phase === 'voting') this.d.store.log(m.id, `Stakers are voting on the result of: ${m.question}`);
      if (m.phase === 'decided') {
        const text = `Result for "${m.question}": ${m.outcome?.toUpperCase()}${m.outcome === 'void' ? ' (stakes will be refunded)' : ''}.`;
        this.d.store.log(m.id, text);
        this.changed();
      }
    }
    if (m.phase === 'decided') await this.payOut(m);
  }

  /** Fetches the race's public random number once the race has started. Retried every tick until it arrives. */
  private async ensureBeacon(m: MarketRow, now: number) {
    const race = m.race;
    if (!race || race.round === undefined || race.beacon || now < raceStart(m.marketEnd)) return;
    const value = await (this.d.beacon ?? fetchBeacon)(race.round).catch(() => null);
    if (value) {
      race.beacon = value;
      this.d.store.saveMarket(m);
      this.raceCache = null;
      this.changed();
    } else if (!this.d.sharedWallet && now > raceStart(m.marketEnd) + BEACON_GRACE_MS) {
      // Test money only: the race goes ahead from the server's seed so friends are not left waiting, and says so.
      race.beacon = NO_BEACON;
      race.fallback = true;
      this.d.store.saveMarket(m);
      this.d.store.log(m.id, 'The public random number did not arrive in time, so this test race used the resort seed alone.');
      this.raceCache = null;
      this.changed();
    }
  }

  private async payOut(m: MarketRow) {
    const builder = this.builder(m.creator), vaultPk = new PublicKey(m.vault), now = this.now();
    const onChain=(await this.d.chain.vaults([vaultPk]))[0];
    if(!onChain)throw new MarketsError('The on-chain vault is unavailable.');
    if (m.outcome === 'void') {
      // pm-AMM refunds an unresolved vault once its grace period has passed.
      if (now < m.marketEnd + this.cfg().voidGraceSecs * 1000 + 5000) return;
      if (!this.d.store.claimed(m.id, 'server', 'void')) {
        const sig = onChain.voided ? null : await this.d.chain.voidVault(builder, vaultPk);
        this.d.store.markClaimed(m.id, 'server', 'void', sig, now);
      }
    } else {
      if (!this.d.store.claimed(m.id, 'server', 'resolve')) {
        const market=m.market?(await this.d.chain.markets([new PublicKey(m.market)]))[0]:null;
        if(market?.resolved && market.winningSide!==(m.outcome==='yes'?1:2)) throw new MarketsError('The on-chain result differs from the recorded decision.');
        const sig = market?.resolved ? null : await this.d.chain.resolve(builder, vaultPk, m.outcome!);
        this.d.store.markClaimed(m.id, 'server', 'resolve', sig, now);
      }
      if (!this.d.store.claimed(m.id, 'server', 'settle')) {
        const sig = onChain.settled ? null : await this.d.chain.settle(builder, vaultPk);
        this.d.store.markClaimed(m.id, 'server', 'settle', sig, now);
      }
    }
    // Everyone is paid without having to claim. What each claim paid is measured from the wallet.
    const paid = async (who: string, claim: () => Promise<string | null>) => {
      const owner = this.wallet(who).publicKey, before = (await this.d.chain.balances(owner)).usdc;
      const sig = await claim();
      const usdc = sig ? Math.max(0, Math.round(((await this.d.chain.balances(owner)).usdc - before) * 1e6) / 1e6) : 0;
      return { sig, usdc };
    };
    for (const who of new Set(this.d.store.stakes(m.id).map((s) => s.who))) {
      if (this.d.store.claimed(m.id, who, 'bet')) continue;
      const position=await this.d.chain.position(vaultPk,this.wallet(who).publicKey);
      const r = position ? await paid(who, () => this.d.chain.claimBet(this.wallet(who), vaultPk).catch((e: Error) => (/AlreadyClaimed|NothingToClaim/i.test(e.message) ? null : Promise.reject(e)))) : { sig: null, usdc: 0 };
      this.d.store.markClaimed(m.id, who, 'bet', r.sig, now);
      this.d.store.addPayout({ market_id: m.id, who, kind: 'bet', usdc: r.usdc, at: now });
    }
    if (m.outcome !== 'void' && m.market) {
      for (const who of this.d.store.traders(m.id)) {
        if (this.d.store.claimed(m.id, who, 'winnings')) continue;
        const t = await this.d.chain.outcomeTokens(new PublicKey(m.market), this.wallet(who).publicKey);
        const win = m.outcome === 'yes' ? t.yes : t.no;
        const r = win > 0 ? await paid(who, () => this.d.chain.claimWinnings(this.wallet(who), new PublicKey(m.market!))) : { sig: null, usdc: 0 };
        this.d.store.markClaimed(m.id, who, 'winnings', r.sig, now);
        this.d.store.addPayout({ market_id: m.id, who, kind: 'winnings', usdc: r.usdc, at: now });
      }
    }
    await this.takeArenaFee(m);
    this.announceWinners(m);
    m.phase = 'closed';
    m.closedAt = now;
    this.d.store.saveMarket(m);
    const text = `Paid out: ${m.question}`;
    this.d.store.log(m.id, text);
    this.changed();
  }

  /** One "won" line per player who got back more than they put in, for the arena's celebrations. */
  private announceWinners(m: MarketRow) {
    if (m.outcome === 'void') return;
    for (const [who, net] of this.flows(m)) {
      if (net < 0.01 || isHouse(who)) continue;
      const name = this.d.store.name(who), usdc = Math.round(net * 100) / 100;
      this.d.store.log(m.id, `${name} won ${usdc.toFixed(2)} on "${m.question}"`, this.now(), { kind: 'win', who: name, usdc });
    }
  }

  /** What each player got back minus what they put in on a question, from stakes, trades and payouts. */
  private flows(m: MarketRow): Map<string, number> {
    const flow = new Map<string, number>();
    const add = (who: string, n: number) => flow.set(who, (flow.get(who) ?? 0) + n);
    for (const s of this.d.store.stakes(m.id)) add(s.who, -s.usdc);
    for (const t of this.d.store.trades(m.id)) add(t.who, t.direction.startsWith('usdcTo') ? -t.usdc : t.received);
    for (const p of this.d.store.payouts(m.id)) add(p.who, p.usdc);
    return flow;
  }

  /** The arena keeps ARENA_FEE of each player's profit on a settled question. Losers and break-evens pay nothing. */
  private async takeArenaFee(m: MarketRow) {
    // The arena runs on test money only; a shared (real-money) wallet never takes this path.
    if (this.d.sharedWallet || m.outcome === 'void' || ARENA_FEE <= 0) return;
    const now = this.now(), to = builderKeypair(this.cfg().masterSecret).publicKey;
    for (const [who, net] of this.flows(m)) {
      if (isHouse(who) || this.d.store.claimed(m.id, who, 'fee')) continue;
      // Profit to the cent first, so 6.999999 back on a 5 stake counts as 2.00, not 1.99.
      const fee = Math.floor(Math.max(0, Math.round(net * 100) / 100) * ARENA_FEE * 100 + 1e-6) / 100;
      if (fee < 0.01) continue;
      const sig = await this.d.chain.sendUsdc(playerKeypair(this.cfg().masterSecret, who), to, fee);
      this.d.store.markClaimed(m.id, who, 'fee', sig, now);
      this.d.store.addPayout({ market_id: m.id, who, kind: 'fee', usdc: -fee, at: now });
    }
  }

  /** A practice round: return every stake, then score the call from Pyth at the end time. No money moves. */
  private async practice(m: MarketRow) {
    await this.refundStakes(m);
    const now = this.now();
    if (now < m.marketEnd || !m.price) return;
    if (m.price.jup) {
      const outcome = await this.jupOutcome(m, now);
      if (!outcome) return;
      m.outcome = outcome;
      m.phase = 'closed';
      m.closedAt = now;
      this.d.store.saveMarket(m);
      if (outcome !== 'void') {
        this.d.store.log(m.id, `Practice result for "${m.question}": ${outcome.toUpperCase()}.`);
        this.scorePractice(m, now);
      }
      this.changed();
      return;
    }
    const p = await this.d.pyth.settlingPrice(m.price.symbol as FeedSymbol, Math.ceil(m.marketEnd / 1000));
    if (!p) return;
    m.outcome = p === 'missed' ? 'void' : p.price > m.price.threshold ? 'yes' : 'no';
    m.phase = 'closed';
    m.closedAt = now;
    this.d.store.saveMarket(m);
    if (p === 'missed') this.d.store.log(m.id, `The ${m.price.symbol} price at the deadline was not caught in time, so the practice round "${m.question}" does not count.`);
    else {
      this.d.store.log(m.id, `Pyth ${m.price.symbol}/USD was $${p.price.toFixed(4)} at ${new Date(p.publishTime * 1000).toISOString().slice(11, 19)} UTC (target $${m.price.threshold}).`);
      this.d.store.log(m.id, `Practice result for "${m.question}": ${m.outcome.toUpperCase()}.`);
      this.scorePractice(m, now);
    }
    this.changed();
  }

  private scorePractice(m: MarketRow, now: number) {
    for (const who of new Set(this.d.store.stakes(m.id).filter((s) => s.side === m.outcome && !isHouse(s.who)).map((s) => s.who))) {
      const name = this.d.store.name(who);
      this.d.store.log(m.id, `${name} called it on "${m.question}" (practice round, +1 point)`, now, { kind: 'win', who: name, usdc: 0 });
    }
  }

  // ---------- the arena ----------

  /** When the next round opens for staking: as soon as the current one stops taking stakes. */
  nextRoundAt() {
    const last = this.d.store.lastMarketBy(HOUSE);
    return last ? Math.max(last.commitEnd, this.now()) : this.now();
  }

  /** While people are around, there is always one SOL window taking stakes: the next one to start. */
  private async maybeStartRound() {
    if (this.d.sharedWallet || !this.d.jup) return; // Call It Arena is devnet test money only
    const now = this.now();
    if (!this.arenaCrowd() && ![...this.arenaSeen.values()].some((t) => now - t < ROUND.idleMinutes * 60_000)) return;
    const last = this.d.store.lastMarketBy(HOUSE);
    if (last && last.phase === 'betting' && now < last.commitEnd) return;
    const start = Math.ceil((now + ROUND.leadMs) / JUP_ROUND_MS) * JUP_ROUND_MS;
    if (last?.price?.jup && last.price.jup.start >= start) return;
    const sol = (await this.d.chain.balances(this.builder(HOUSE).publicKey)).sol;
    if (sol < ROUND.minBuilderSol) return;
    // Never take stakes on a round that could not be settled: Jupiter must be answering with its rounds.
    if (!(await this.d.jup.live().catch(() => null))) return;
    this.d.store.seen(HOUSE, 'Call It Arena');
    const created = await this.createMarket(HOUSE, { kind: 'price', jupStart: start, bettingMinutes: (start - this.now()) / 60_000, tradingMinutes: (JUP_ROUND_MS + ROUND.settleMs) / 60_000 });
    await this.coverRound(created.id);
  }

  /** The same test USDC on both sides, so the round launches on pm-AMM even with one player. */
  private async coverRound(id: string) {
    const m = this.d.store.market(id);
    if (!m) return;
    for (const side of ['yes', 'no'] as const) {
      const key = RACE_COVER[side];
      try {
        this.d.store.seen(key, 'the house');
        await this.ensureFunded(key, ROUND.cover);
        const sig = await this.d.chain.betCommit(this.wallet(key), new PublicKey(m.vault), side, ROUND.cover);
        this.d.store.addStake(m.id, { who: key, side, usdc: ROUND.cover, sig, at: this.now() });
        this.changed();
      } catch (e) {
        // The round still runs: as a practice round, or refunded, if one side stays empty.
        console.warn(`[markets] round cover (${side}): ${(e as Error).name || 'Error'}`);
      }
    }
  }

  private jupChance = new Map<string, number>();
  /** While a round's window runs, notes which Jupiter market it is and what Jupiter currently makes of it. */
  private async watchJupiter(m: MarketRow, now: number) {
    const j = m.price!.jup!;
    if (!this.d.jup || now < j.start || now >= j.start + JUP_ROUND_MS) return;
    const live = await this.d.jup.live().catch(() => null);
    if (!live || live.start !== j.start) return;
    if (live.upChance !== null) {
      this.jupChance.set(m.id, live.upChance);
      for (const id of this.jupChance.keys()) if (this.jupChance.size > 8) this.jupChance.delete(id);
    }
    if (j.marketId === live.marketId) return;
    j.marketId = live.marketId;
    this.d.store.saveMarket(m);
    this.changed();
  }

  /** Jupiter's decision on a finished window: null while it is still deciding. */
  private async jupOutcome(m: MarketRow, now: number): Promise<Outcome | null> {
    const j = m.price!.jup!, end = j.start + JUP_ROUND_MS;
    if (now < end) return null;
    if (!j.marketId) {
      this.d.store.log(m.id, `Jupiter did not list the window for "${m.question}", so it is void and every stake is returned.`);
      return 'void';
    }
    const r = await this.d.jup?.result(j.marketId).catch(() => null);
    if (r?.result) {
      if (r.result !== 'void') this.d.store.log(m.id, `Jupiter says SOL went ${r.result === 'yes' ? 'UP' : 'DOWN'} from ${hhmm(j.start)} to ${hhmm(end)} UTC.`);
      return r.result;
    }
    if (now <= end + ROUND.giveUpMs) return null;
    this.d.store.log(m.id, `Jupiter gave no result for "${m.question}", so it is void and every stake is returned.`);
    return 'void';
  }

  private priceCache = new Map<string, { at: number; value: Promise<{ symbol: string; price: number; confidence: number; publishTime: number }> }>();
  /** The live Pyth price, shared for a few seconds, with how old it is. */
  async livePrice(symbol: unknown) {
    const sym = (String(symbol ?? 'SOL').toUpperCase() in FEEDS ? String(symbol ?? 'SOL').toUpperCase() : 'SOL') as FeedSymbol;
    let hit = this.priceCache.get(sym);
    if (!hit || this.now() - hit.at > 4000) {
      const value = this.d.pyth.price(sym).then((p) => ({ symbol: sym, ...p }));
      value.catch(() => this.priceCache.delete(sym));
      this.priceCache.set(sym, (hit = { at: this.now(), value }));
    }
    const p = await hit.value;
    return { ...p, ageSecs: Math.max(0, Math.round(this.now() / 1000 - p.publishTime)), source: 'Pyth PriceUpdateV2 on Solana devnet' };
  }

  leaderboard(limit = 10) {
    const markets = this.d.store.closedMarkets().map((m) => ({
      id: m.id, outcome: m.outcome, closedAt: m.closedAt, practice: !m.market,
      stakes: this.d.store.stakes(m.id), trades: this.d.store.trades(m.id), payouts: this.d.store.payouts(m.id),
    }));
    return scoreboard(markets, isHouse).slice(0, limit).map(({ key, ...s }) => ({ name: this.d.store.name(key), ...s }));
  }

  /** Public numbers: everything counted here happened on Solana devnet through pm-AMM. */
  stats() {
    const t = this.d.store.totals();
    return {
      network: 'Solana devnet (test money)', program: PROGRAM_ID, programLink: explorer(PROGRAM_ID),
      ...t, inArenaNow: this.arenaCrowd(), nextRoundAt: this.nextRoundAt(),
      recent: this.d.store.recentSignatures(12).map((r) => ({ ...r, link: txLink(r.sig) })),
      updatedAt: this.now(),
    };
  }

  /** A small page for link previews in chat apps; it forwards people into the resort with the question open. */
  async sharePage(id: string) {
    const r = this.d.store.market(id);
    const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
    // An arena round is over within minutes, so a shared one opens the arena on the round running now.
    const target = r?.creator === HOUSE ? '/?arena=now' : '/?market=' + encodeURIComponent(id);
    let title = 'Call It Arena: bet on anything with your friends', text = 'Prediction markets on pm-AMM inside a 3D resort. Solana devnet, test money.';
    if (r) {
      const v = (await this.list(null)).find((m) => m.id === id);
      title = r.question;
      text = v ? `YES ${Math.round(v.chanceYes)}% · pot ${v.stakes.pot.toFixed(0)} test USDC · ${v.stakes.people} in · Call It Arena` : 'Call It Arena';
    }
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(text)}"><meta property="og:type" content="website">
<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(text)}">
<meta http-equiv="refresh" content="0;url=${esc(target)}"></head><body><a href="${esc(target)}">Open the question</a></body></html>`;
  }

  private async refundStakes(m: MarketRow) {
    const vaultPk = new PublicKey(m.vault), now = this.now();
    for (const who of new Set(this.d.store.stakes(m.id).map((s) => s.who))) {
      if (this.d.store.claimed(m.id, who, 'refund')) continue;
      const position=await this.d.chain.position(vaultPk,this.wallet(who).publicKey);
      const sig = position ? await this.d.chain.refund(this.wallet(who), vaultPk) : null;
      this.d.store.markClaimed(m.id, who, 'refund', sig, now);
    }
  }

  private async refundAll(m: MarketRow) {
    await this.refundStakes(m);
    const now = this.now();
    m.phase = 'closed';
    m.outcome = 'void';
    m.closedAt = now;
    this.d.store.saveMarket(m);
    this.changed();
  }

  // ---------- the pool race ----------
  // Test money only: none of this runs on a service that signs with the shared mainnet wallet.

  /** Last time each player was at the pool. */
  private readonly poolSeen = new Map<string, number>();
  private startingRace = false;

  /** Races run on the test-money service, or on the real-money one only while its race switch is on. */
  private raceAllowed() { return !this.d.sharedWallet || !!this.d.realRace?.(); }
  private assertTestMoney() {
    if (!this.raceAllowed()) throw new MarketsError('Pool races use test money only.');
  }

  /** When someone is at the pool and no race is running, opens the next one and covers both swimmers. */
  private async maybeStartRace() {
    const now = this.now();
    if (!this.raceAllowed() || this.startingRace || ![...this.poolSeen.values()].some((t) => now - t < RACE.idleMinutes * 60_000)) return;
    const last = this.d.store.lastMarketBy(RACE_HOUSE);
    // One race at a time, and the last result gets its moment before the next one opens.
    const lastRun = last?.race ? specRun(last.race) : null;
    if (last?.race && poolTaken(last, lastRun ? raceOver(last.marketEnd, lastRun) : Infinity, now)) return;
    const builder = this.builder(RACE_HOUSE);
    if ((await this.d.chain.balances(builder.publicKey)).sol < RACE.minBuilderSol) return;
    this.startingRace = true;
    try {
      // Real-money races have no house cover: if one side stays empty, every stake is returned.
      const row = await this.createRace();
      if (!this.d.sharedWallet) await this.coverRace(row);
    } finally { this.startingRace = false; }
  }

  private async createRace(): Promise<MarketRow> {
    this.assertTestMoney();
    const race = drawRace(), question = raceQuestion(race);
    const bettingMs = RACE.bettingMinutes * 60_000, tradingMs = RACE.tradingMinutes * 60_000;
    const created = await this.d.chain.createBetVault(this.builder(RACE_HOUSE), {
      name: question, commitSecs: Math.round(bettingMs / 1000), marketSecs: Math.round(tradingMs / 1000), minTotal: 2, voidGraceSecs: this.cfg().voidGraceSecs,
    });
    const vault = (await this.d.chain.vaults([new PublicKey(created.betVaultPda)]))[0];
    const now = this.now();
    const row: MarketRow = {
      id: randomBytes(4).toString('hex'), vault: created.betVaultPda, market: null, kind: 'race', question, creator: RACE_HOUSE, createdAt: now,
      commitEnd: vault ? vault.commitEndTs.toNumber() * 1000 : now + bettingMs, marketEnd: vault ? vault.marketEndTs.toNumber() * 1000 : now + bettingMs + tradingMs,
      phase: 'betting', proposed: null, disputeUntil: null, disputedBy: null, disputeReason: null, voteUntil: null, outcome: null, price: null, race, closedAt: null,
    };
    // The seed is finished by the public random number published as the race starts: unknowable until then.
    race.round = drandRound(raceStart(row.marketEnd));
    this.d.store.seen(RACE_HOUSE, 'the pool');
    this.d.store.saveMarket(row);
    this.d.store.log(row.id, `the pool asked: ${question}`);
    this.changed();
    return row;
  }

  private async coverRace(m: MarketRow) {
    if (!m.race) return;
    const onA = Math.max(1, Math.min(RACE_COVER.total - 1, Math.round((RACE_COVER.total * m.race.formA) / 100)));
    for (const [side, usdc] of [['yes', onA], ['no', RACE_COVER.total - onA]] as const) {
      const key = RACE_COVER[side];
      try {
        this.d.store.seen(key, 'the house');
        await this.ensureFunded(key, usdc);
        const sig = await this.d.chain.betCommit(this.wallet(key), new PublicKey(m.vault), side, usdc);
        this.d.store.addStake(m.id, { who: key, side, usdc, sig, at: this.now() });
        this.changed();
      } catch (e) {
        // The race still runs: with nobody on one side the stakes are simply returned.
        console.warn(`[markets] race cover (${side}): ${(e as Error).name || 'Error'}`);
      }
    }
  }

  /** The pool is polled every second, so its one market is read apart from the hall's list. */
  private raceCache: { at: number; id: string; value: Promise<[BetVaultAccount | null, MarketAccount | null]> } | null = null;
  private raceAccounts(r: MarketRow) {
    const id = r.id + ':' + (r.market ?? '') + ':' + r.phase, c = this.raceCache;
    if (c && c.id === id && this.now() - c.at < 3000) return c.value;
    const value = (async (): Promise<[BetVaultAccount | null, MarketAccount | null]> => {
      const vault = (await this.d.chain.vaults([new PublicKey(r.vault)]))[0] ?? null;
      const market = r.market ? (await this.d.chain.markets([new PublicKey(r.market)]))[0] ?? null : null;
      return [vault, market];
    })();
    value.catch(() => { if (this.raceCache?.value === value) this.raceCache = null; });
    this.raceCache = { at: this.now(), id, value };
    return value;
  }

  /** The race on show at the pool: the running one, else the last finished one. */
  async race(key: string, watching = false) {
    this.assertTestMoney();
    // Only people at the pool keep new races coming.
    if (watching) this.poolSeen.set(key, this.now());
    const row = this.d.store.lastMarketBy(RACE_HOUSE);
    if (!row?.race) return { now: this.now(), race: null, market: null };
    const [vault, account] = await this.raceAccounts(row);
    const view = this.view(row, vault, account, key);
    const people = new Set(this.d.store.stakes(row.id).filter((s) => !isHouse(s.who)).map((s) => s.who)).size;
    // Until both swimmers have money on them the pool would read 100% to 0%: show form instead.
    const unfunded = view.phase === 'betting' && (!view.stakes.yes || !view.stakes.no);
    const now = this.now();
    return { now, race: { id: row.id, ...raceView(row.race, row.marketEnd, now) }, market: { ...view, chanceYes: unfunded ? row.race.formA : view.chanceYes, stakes: { ...view.stakes, people } } };
  }

  private mustBeRace(body: any) {
    this.assertTestMoney();
    if (this.mustGet(body?.id).kind !== 'race') throw new MarketsError('That is not a pool race.');
  }
  /** A bet while the race is still taking stakes. */
  async raceStake(key: string, body: any) { this.mustBeRace(body); const r = await this.stake(key, body); this.raceCache = null; return r; }
  /** Buying a swimmer's shares once the race is trading on pm-AMM. */
  async raceTrade(key: string, body: any) {
    this.mustBeRace(body);
    if (body?.action !== 'buyYes' && body?.action !== 'buyNo') throw new MarketsError('Pick a swimmer.');
    const r = await this.trade(key, body); this.raceCache = null; return r;
  }
}

export { RuleError };
export type { Outcome };
