import { randomBytes, randomUUID } from 'node:crypto';
import { closedBets, closedPerps } from './closed.js';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { assertFeeTransfers, checkTransaction, SigningRefused, type SigningRules } from './allowlist.js';
import { DEMO_START_MICRO, DemoDesk } from './demo.js';
import type { Chain } from './chain.js';
import { isWalletAddress, readiness, type TradingConfig } from './config.js';
import { bookLevels, isChartRange, isSpotAsset, isToken, marketHistory, spotHistory } from './charts.js';
import { LAMPORTS_PER_SOL, QUOTE_TTL_MS, REFERRAL_SHARE_PERCENT, RENT_EXEMPT_MIN_LAMPORTS } from './constants.js';
import { formatSol, formatUsdc, parseSolToLamports, parseUsdc, splitUsdcFee, usdcFee, type FeeSplit } from './fees.js';
import { assertSignedSame, checkJupiterTransaction, SOL_ALLOWANCE, type GuardRules } from './guard.js';
import { isPerpAsset, Jupiter, JupiterError, USDC_MINT, type PerpAsset } from './jupiter.js';
import type { WalletProvider } from './privy.js';
import { RateLimiter } from './ratelimit.js';
import type { Account, QuoteRow, TradingStore } from './store.js';
import { signInOffer, signInTicket } from './signIn.js';
import { TrendReal } from './trend-real.js';
import { WatchParty } from './watch.js';
import { TradingTV, tvName, tvStation, type Hall, type TvView } from './tv.js';

export class TradingError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'TradingError';
  }
}

export interface Deps {
  config: () => TradingConfig;
  store: TradingStore;
  wallets: WalletProvider;
  chain: Chain;
  jupiter: Jupiter;
  /** Overrides the on-chain guard in tests. */
  guard?: typeof checkJupiterTransaction;
  now?: () => number;
  /** Daily closes for the demo trend bot; tests supply their own. */
  closes?: (asset: 'SOL' | 'ETH' | 'BTC') => Promise<number[]>;
  /** How long the bot waits for Jupiter's keeper before it freezes a player's bot. Tests shorten it. */
  trendTimeoutMs?: number;
}

export type QuoteRequest =
  | { kind: 'predictBuy'; requestId: string; marketId: string; side: 'yes' | 'no'; usdc: string }
  | { kind: 'predictSell' | 'predictClaim'; requestId: string; position: string }
  | { kind: 'perpsOpen'; requestId: string; asset: PerpAsset; side: 'long' | 'short'; usdc: string; leverage: number | string }
  | { kind: 'perpsClose'; requestId: string; position: string }
  | { kind: 'getUsdc'; requestId: string; sol: string }
  | { kind: 'withdraw'; requestId: string; asset: 'SOL' | string; amount: string };

export const JUPITER_KINDS = ['predictBuy', 'predictSell', 'predictClaim', 'perpsOpen', 'perpsClose', 'getUsdc'] as const;
type JupiterKind = (typeof JUPITER_KINDS)[number];
const isJupiterKind = (k: string): k is JupiterKind => (JUPITER_KINDS as readonly string[]).includes(k);

/** What a player sees before confirming. Amounts are strings so nothing is rounded twice. */
export interface QuoteSummary {
  /** Play money: confirmed on the demo desk, with no wallet. */
  demo?: true;
  kind: string;
  hall: Hall | 'wallet';
  title: string;
  /** The market or position name, for the screens. */
  poolName?: string;
  description: string;
  fee: {
    /** Micro-USDC for the halls; lamports would never appear here (withdrawals are free). */
    totalMicro: string;
    treasuryMicro: string;
    referrerMicro: string;
    /** Plain words: what the fee is a percentage of. */
    basis: string;
    basisMicro: string;
    /** A fee from an earlier trade that could not be collected, included in this one. */
    owedMicro?: string;
    referralNote?: string;
    /** Jupiter's own fees, as Jupiter quoted them (perps). */
    jupiterUsd?: string;
  };
  /** USDC the player puts in (micro). */
  spendMicro: string;
  /** SOL the player puts in (lamports): withdrawals and the USDC swap. */
  spendLamports: string;
  /** Extra numbers to show: liquidation price, contracts, expected USDC and so on. */
  details: Record<string, string>;
  expiresAt: number;
  warnings: string[];
}

interface JupiterPayload {
  tx: string;
  kind: JupiterKind;
  execute: { via: 'prediction'; context: unknown } | { via: 'perps'; action: 'increase-position' | 'decrease-position' } | { via: 'rpc'; lastValidBlockHeight: number };
  rules: { maxUsdcOut: string; maxSolOut: string; allowKeeperSigner: boolean };
  fee: { treasury: string; referrer: string; owed: string };
}
interface WithdrawPayload { txs: string[]; blockhash: string; lastValidBlockHeight: number; expected: Record<string, string>; withdrawTo: string; tokenDestinations?: string[] }

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/;
const POSITION = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DAY = (t: number) => new Date(t).toISOString().slice(0, 10);
const USD_DAY = (t: number) => 'usd:' + DAY(t);
const MICRO = 1_000_000n;

export class TradingService {
  private readonly now: () => number;
  private readonly limiter: RateLimiter;
  /** One set of screens per hall. */
  readonly tvs: Record<Hall, TradingTV> = { predict: new TradingTV(), perps: new TradingTV() };
  /** Game names from Nakama, for the hall screens. */
  private readonly names = new Map<string, string>();
  private readonly guard: typeof checkJupiterTransaction;

  /** Play-money accounts. It is given no wallet provider and no chain. */
  readonly demo: DemoDesk;
  /** The real-money Trend bot. Does nothing unless the owner has switched it on. */
  readonly trendReal: TrendReal;
  readonly watch: WatchParty;

  constructor(private readonly d: Deps) {
    this.now = d.now ?? Date.now;
    this.limiter = new RateLimiter(this.now);
    this.guard = d.guard ?? checkJupiterTransaction;
    this.demo = new DemoDesk({ db: d.store.db, jupiter: d.jupiter, config: d.config, now: this.now, closes: d.closes });
    this.watch = new WatchParty({ db: d.store.db, ledger: this.demo.ledger(), now: this.now, hosts: () => this.config.watchHosts });
    this.trendReal = new TrendReal({ service: this, store: d.store, jupiter: d.jupiter, config: d.config, now: this.now, closes: d.closes, timeoutMs: d.trendTimeoutMs });
  }

  /** Remembers the player's game name (from their Nakama account) for the screens. */
  seen(userId: string, username: string | undefined) {
    if (username) {
      const name = tvName(username);
      if (this.names.get(userId) !== name) {
        this.names.set(userId, name);
        this.demo.setName(userId, name);
      }
    }
    if (this.names.size > 20_000) this.names.clear();
  }

  private tvNameOf(userId: string) {
    return this.names.get(userId) ?? 'A player';
  }

  private get config() {
    return this.d.config();
  }

  // ---------- the hall screens ----------

  setTvShare(userId: string, on: unknown) {
    this.d.store.setTvShare(userId, on === true);
    if (on !== true) for (const tv of Object.values(this.tvs)) tv.hide(userId);
    this.board.at = -Infinity;
    return { tvShare: on === true };
  }

  /** What the player at a desk is doing, shown on that hall's screens. Text comes from server data only. */
  async tvPresent(userId: string, body: { hall?: unknown; view?: unknown; quoteId?: unknown; station?: unknown; subject?: unknown }) {
    const hall: Hall = body?.hall === 'perps' ? 'perps' : 'predict';
    const tv = this.tvs[hall];
    const station = tvStation(body?.station);
    if (!this.d.store.tvShare(userId)) {
      const taken = !!station && !tv.claim(userId, station, this.now(), true);
      return { shown: false, taken };
    }
    const view = String(body?.view ?? '') as TvView;
    let line: string, detail: string | undefined;
    switch (view) {
      case 'markets': line = 'is browsing the markets'; break;
      case 'forecast': line = 'is watching the BTC 15-minute round'; break;
      case 'trade': line = 'is setting up a trade'; break;
      case 'bets': line = 'is checking their bets'; break;
      case 'positions': line = 'is checking their positions'; break;
      case 'wallet': line = 'is checking their wallet'; break;
      case 'referral': line = 'is looking at referrals'; break;
      case 'closed': line = 'is looking back at past trades'; break;
      case 'quote': {
        const q = this.d.store.quote(String(body?.quoteId ?? ''));
        if (!q || q.user_id !== userId || q.kind === 'withdraw' || q.kind === 'getUsdc') { line = 'is at the desk'; break; }
        const s = JSON.parse(q.summary) as QuoteSummary;
        line = `is about to ${s.title.charAt(0).toLowerCase()}${s.title.slice(1)}`;
        break;
      }
      default: throw new TradingError('Bad request.');
    }
    const shown = tv.present(userId, { name: this.tvNameOf(userId), line, detail, at: this.now() }, station);
    return { shown, taken: !shown };
  }

  tvLeave(userId: string) {
    for (const tv of Object.values(this.tvs)) tv.leave(userId);
    return { shown: false };
  }

  /**
   * What Jupiter says for a screen. A reading that has aged is handed out at once while a new one is fetched
   * behind it, so a player never stares at "Connecting…" while Jupiter answers (it can take seconds).
   */
  private screenFeed = new Map<string, { at: number; value: any }>();
  private screenLoading = new Map<string, Promise<any>>();
  private async feed<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.screenFeed.get(key);
    const age = hit ? this.now() - hit.at : Infinity;
    if (hit && age < 5_000) return hit.value;
    let loading = this.screenLoading.get(key);
    if (!loading) {
      loading = load().then((value) => { this.screenFeed.set(key, { at: this.now(), value }); return value; }).finally(() => this.screenLoading.delete(key));
      loading.catch(() => undefined);
      this.screenLoading.set(key, loading);
    }
    if (hit && age < 10 * 60_000) return hit.value;
    return loading;
  }

  /** Reads both halls' screens once now and keeps them fresh, so the first player in finds them ready. */
  warmScreens(everyMs = 10_000): () => void {
    const run = () => { void this.predictScreens().catch(() => undefined); void this.perpsScreens().catch(() => undefined); };
    run();
    const timer = setInterval(run, everyMs);
    timer.unref?.();
    return () => clearInterval(timer);
  }

  private board: { at: number; rows: { name: string; pnlUsd: number; wins: number; bets: number }[] } = { at: -Infinity, rows: [] };
  /** The Prediction Hall's leaderboard: test money only, and nobody who keeps their activity off the screens. */
  private leaderboard() {
    if (this.now() - this.board.at >= 3_000) {
      const rows = this.demo.leaders('predict').filter((r) => this.d.store.tvShare(r.userId)).slice(0, 6);
      this.board = { at: this.now(), rows: rows.map((r) => ({ name: r.name, pnlUsd: r.micro / 1e6, wins: r.wins, bets: r.total })) };
    }
    return this.board.rows;
  }

  /** Everything the Prediction Hall's screens show: the leaderboard, live Jupiter markets, the BTC round, trades. */
  async predictScreens() {
    const j = this.d.jupiter;
    const { trending, forecast, trades } = await this.feed('predict', async () => {
      const [trending, forecast, trades] = await Promise.all([
        j.category('crypto-live',20).catch(() => []),
        j.forecast().catch(() => null),
        j.trades().catch(() => []),
      ]);
      return { trending, forecast, trades };
    });
    return {
      ...this.tvs.predict.snapshot(this.now()),
      hall: 'predict' as const,
      trading: readiness(this.config).trading,
      updatedAt: this.now(),
      // Near-certain markets (above 97% or below 3%) teach nothing on a big screen: they are left out.
      markets: trending.map((e) => ({
        eventId: e.eventId, title: e.title, category: e.category, volumeUsd: e.volumeUsd, volume24hUsd: e.volume24hUsd, closeTime: e.closeTime, isLive: e.isLive,
        markets: e.markets.filter((m) => m.tradable && m.yes > 0.03 && m.yes < 0.97).sort((a, b) => b.yes - a.yes).slice(0, 4).map((m) => ({ marketId: m.marketId, title: m.title, yes: m.yes, buyYesUsd: m.buyYesUsd, buyNoUsd: m.buyNoUsd })),
      })).filter((e) => e.markets.length).slice(0, 10),
      forecast,
      trades,
      leaders: this.leaderboard(),
    };
  }

  /** Everything the Perps Arena's screens show: live prices, pool state, top traders. */
  async perpsScreens() {
    const j = this.d.jupiter;
    const { markets, jlp, top } = await this.feed('perps', async () => {
      const [markets, jlp, top] = await Promise.all([j.perpMarkets().catch(() => []), j.jlp().catch(() => null), j.topTraders('SOL').catch(() => [])]);
      return { markets, jlp, top };
    });
    return {
      ...this.tvs.perps.snapshot(this.now()),
      hall: 'perps' as const,
      trading: readiness(this.config).trading,
      updatedAt: this.now(),
      markets,
      jlp,
      // Wallets on Jupiter's public leaderboard appear shortened, never in full.
      topTraders: top.map((t) => ({ trader: t.owner.slice(0, 4) + '…' + t.owner.slice(-4), pnlUsd: t.pnlUsd, volumeUsd: t.volumeUsd })),
    };
  }

  // ---------- accounts ----------

  /** Per-player rate limits. Every request counts against `requestsPerMinute`; signing also against `signsPerMinute`. */
  limit(userId: string, bucket: 'request' | 'quote' | 'sign' | 'link') {
    const l = this.config.limits;
    const max = bucket === 'request' ? l.requestsPerMinute : bucket === 'quote' ? 20 : bucket === 'sign' ? l.signsPerMinute : 5;
    if (!this.limiter.allow(`${bucket}:${userId}`, max)) throw new TradingError('Too many requests. Wait a minute and try again.', 429);
  }

  status(userId: string) {
    const c = this.config;
    const r = readiness(c);
    const a = this.d.store.account(userId);
    return {
      ready: r,
      privyAppId: c.privyAppId || null,
      account: a ? this.publicAccount(a) : null,
      tvShare: this.d.store.tvShare(userId),
      demo: { startMicro: String(DEMO_START_MICRO) },
      fees: {
        predictPercent: (feeBps(c.predictFeeBps) / 100).toString(),
        perpsPercent: (feeBps(c.perpsFeeBps) / 100).toString(),
        referralSharePercent: REFERRAL_SHARE_PERCENT.toString(),
      },
      limits: { maxTradeUsd: c.limits.maxTradeUsd, maxDailyUsd: c.limits.maxDailyUsd, maxLeverage: c.limits.maxLeverage, maxDailySol: c.limits.maxDailySol },
    };
  }

  private publicAccount(a: Account) {
    const referrer = a.referred_by ? this.d.store.account(a.referred_by) : undefined;
    return {
      address: a.address,
      adult: !!a.adult_at,
      riskAccepted: !!a.risk_at,
      referralCode: a.referral_code,
      referredBy: referrer ? referrer.referral_code : null,
      withdrawAddress: a.withdraw_address,
      referrals: this.d.store.referralTotals(a.user_id),
      spentTodayMicro: this.d.store.spentToday(a.user_id, USD_DAY(this.now())).toString(),
      owedFeeMicro: this.d.store.owedFee(a.user_id).toString(),
    };
  }

  private requireAccount(userId: string): Account {
    const a = this.d.store.account(userId);
    if (!a) throw new TradingError('Link a Privy wallet first.', 409);
    return a;
  }

  /** A fresh Privy login is required for every action that moves money, not just a game sign-in. */
  /** Used by the Trend bot's consent step: proves the player is signed in to Privy as this wallet's owner. */
  async assertPrivyOwner(userId: string, token: unknown): Promise<void> {
    return this.requirePrivy(this.requireAccount(userId), token);
  }

  /** Confirms a quote the Trend bot made for a player who opted in. Same guard, limits, audit and fee as a hand-made trade. */
  confirmForBot(userId: string, quoteId: string) {
    return this.confirm(userId, { quoteId }, true);
  }

  private async requirePrivy(a: Account, token: unknown): Promise<void> {
    const { privyUserId } = await this.d.wallets.verifyAccessToken(String(token ?? ''));
    if (privyUserId !== a.privy_user_id) throw new TradingError('That Privy login does not own this wallet.', 403);
  }

  signInOffer() { return signInOffer(this.config); }

  /** Before there is a game account: turns a Privy login with an email into a sign-in ticket. */
  async signIn(privyToken: unknown) {
    if (!signInOffer(this.config).required) throw new TradingError('Email sign-in is not set up on this server.', 503);
    const { privyUserId } = await this.d.wallets.verifyAccessToken(String(privyToken ?? ''));
    if (!this.limiter.allow(`sign-in:${privyUserId}`, 10)) throw new TradingError('Too many sign-ins. Wait a minute and try again.', 429);
    if (!(await this.d.wallets.hasEmail(privyUserId))) throw new TradingError('Accounts here need an email. Sign in with your email.', 403);
    return signInTicket(this.config.signInSecret, privyUserId, this.now());
  }

  async link(userId: string, privyToken: unknown) {
    const c = this.config;
    if (!readiness(c).wallets || !c.privySignerId || !c.privyPolicyId) throw new TradingError('Wallets are not set up on this server yet.', 503);
    const { privyUserId } = await this.d.wallets.verifyAccessToken(String(privyToken ?? ''));
    const existing = this.d.store.account(userId);
    if (existing) {
      if (existing.privy_user_id !== privyUserId) throw new TradingError('This game account is already linked to a different Privy login.', 409);
      return this.publicAccount(existing);
    }
    if (this.d.store.accountByPrivy(privyUserId)) throw new TradingError('That Privy login is already linked to another game account.', 409);
    const key = ('afterlife-sol-' + privyUserId).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64);
    const w = await this.d.wallets.createWallet(privyUserId, key);
    if (!isWalletAddress(w.address)) throw new TradingError('Privy returned an unexpected wallet address.', 502);
    let code = '';
    for (let i = 0; i < 5 && (!code || this.d.store.accountByCode(code)); i++) code = referralCode();
    this.d.store.insertAccount({ user_id: userId, privy_user_id: privyUserId, wallet_id: w.walletId, address: w.address, referral_code: code }, this.now());
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'link-wallet', status: 'ok', details: { address: w.address } });
    return this.publicAccount(this.d.store.account(userId)!);
  }

  acknowledge(userId: string, body: { adult?: unknown; risk?: unknown }) {
    const a = this.requireAccount(userId);
    if (body.adult !== true || body.risk !== true) throw new TradingError('Confirm that you are 18 or older and that you understand the risks.');
    this.d.store.acknowledge(userId, this.now());
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'accept-age-and-risk', status: 'ok' });
    return this.publicAccount(this.d.store.account(a.user_id)!);
  }

  setReferrer(userId: string, code: unknown) {
    const a = this.requireAccount(userId);
    const c = String(code ?? '').trim().toUpperCase();
    if (a.referred_by) throw new TradingError('You already have a referrer.');
    const r = /^[A-Z2-9]{8}$/.test(c) ? this.d.store.accountByCode(c) : undefined;
    if (!r) throw new TradingError('No player has that referral code.');
    if (r.user_id === userId) throw new TradingError('You cannot refer yourself.');
    if (r.referred_by === userId) throw new TradingError('That player was referred by you.');
    const signed = this.d.store.db.prepare("SELECT 1 FROM quotes WHERE user_id = ? AND status = 'confirmed'").get(userId);
    if (signed) throw new TradingError('A referral code can only be added before your first trade.');
    if (!this.d.store.setReferrer(userId, r.user_id)) throw new TradingError('You already have a referrer.');
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'set-referrer', status: 'ok', details: { code: c } });
    return this.publicAccount(this.d.store.account(userId)!);
  }

  async setWithdrawAddress(userId: string, body: { address?: unknown; confirmAddress?: unknown; privyToken?: unknown }) {
    const a = this.requireAccount(userId);
    await this.requirePrivy(a, body.privyToken);
    const address = String(body.address ?? '').trim();
    if (address !== String(body.confirmAddress ?? '').trim()) throw new TradingError('The two addresses do not match.');
    if (!isWalletAddress(address)) throw new TradingError('That is not a normal Solana wallet address.');
    if (address === a.address) throw new TradingError('That is your game wallet. Enter the wallet you want to withdraw to.');
    this.d.store.setWithdrawAddress(userId, address, this.now());
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'set-withdraw-address', status: 'ok', details: { address } });
    return this.publicAccount(this.d.store.account(userId)!);
  }

  async wallet(userId: string) {
    const a = this.requireAccount(userId);
    const [sol, tokens] = await Promise.all([this.d.chain.balance(a.address), this.d.chain.tokenBalances(a.address)]);
    return {
      address: a.address,
      solLamports: sol.toString(),
      usdcMicro: (tokens.find((t) => t.mint === USDC_MINT)?.amount ?? 0n).toString(),
      tokens: tokens.filter((t) => t.amount > 0n).map((t) => ({ mint: t.mint, amount: t.amount.toString(), decimals: t.decimals })),
    };
  }

  // ---------- reading markets and positions ----------

  predictMarkets(category: unknown) {
    const c = String(category ?? 'trending');
    return c === 'trending' ? this.d.jupiter.trending(20) : this.d.jupiter.category(c, 20);
  }

  forecast() {
    return this.d.jupiter.forecast();
  }

  /** A market's chance of Yes over time, or a coin's price for the up/down rounds. */
  async predictChart(body: { kind?: unknown; token?: unknown; range?: unknown; asset?: unknown; minutes?: unknown }) {
    if (body?.kind === 'spot') {
      if (!isSpotAsset(body.asset)) throw new TradingError('Pick BTC, ETH or SOL.');
      return { points: await spotHistory(body.asset, Number(body.minutes), this.now()).catch(() => { throw new TradingError('Price history is not available right now.'); }) };
    }
    if (!isToken(body?.token)) throw new TradingError('This market has no price history.');
    const range = isChartRange(body.range) ? body.range : '1d';
    return { points: await marketHistory(body.token, range, this.now()).catch(() => { throw new TradingError('Price history is not available right now.'); }) };
  }

  /** The best bids on each side of a market. */
  async predictBook(marketId: unknown) {
    if (typeof marketId !== 'string' || !/^[A-Za-z0-9_-]{3,60}$/.test(marketId)) throw new TradingError('Pick a market.');
    const book = await this.d.jupiter.orderbook(marketId).catch(() => null);
    return { yes: bookLevels(book?.yes), no: bookLevels(book?.no) };
  }

  private checks = new Map<string, { at: number; value: Promise<{ ok: boolean; reason?: string }> }>();
  /**
   * Whether Jupiter could fill this real bet right now, asked while the ticket is open so a shortage of shares is shown
   * before the player presses the button. It only asks for an unsigned order: nothing is signed, sent or reserved.
   * Anything other than a clear refusal about the market answers ok, and the normal checks run when they bet.
   */
  async predictCheck(userId: string, body: { marketId?: unknown; side?: unknown; usdc?: unknown }) {
    const usdc = parseUsdc(String(body?.usdc ?? '')), side = body?.side;
    const marketId = typeof body?.marketId === 'string' && /^[A-Za-z0-9_-]{3,120}$/.test(body.marketId) ? body.marketId : '';
    if (!marketId || !usdc || usdc < 5n * MICRO || (side !== 'yes' && side !== 'no') || !readiness(this.config).trading) return { ok: true };
    const a = this.requireAccount(userId);
    const key = `${a.address}:${marketId}:${side}:${usdc}`, now = this.now();
    const hit = this.checks.get(key);
    if (hit && now - hit.at < 8000) return hit.value;
    for (const [k, v] of this.checks) if (now - v.at >= 8000) this.checks.delete(k);
    const value = (async () => {
      try {
        const m = await this.d.jupiter.market(marketId);
        if (!m.tradable) return { ok: false, reason: 'This market is not taking bets right now.' };
        mustTx(await this.d.jupiter.buildOrder({ ownerPubkey: a.address, marketId: m.marketId, isYes: side === 'yes' || m.provider === 'bisonfi', isBuy: true, depositAmount: usdc.toString() }));
        return { ok: true };
      } catch (e) {
        const message = String((e as Error)?.message ?? '');
        return /shares|liquidity|not (taking|accepting)|market (is )?(closed|expired|resolved)/i.test(message) ? { ok: false, reason: message.slice(0, 160) } : { ok: true };
      }
    })();
    this.checks.set(key, { at: now, value });
    return value;
  }

  async predictPositions(userId: string) {
    const a = this.requireAccount(userId);
    const rows = await this.d.jupiter.positions(a.address);
    return rows.map((p: any) => ({
      position: String(p.pubkey ?? p.positionPubkey ?? ''),
      marketId: String(p.marketId ?? ''),
      title: String(p.marketMetadata?.title ?? p.market?.title ?? p.marketTitle ?? p.marketId ?? '').slice(0, 80),
      eventTitle: String(p.eventMetadata?.title ?? p.eventTitle ?? '').slice(0, 80),
      side: p.isYes === false ? 'no' : 'yes',
      contracts: Number(p.contractsDecimal ?? p.contracts ?? 0),
      contractsMicro: /^\d{1,30}$/.test(String(p.contractsMicro ?? '')) ? String(p.contractsMicro) : String(Math.floor(Number(p.contractsDecimal ?? p.contracts ?? 0) * 1e6)),
      costUsd: Number(p.totalCostUsd ?? 0) / 1e6,
      valueUsd: Number(p.valueUsd ?? 0) / 1e6,
      // After fees, as the perps list shows it: what the player would really get.
      pnlUsd: Number(p.pnlUsdAfterFees ?? p.pnlUsd ?? 0) / 1e6,
      claimable: !!p.claimable,
      claimed: !!p.claimed,
    })).filter((p: { position: string }) => POSITION.test(p.position));
  }

  perpsMarkets() {
    return this.d.jupiter.perpMarkets();
  }

  async perpsPositions(userId: string) {
    const a = this.requireAccount(userId);
    return this.d.jupiter.perpPositions(a.address);
  }

  async predictClosed(userId: string) {
    return closedBets(await this.d.jupiter.history(this.requireAccount(userId).address));
  }

  async perpsClosed(userId: string) {
    return closedPerps(await this.d.jupiter.perpTrades(this.requireAccount(userId).address));
  }

  // ---------- quotes ----------

  private ensureTradingOn() {
    const r = readiness(this.config);
    if (!r.trading) throw new TradingError('Real trading is switched off on this server: the owner has not finished setup or has paused it.', 503);
  }

  async quote(userId: string, req: QuoteRequest): Promise<{ quoteId: string; status: string; summary: QuoteSummary }> {
    this.limit(userId, 'quote');
    if (!req || typeof req.requestId !== 'string' || !REQUEST_ID.test(req.requestId)) throw new TradingError('Bad request.');
    const again = this.d.store.quoteByRequest(userId, req.requestId);
    if (again) return this.quoteResult(again);
    this.ensureTradingOn();
    const a = this.requireAccount(userId);
    if (!a.adult_at || !a.risk_at) throw new TradingError('Confirm your age and read the risk notice first.', 409);
    if (this.d.store.signingInProgress(userId)) throw new TradingError('Another action is still being signed. Wait for it to finish.', 409);
    this.d.store.expireQuotes(this.now());
    if (req.kind === 'withdraw') return this.quoteWithdraw(userId, a, req);
    if (!isJupiterKind(req.kind)) throw new TradingError('Unknown action.');
    try {
      return await this.quoteJupiter(userId, a, req as Exclude<QuoteRequest, { kind: 'withdraw' }>);
    } catch (e) {
      if (e instanceof JupiterError) throw new TradingError(e.message, e.status);
      if (e instanceof SigningRefused) {
        this.d.store.audit({ at: this.now(), user_id: userId, action: 'quote-' + req.kind, status: 'refused', details: { problems: e.problems } });
        throw new TradingError('The server refused this transaction because it failed a safety check. Nothing was signed.', 502);
      }
      throw e;
    }
  }

  private async quoteJupiter(userId: string, a: Account, req: Exclude<QuoteRequest, { kind: 'withdraw' }>) {
    const c = this.config;
    const j = this.d.jupiter;
    const owner = a.address;
    const warnings: string[] = [];
    const details: Record<string, string> = {};
    let hall: QuoteSummary['hall'] = 'predict';
    let built: any, tx: string, execute: JupiterPayload['execute'];
    let spendMicro = 0n, spendLamports = 0n, basisMicro = 0n, bps = 0, basis = '';
    let maxUsdcOut = 0n, maxSolOut = SOL_ALLOWANCE, keeper = false;
    let title: string, description: string, poolName: string | undefined;
    let jupiterUsd: string | undefined;
    const usdcHeld = async () => (await this.d.chain.tokenBalances(owner)).find((t) => t.mint === USDC_MINT)?.amount ?? 0n;

    switch (req.kind) {
      case 'predictBuy': {
        const usdc = parseUsdc(req.usdc);
        if (!usdc) throw new TradingError('Enter the USDC amount as a number, for example 10.');
        if (usdc < 5n * MICRO) throw new TradingError('The smallest prediction is 5 USDC (Jupiter’s minimum).');
        this.checkTradeSize(usdc);
        if (req.side !== 'yes' && req.side !== 'no') throw new TradingError('Pick YES or NO.');
        const m = await j.market(String(req.marketId));
        if (!m.tradable) throw new TradingError('That market is not taking orders right now.');
        const price = req.side === 'yes' ? m.buyYesUsd : m.buyNoUsd;
        built = await j.buildOrder({ ownerPubkey: owner, marketId: m.marketId, isYes: req.side === 'yes' || m.provider === 'bisonfi', isBuy: true, depositAmount: usdc.toString() });
        tx = mustTx(built);
        execute = { via: 'prediction', context: built.execution?.context ?? null };
        spendMicro = usdc; basisMicro = usdc; bps = feeBps(c.predictFeeBps); maxUsdcOut = usdc;
        basis = `${bps / 100}% of the USDC you stake`;
        poolName = m.title;
        const side = m.provider === 'bisonfi' ? (/-DOWN$/.test(m.marketId) ? 'DOWN' : 'UP') : req.side.toUpperCase();
        title = `Buy ${side} on ${m.title}`;
        description = `Stake ${formatUsdc(usdc)} USDC on ${side} for “${m.title}” at about $${price.toFixed(2)} a contract. A winning contract pays $1.`;
        if (price > 0) details.contracts = (Number(usdc) / 1e6 / price).toFixed(2);
        details.price = price.toFixed(3);
        break;
      }
      case 'predictSell':
      case 'predictClaim': {
        const positions = await this.predictPositions(userId);
        const p = positions.find((x: { position: string }) => x.position === String(req.position));
        if (!p) throw new TradingError('That is not one of your positions.', 404);
        poolName = p.title;
        if (req.kind === 'predictClaim') {
          if (!p.claimable) throw new TradingError('That position has nothing to claim.');
          built = await j.buildClaim(p.position, owner);
          title = `Claim your winnings on ${p.title}`;
          description = `Collect $1 for each winning contract on “${p.title}”.`;
        } else {
          const contractsMicro = BigInt(p.contractsMicro);
          if (contractsMicro <= 0n) throw new TradingError('That position holds no contracts.');
          built = await j.buildOrder({ ownerPubkey: owner, marketId: p.marketId, isYes: p.side === 'yes', isBuy: false, positionPubkey: p.position, contractsMicro: contractsMicro.toString() });
          title = `Sell your ${p.side.toUpperCase()} on ${p.title}`;
          description = `Sell all ${p.contracts.toFixed(2)} contracts on “${p.title}” at the market price (about $${p.valueUsd.toFixed(2)} now).`;
        }
        tx = mustTx(built);
        execute = { via: 'prediction', context: built.execution?.context ?? null };
        basis = 'No desk fee on sells and claims';
        break;
      }
      case 'perpsOpen': {
        hall = 'perps';
        if (!isPerpAsset(req.asset)) throw new TradingError('Pick SOL, ETH or BTC.');
        if (req.side !== 'long' && req.side !== 'short') throw new TradingError('Pick long or short.');
        const usdc = parseUsdc(req.usdc);
        if (!usdc) throw new TradingError('Enter the USDC collateral as a number, for example 20.');
        if (usdc < 10n * MICRO) throw new TradingError('Jupiter needs at least 10 USDC of collateral for a new position.');
        this.checkTradeSize(usdc);
        const leverage = Math.round(Number(req.leverage) * 10) / 10;
        if (!Number.isFinite(leverage) || leverage < 1.1 || leverage > c.limits.maxLeverage) throw new TradingError(`Choose leverage between 1.1× and ${c.limits.maxLeverage}×.`);
        built = await j.buildIncrease({ walletAddress: owner, asset: req.asset, side: req.side, usdcMicro: usdc, leverage });
        tx = mustTx(built, 'serializedTxBase64');
        execute = { via: 'perps', action: 'increase-position' };
        keeper = true;
        const q = built.quote ?? {};
        const size = parseUsdc(String(q.positionSizeUsd ?? '')) ?? usdc * BigInt(Math.round(leverage * 10)) / 10n;
        spendMicro = usdc; basisMicro = size; bps = feeBps(c.perpsFeeBps); maxUsdcOut = usdc;
        basis = `${bps / 100}% of the position size`;
        poolName = `${req.asset}-PERP`;
        title = `Open a ${leverage}× ${req.side} on ${req.asset}`;
        description = `${req.side === 'long' ? 'Long' : 'Short'} ${req.asset} with ${formatUsdc(usdc)} USDC at ${leverage}×: a $${formatUsdc(size)} position.`;
        for (const [k, label] of [['entryPriceUsd', 'entry'], ['liquidationPriceUsd', 'liquidation'], ['positionSizeUsd', 'size'], ['openFeeUsd', 'jupiterOpenFee'], ['priceImpactFeeUsd', 'priceImpactFee']] as const)
          if (q[k] != null) details[label] = String(q[k]);
        jupiterUsd = q.openFeeUsd != null ? String((Number(q.openFeeUsd) + Number(q.priceImpactFeeUsd ?? 0)).toFixed(4)) : undefined;
        break;
      }
      case 'perpsClose': {
        hall = 'perps';
        const positions = await j.perpPositions(owner, true);
        const p = positions.find((x) => x.positionPubkey === String(req.position));
        if (!p) throw new TradingError('That is not one of your open positions.', 404);
        built = await j.buildClose(owner, p.positionPubkey);
        tx = mustTx(built, 'serializedTxBase64');
        execute = { via: 'perps', action: 'decrease-position' };
        keeper = true;
        basisMicro = BigInt(Math.round(p.sizeUsd * 1e6)); bps = feeBps(c.perpsFeeBps);
        basis = `${bps / 100}% of the position size`;
        poolName = `${p.asset}-PERP`;
        title = `Close your ${p.asset} ${p.side}`;
        description = `Close the whole ${p.leverage.toFixed(1)}× ${p.asset} ${p.side} ($${p.sizeUsd.toFixed(2)}) and receive USDC. P&L now: ${p.pnlUsd >= 0 ? '+' : ''}$${p.pnlUsd.toFixed(2)}.`;
        break;
      }
      case 'getUsdc': {
        hall = 'wallet';
        const lamports = parseSolToLamports(String(req.sol ?? ''));
        if (!lamports || lamports <= 0n) throw new TradingError('Enter the SOL amount as a number, for example 0.2.');
        const balance = await this.d.chain.balance(owner);
        if (lamports + 10_000_000n > balance) throw new TradingError('Keep about 0.01 SOL in the wallet for network fees.');
        const s = await j.swapToUsdc(owner, lamports);
        tx = s.transaction;
        execute = { via: 'rpc', lastValidBlockHeight: s.lastValidBlockHeight };
        spendLamports = lamports; maxSolOut = lamports + SOL_ALLOWANCE;
        basis = 'No desk fee';
        title = `Swap ${formatSol(lamports).replace(/\.?0+$/, '')} SOL for USDC`;
        description = `Swap SOL for at least ${formatUsdc(s.outUsdcMicro)} USDC through Jupiter.`;
        details.minUsdc = formatUsdc(s.outUsdcMicro);
        break;
      }
    }

    // The desk fee, plus anything owed from an earlier trade.
    const owed = this.d.store.owedFee(userId);
    const fee = usdcFee(basisMicro, bps) + owed;
    const referrer = a.referred_by ? this.d.store.account(a.referred_by) : undefined;
    let split: FeeSplit = { total: 0n, treasury: 0n, referrer: 0n };
    if (fee > 0n) {
      const refAta = referrer ? usdcAta(referrer.address) : null;
      split = splitUsdcFee(fee, referrer ? { hasUsdcAccount: !!(await this.d.chain.connection.getAccountInfo(refAta!).catch(() => null)) } : null);
    }

    // The player must hold the stake plus the fee in USDC (fees on closes come out of what they receive).
    if (req.kind !== 'getUsdc') {
      const held = await usdcHeld();
      const needNow = spendMicro + (req.kind === 'perpsClose' || req.kind === 'predictSell' || req.kind === 'predictClaim' ? 0n : split.total);
      if (held < needNow) throw new TradingError(`You need ${formatUsdc(needNow)} USDC in your game wallet (you have ${formatUsdc(held)}). Use “Get USDC” in the Wallet tab.`);
    }
    if (spendMicro > 0n) {
      const today = this.d.store.spentToday(userId, USD_DAY(this.now()));
      if (today + spendMicro > BigInt(c.limits.maxDailyUsd) * MICRO) throw new TradingError(`Daily limit reached: at most ${c.limits.maxDailyUsd} USDC a day across both halls.`);
    }

    // The guard reads and simulates Jupiter's transaction before anyone is asked to confirm.
    const rules: GuardRules = { owner, maxUsdcOut, maxSolOut, allowKeeperSigner: keeper, extraPrograms: c.extraPrograms };
    const checked = await this.guard(this.d.chain.connection, tx!, rules);
    if (checked.programs.length === 0) throw new SigningRefused(['empty transaction']);

    const summary: QuoteSummary = {
      kind: req.kind, hall, title: title!, poolName, description: description!,
      fee: {
        totalMicro: split.total.toString(), treasuryMicro: split.treasury.toString(), referrerMicro: split.referrer.toString(),
        basis, basisMicro: basisMicro.toString(), owedMicro: owed > 0n ? owed.toString() : undefined, referralNote: split.referralNote, jupiterUsd,
      },
      spendMicro: spendMicro.toString(),
      spendLamports: spendLamports.toString(),
      details,
      expiresAt: this.now() + QUOTE_TTL_MS,
      warnings,
    };
    const payload: JupiterPayload = {
      tx: tx!, kind: req.kind, execute: execute!,
      rules: { maxUsdcOut: maxUsdcOut.toString(), maxSolOut: maxSolOut.toString(), allowKeeperSigner: keeper },
      fee: { treasury: split.treasury.toString(), referrer: split.referrer.toString(), owed: owed.toString() },
    };
    const id = randomUUID();
    this.d.store.insertQuote({
      id, user_id: userId, request_id: req.requestId, kind: req.kind, pool: poolName ?? null, position: 'position' in req ? String(req.position) : null,
      payload: JSON.stringify(payload), summary: JSON.stringify(summary), spend_lamports: Number(spendMicro), created_at: this.now(), expires_at: summary.expiresAt,
    });
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'quote-' + req.kind, quote_id: id, status: 'quoted', details: { title: summary.title, fee: split, spendMicro, spendLamports, programs: checked.programs } });
    return { quoteId: id, status: 'quoted', summary };
  }

  private checkTradeSize(usdc: bigint) {
    const max = BigInt(this.config.limits.maxTradeUsd) * MICRO;
    if (usdc > max) throw new TradingError(`The most for one trade here is ${this.config.limits.maxTradeUsd} USDC.`);
  }

  private async quoteWithdraw(userId: string, a: Account, req: Extract<QuoteRequest, { kind: 'withdraw' }>) {
    if (!a.withdraw_address) throw new TradingError('Set and confirm a withdrawal address first.', 409);
    const withdrawTo = a.withdraw_address;
    const owner = new PublicKey(a.address);
    const tx = new Transaction();
    const balance = await this.d.chain.balance(a.address);
    let spend = 0n, description: string, tokenDestinations: string[] | undefined;
    const warnings: string[] = [];
    if (req.asset === 'SOL') {
      const amount = parseSolToLamports(String(req.amount ?? ''));
      if (!amount || amount <= 0n) throw new TradingError('Enter the SOL amount as a number, for example 0.5.');
      const left = balance - amount - 5_000n;
      if (left < 0n) throw new TradingError('Not enough SOL (remember the 0.000005 SOL network fee).');
      if (left > 0n && left < RENT_EXEMPT_MIN_LAMPORTS) throw new TradingError('Leave at least 0.00089 SOL in the wallet, or withdraw everything.');
      tx.add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: new PublicKey(withdrawTo), lamports: amount }));
      spend = amount;
      description = `Withdraw ${formatSol(amount)} SOL to ${withdrawTo}.`;
      const today = this.d.store.spentToday(userId, DAY(this.now()));
      if (today + spend > solLamports(this.config.limits.maxDailySol)) throw new TradingError(`Daily limit reached: at most ${this.config.limits.maxDailySol} SOL a day in withdrawals.`);
    } else {
      const tokens = await this.d.chain.tokenBalances(a.address);
      const t = tokens.find((x) => x.mint === req.asset && x.amount > 0n);
      if (!t) throw new TradingError('You hold none of that token.');
      const amount = /^\d{1,30}$/.test(String(req.amount ?? '')) ? BigInt(String(req.amount)) : 0n;
      if (amount <= 0n || amount > t.amount) throw new TradingError('Bad token amount.');
      const program = new PublicKey(t.program);
      const mint = new PublicKey(t.mint);
      const destAta = getAssociatedTokenAddressSync(mint, new PublicKey(withdrawTo), false, program);
      tx.add(createAssociatedTokenAccountIdempotentInstruction(owner, destAta, new PublicKey(withdrawTo), mint, program));
      tx.add(createTransferCheckedInstruction(new PublicKey(t.account), mint, destAta, owner, amount, t.decimals, [], program));
      tokenDestinations = [destAta.toBase58()];
      description = `Withdraw ${t.mint === USDC_MINT ? formatUsdc(amount) + ' USDC' : 'tokens (' + t.mint + ')'} to ${withdrawTo}.`;
      warnings.push('If the destination has no account for this token yet, creating one costs about 0.00204 SOL.');
    }
    const { blockhash, lastValidBlockHeight } = await this.d.chain.latestBlockhash();
    tx.feePayer = owner;
    tx.recentBlockhash = blockhash;
    const expected: Record<string, bigint> = req.asset === 'SOL' ? { [withdrawTo]: spend } : {};
    assertFeeTransfers([checkTransaction(tx, this.withdrawRules(a, withdrawTo, tokenDestinations))], expected);
    const summary: QuoteSummary = {
      kind: 'withdraw', hall: 'wallet', title: 'Withdraw', description,
      fee: { totalMicro: '0', treasuryMicro: '0', referrerMicro: '0', basis: 'No fee for withdrawals', basisMicro: '0' },
      spendMicro: '0', spendLamports: spend.toString(), details: { network: formatSol(networkCost(tx)) }, expiresAt: this.now() + QUOTE_TTL_MS, warnings,
    };
    const payload: WithdrawPayload = {
      txs: [tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64')], blockhash, lastValidBlockHeight,
      expected: Object.fromEntries(Object.entries(expected).map(([k, v]) => [k, v.toString()])), withdrawTo, tokenDestinations,
    };
    const id = randomUUID();
    this.d.store.insertQuote({ id, user_id: userId, request_id: req.requestId, kind: 'withdraw', pool: null, position: null, payload: JSON.stringify(payload), summary: JSON.stringify(summary), spend_lamports: Number(spend), created_at: this.now(), expires_at: summary.expiresAt });
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'quote-withdraw', quote_id: id, status: 'quoted', details: { withdrawTo, spend } });
    return { quoteId: id, status: 'quoted', summary };
  }

  private withdrawRules(a: Account, withdrawTo: string, tokenDestinations: string[] | undefined): SigningRules {
    return { owner: a.address, extraSigners: [], solDestinations: [withdrawTo], tokenDestinations };
  }

  private quoteResult(q: QuoteRow) {
    const status = q.status === 'quoted' && q.expires_at <= this.now() ? 'expired' : q.status;
    return { quoteId: q.id, status, summary: JSON.parse(q.summary) as QuoteSummary, signatures: q.signatures ? (JSON.parse(q.signatures) as string[]) : undefined, error: q.error ?? undefined };
  }

  // ---------- confirming ----------

  /** Signs and sends a quote exactly once. Retrying with the same quote ID returns the first result. */
  async confirm(userId: string, body: { quoteId?: unknown; privyToken?: unknown }, delegated = false) {
    this.limit(userId, 'sign');
    const q = this.d.store.quote(String(body.quoteId ?? ''));
    if (!q || q.user_id !== userId) throw new TradingError('Quote not found.', 404);
    if (q.status !== 'quoted') return this.quoteResult(q);
    if (q.expires_at <= this.now()) {
      this.d.store.expireQuotes(this.now());
      return this.quoteResult(this.d.store.quote(q.id)!);
    }
    this.ensureTradingOn();
    const a = this.requireAccount(userId);
    // Only the Trend bot confirms without a fresh login, and only for a player who consented to it with one.
    if (!delegated) await this.requirePrivy(a, body.privyToken);
    if (this.d.store.signingInProgress(userId)) throw new TradingError('Another action is still being signed. Wait for it to finish.', 409);
    if (!this.d.store.claimQuoteForSigning(q.id, userId, this.now())) return this.quoteResult(this.d.store.quote(q.id)!);
    return q.kind === 'withdraw' ? this.confirmWithdraw(userId, a, q) : this.confirmJupiter(userId, a, q);
  }

  private async confirmJupiter(userId: string, a: Account, q: QuoteRow) {
    const payload = JSON.parse(q.payload) as JupiterPayload;
    const summary = JSON.parse(q.summary) as QuoteSummary;
    const spend = BigInt(summary.spendMicro);
    const day = USD_DAY(this.now());
    const signatures: string[] = [];
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'sign-' + q.kind, quote_id: q.id, status: 'started' });
    try {
      if (spend > 0n) {
        const today = this.d.store.spentToday(userId, day);
        if (today + spend > BigInt(this.config.limits.maxDailyUsd) * MICRO) throw new TradingError('Daily limit reached.');
        this.d.store.addSpend(userId, day, spend);
      }
      // Check again right before signing: the chain may have moved since the quote.
      const rules: GuardRules = { owner: a.address, maxUsdcOut: BigInt(payload.rules.maxUsdcOut), maxSolOut: BigInt(payload.rules.maxSolOut), allowKeeperSigner: payload.rules.allowKeeperSigner, extraPrograms: this.config.extraPrograms };
      const { tx } = await this.guard(this.d.chain.connection, payload.tx, rules);
      const signedB64 = await this.d.wallets.signTransaction(a.wallet_id, Buffer.from(tx.serialize()).toString('base64'));
      const signed = assertSignedSame(tx, signedB64, a.address);
      const raw = Buffer.from(signed.serialize()).toString('base64');
      let signature: string;
      if (payload.execute.via === 'prediction') {
        const r = await this.d.jupiter.executePrediction(raw, payload.execute.context);
        if (r?.status !== 'Success' || r?.error) throw new TradingError(`Jupiter did not fill the order${typeof r?.error === 'string' ? ': ' + r.error.slice(0, 120) : '.'}`, 502);
        signature = String(r.signature);
      } else if (payload.execute.via === 'perps') {
        const r = await this.d.jupiter.executePerps(payload.execute.action, raw);
        signature = String(r?.txid ?? r?.signature ?? '');
        if (!signature) throw new TradingError('Jupiter did not confirm the perps transaction. Check your positions before trying again.', 502);
      } else {
        signature = await this.d.chain.sendAndConfirm(Buffer.from(signed.serialize()), payload.execute.lastValidBlockHeight, signed.message.recentBlockhash);
      }
      signatures.push(signature);
    } catch (e) {
      const uncertain = !!(e as { uncertain?: boolean })?.uncertain;
      const message = playerMessage(e);
      if (spend > 0n && !uncertain) this.d.store.addSpend(userId, day, -spend);
      this.d.store.finishQuote(q.id, 'failed', signatures, message);
      this.d.store.audit({ at: this.now(), user_id: userId, action: 'sign-' + q.kind, quote_id: q.id, status: 'failed', signatures, details: { error: message, problems: (e as SigningRefused)?.problems } });
      throw new TradingError(message, e instanceof TradingError ? e.status : 502);
    }

    // The trade landed. Now the desk fee, in its own small USDC transaction.
    const feeTreasury = BigInt(payload.fee.treasury), feeReferrer = BigInt(payload.fee.referrer), owed = BigInt(payload.fee.owed);
    let feeNote: string | null = null;
    if (feeTreasury + feeReferrer > 0n) {
      try {
        signatures.push(await this.collectFee(a, feeTreasury, feeReferrer));
        if (owed > 0n) this.d.store.clearOwedFee(userId, owed);
        if (a.referred_by && feeReferrer > 0n) this.d.store.recordReferral(this.now(), a.referred_by, userId, feeReferrer, q.kind, signatures[signatures.length - 1], null);
      } catch (e) {
        // The trade stands; the fee is carried to the next trade instead of failing the player.
        const newFee = feeTreasury + feeReferrer - owed;
        if (newFee > 0n) this.d.store.addOwedFee(userId, newFee, this.now());
        feeNote = 'The desk fee could not be collected this time; it will be added to your next trade.';
        this.d.store.audit({ at: this.now(), user_id: userId, action: 'fee-' + q.kind, quote_id: q.id, status: 'failed', details: { error: (e as Error).message?.slice(0, 200), owedMicro: feeTreasury + feeReferrer } });
      }
    }
    this.d.store.finishQuote(q.id, 'confirmed', signatures, feeNote);
    if (summary.hall !== 'wallet' && this.d.store.tvShare(userId)) {
      const tv = this.tvs[summary.hall];
      tv.event({ name: this.tvNameOf(userId), line: eventLine(summary), at: this.now(), signature: signatures[0] });
      tv.hide(userId);
    }
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'sign-' + q.kind, quote_id: q.id, status: 'confirmed', signatures, details: { title: summary.title, fee: summary.fee, spendMicro: summary.spendMicro } });
    return this.quoteResult(this.d.store.quote(q.id)!);
  }

  /**
   * The desk fee on a pm-AMM bet (a stake, or USDC spent on YES or NO), at the prediction rate, sent after the bet lands.
   * It never undoes or fails the bet: if the transfer fails, the fee is carried to the player's next trade.
   */
  async chargeMarketFee(userId: string, basisMicro: bigint, kind: string): Promise<'paid' | 'owed' | 'none'> {
    const c = this.config, a = this.d.store.account(userId);
    if (!a || !readiness(c).trading) return 'none';
    const owed = this.d.store.owedFee(userId);
    const fee = usdcFee(basisMicro, feeBps(c.predictFeeBps)) + owed;
    if (fee <= 0n) return 'none';
    let split: FeeSplit = { total: fee, treasury: fee, referrer: 0n };
    try {
      const referrer = a.referred_by ? this.d.store.account(a.referred_by) : undefined;
      split = splitUsdcFee(fee, referrer ? { hasUsdcAccount: !!(await this.d.chain.connection.getAccountInfo(usdcAta(referrer.address)).catch(() => null)) } : null);
      const signature = await this.collectFee(a, split.treasury, split.referrer);
      if (owed > 0n) this.d.store.clearOwedFee(userId, owed);
      if (a.referred_by && split.referrer > 0n) this.d.store.recordReferral(this.now(), a.referred_by, userId, split.referrer, kind, signature, null);
      this.d.store.audit({ at: this.now(), user_id: userId, action: 'fee-' + kind, status: 'confirmed', signatures: [signature], details: { fee: split, basisMicro } });
      return 'paid';
    } catch (e) {
      if (fee - owed > 0n) this.d.store.addOwedFee(userId, fee - owed, this.now());
      this.d.store.audit({ at: this.now(), user_id: userId, action: 'fee-' + kind, status: 'failed', details: { error: (e as Error).message?.slice(0, 200), owedMicro: fee } });
      return 'owed';
    }
  }

  /** Builds, checks, signs and sends the USDC fee transfer: treasury, plus the referrer's share. */
  private async collectFee(a: Account, treasury: bigint, referrer: bigint): Promise<string> {
    const c = this.config;
    const owner = new PublicKey(a.address);
    const mint = new PublicKey(USDC_MINT);
    const from = usdcAta(a.address);
    const tx = new Transaction();
    const destinations: string[] = [];
    const expected: Record<string, bigint> = {};
    const ref = referrer > 0n && a.referred_by ? this.d.store.account(a.referred_by) : undefined;
    const pay = (to: PublicKey, amount: bigint) => {
      tx.add(createTransferCheckedInstruction(from, mint, to, owner, amount, 6, [], TOKEN_PROGRAM_ID));
      destinations.push(to.toBase58());
      expected[to.toBase58()] = (expected[to.toBase58()] ?? 0n) + amount;
    };
    if (treasury + (ref ? 0n : referrer) > 0n) {
      // The resort's USDC account is made by the first fee that needs it (a one-time rent of about 0.002 SOL from that player's wallet), so no one has to set it up first.
      const treasuryAta = usdcAta(c.treasuryAddress);
      if (!(await this.d.chain.connection.getAccountInfo(treasuryAta).catch(() => null))) tx.add(createAssociatedTokenAccountIdempotentInstruction(owner, treasuryAta, new PublicKey(c.treasuryAddress), mint, TOKEN_PROGRAM_ID));
      pay(treasuryAta, treasury + (ref ? 0n : referrer));
    }
    if (ref && referrer > 0n) pay(usdcAta(ref.address), referrer);
    const { blockhash, lastValidBlockHeight } = await this.d.chain.latestBlockhash();
    tx.feePayer = owner;
    tx.recentBlockhash = blockhash;
    const summary = checkTransaction(tx, { owner: a.address, extraSigners: [], solDestinations: [], tokenDestinations: destinations });
    for (const [k, v] of Object.entries(expected)) if (summary.tokens[k] !== v) throw new SigningRefused([`fee transfer to ${k} does not match`]);
    const message = tx.serializeMessage();
    const signedB64 = await this.d.wallets.signTransaction(a.wallet_id, tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'));
    const signed = Transaction.from(Buffer.from(signedB64, 'base64'));
    if (!signed.serializeMessage().equals(message) || !signed.verifySignatures(true)) throw new SigningRefused(['signed fee transaction differs or is not signed']);
    return this.d.chain.sendAndConfirm(signed.serialize(), lastValidBlockHeight, blockhash);
  }

  private async confirmWithdraw(userId: string, a: Account, q: QuoteRow) {
    const payload = JSON.parse(q.payload) as WithdrawPayload;
    const spend = BigInt(q.spend_lamports);
    const day = DAY(this.now());
    const signatures: string[] = [];
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'sign-withdraw', quote_id: q.id, status: 'started' });
    try {
      if (payload.withdrawTo !== a.withdraw_address) throw new TradingError('Your withdrawal address changed after this quote. Get a new quote.');
      if (spend > 0n) {
        if (this.d.store.spentToday(userId, day) + spend > solLamports(this.config.limits.maxDailySol)) throw new TradingError('Daily limit reached.');
        this.d.store.addSpend(userId, day, spend);
      }
      const rules = this.withdrawRules(a, payload.withdrawTo, payload.tokenDestinations);
      const txs = payload.txs.map((b) => Transaction.from(Buffer.from(b, 'base64')));
      assertFeeTransfers(txs.map((tx) => checkTransaction(tx, rules)), Object.fromEntries(Object.entries(payload.expected).map(([k, v]) => [k, BigInt(v)])));
      for (const tx of txs) {
        const message = tx.serializeMessage();
        const signedB64 = await this.d.wallets.signTransaction(a.wallet_id, tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'));
        const signed = Transaction.from(Buffer.from(signedB64, 'base64'));
        if (!signed.serializeMessage().equals(message)) throw new SigningRefused(['signed transaction differs from the one that was checked']);
        if (!signed.verifySignatures(true)) throw new SigningRefused(['signed transaction has a missing or invalid signature']);
        signatures.push(await this.d.chain.sendAndConfirm(signed.serialize(), payload.lastValidBlockHeight, payload.blockhash));
      }
    } catch (e) {
      const nothingLanded = signatures.length === 0 && !(e as { uncertain?: boolean })?.uncertain;
      const sent = (e as { signature?: unknown })?.signature;
      if (typeof sent === 'string' && !signatures.includes(sent)) signatures.push(sent);
      const message = playerMessage(e);
      if (spend > 0n && nothingLanded) this.d.store.addSpend(userId, day, -spend);
      this.d.store.finishQuote(q.id, 'failed', signatures, message);
      this.d.store.audit({ at: this.now(), user_id: userId, action: 'sign-withdraw', quote_id: q.id, status: 'failed', signatures, details: { error: message } });
      throw new TradingError(message, e instanceof TradingError ? e.status : 502);
    }
    this.d.store.finishQuote(q.id, 'confirmed', signatures, null);
    this.d.store.audit({ at: this.now(), user_id: userId, action: 'sign-withdraw', quote_id: q.id, status: 'confirmed', signatures });
    return this.quoteResult(this.d.store.quote(q.id)!);
  }
}

/** "bought YES on Nuggets", "opened a 5× SOL long": one line for the club screens. */
export function eventLine(s: QuoteSummary): string {
  switch (s.kind) {
    case 'predictBuy': return `staked ${formatUsdc(BigInt(s.spendMicro))} USDC: ${s.title.replace(/^Buy /, '')}`;
    case 'predictSell': return `sold out of ${s.poolName ?? 'a market'}`;
    case 'predictClaim': return `claimed winnings on ${s.poolName ?? 'a market'}`;
    case 'perpsOpen': return s.title.replace(/^Open /, 'opened ');
    case 'perpsClose': return s.title.replace(/^Close /, 'closed ');
    default: return 'made a trade';
  }
}

function mustTx(built: any, field = 'transaction'): string {
  const tx = built?.[field];
  if (typeof tx !== 'string' || tx.length < 100) throw new TradingError(typeof built?.message === 'string' ? built.message.slice(0, 160) : 'Jupiter did not return a transaction.', 502);
  return tx;
}

function usdcAta(owner: string): PublicKey {
  return getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), new PublicKey(owner), false, TOKEN_PROGRAM_ID);
}

function feeBps(v: unknown): number {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 500 ? n : 0;
}

export function networkCost(tx: Transaction): bigint {
  const signers = BigInt(tx.signatures.length || 1);
  let units = 200_000n, price = 0n;
  for (const ix of tx.instructions) {
    if (!ix.programId.equals(ComputeBudgetProgram.programId)) continue;
    if (ix.data[0] === 2) units = BigInt(ix.data.readUInt32LE(1));
    if (ix.data[0] === 3) price = ix.data.readBigUInt64LE(1);
  }
  return signers * 5_000n + (units * price + 999_999n) / 1_000_000n;
}

function solLamports(sol: number): bigint {
  return BigInt(Math.round(sol * 1e6)) * (LAMPORTS_PER_SOL / 1_000_000n);
}

function referralCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...randomBytes(8)].map((b) => alphabet[b % 32]).join('');
}

function playerMessage(e: unknown): string {
  if (e instanceof TradingError) return e.message;
  if (e instanceof SigningRefused) return 'The server refused to sign this transaction because it failed a safety check. Nothing was sent.';
  const name = (e as Error)?.name;
  if (name === 'PrivyError' || name === 'ChainError' || name === 'JupiterError') return (e as Error).message;
  return 'Something went wrong while sending. Check your wallet before trying again.';
}

