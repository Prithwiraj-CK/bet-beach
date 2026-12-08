import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MarketsService } from '../../markets/src/service.js';
import { Store } from '../../markets/src/store.js';
import { PROGRAM_ID, type MarketsConfig } from '../../markets/src/config.js';
import { Pyth } from '../../markets/src/pyth.js';
import { readiness, type TradingConfig } from './config.js';
import type { WalletProvider } from './privy.js';
import type { TradingStore } from './store.js';
import { PrivyMarketsChain } from './pmamm-wallet.js';
import { TradingError } from './service.js';
/** What a real-money race bet must satisfy. The service checks it when the quote is made and again when it is confirmed. */
export interface RaceRules {
    enabled(): boolean;
    allowed(userId: string): boolean;
    maxBetUsd(): number;
    maxDailyUsd(): number;
    /** USDC this player has already bet on races today (UTC). */
    spentToday(userId: string): number;
    add(userId: string, usdc: number): void;
}
/** What a real-money Bookie Booth deposit must satisfy. Checked when the quote is made and again when it is confirmed. */
export interface BookieRules {
    enabled(): boolean;
    allowed(userId: string): boolean;
    maxDepositUsd(): number;
}
/** Sends the desk fee for a confirmed pm-AMM bet to the treasury (and the referrer's share). Never throws for a failed transfer: the fee is owed instead. */
export type MarketFee = (userId: string, basisMicro: bigint, kind: string) => Promise<unknown>;
/** The USDC a pm-AMM action puts at risk, which the desk fee is a share of: a stake, or USDC spent buying YES or NO. Sells, new markets and Bookie Booth deposits pay no desk fee. */
export function feeBasisMicro(action: string, input: any): bigint {
    const usdc = action === 'stake' ? Number(input?.usdc) : action === 'trade' && (input?.action === 'buyYes' || input?.action === 'buyNo') ? Number(input?.amount) : 0;
    return Number.isFinite(usdc) && usdc > 0 ? BigInt(Math.round(usdc * 1e6)) : 0n;
}
/** Server-side immutable confirmations. No Privy tokens or wallet keys are stored in quotes. */
export class PmActions {
    constructor(readonly service: MarketsService, readonly store: Store, private readonly authorize: (key: string, token: unknown) => Promise<void>, private readonly race?: RaceRules, private readonly bookie?: BookieRules, private readonly fee?: MarketFee, private readonly launchSol?: (key: string) => Promise<void>) {
        store.db.exec(`CREATE TABLE IF NOT EXISTS wallet_quotes(id TEXT PRIMARY KEY, who TEXT NOT NULL, action TEXT NOT NULL, body TEXT NOT NULL, summary TEXT NOT NULL, expires INTEGER NOT NULL, status TEXT NOT NULL, result TEXT)`);
    }
    /** Pool race bets: only while the race switch is on, only for allowlisted players, only stakes, and only within the caps. */
    private checkRace(key: string, action: string, input: any): number | null {
        const m = ['stake', 'trade'].includes(action) ? this.store.market(String(input?.id)) : null;
        if (m?.kind !== 'race')
            return null;
        const rules = this.race, userId = key.slice(5);
        if (!rules?.enabled())
            throw new TradingError('Real-money pool races are switched off.', 503);
        if (!rules.allowed(userId))
            throw new TradingError('Real-money pool races are open to invited players only for now.', 403);
        if (action !== 'stake')
            throw new TradingError('Real race bets are placed before the race starts.');
        const usdc = Number(input.usdc);
        if (!Number.isFinite(usdc) || usdc <= 0)
            throw new TradingError('Pick an amount to bet.');
        if (usdc > rules.maxBetUsd())
            throw new TradingError(`Real race bets are limited to ${rules.maxBetUsd()} USDC each for now.`);
        if (rules.spentToday(userId) + usdc > rules.maxDailyUsd())
            throw new TradingError(`That would pass the ${rules.maxDailyUsd()} USDC a day limit on real race bets.`);
        return usdc;
    }
    /** The Bookie Booth: only while its switch is on, only for allowed players, and a deposit only within the per-deposit cap. */
    private checkBookie(key: string, action: string, input: any) {
        if (action !== 'lpDeposit' && action !== 'lpWithdraw')
            return;
        const rules = this.bookie, userId = key.slice(5);
        // Taking money out is always allowed once the switch has been on: nobody's money is ever held back by turning it off.
        if (action === 'lpWithdraw')
            return;
        if (!rules?.enabled())
            throw new TradingError('The Bookie Booth is switched off for real money.', 503);
        if (!rules.allowed(userId))
            throw new TradingError('The Bookie Booth is open to invited players only for now.', 403);
        const usdc = Number(input?.usdc);
        if (!Number.isFinite(usdc) || usdc <= 0)
            throw new TradingError('Pick an amount to put in.');
        if (usdc > rules.maxDepositUsd())
            throw new TradingError(`Real deposits are limited to ${rules.maxDepositUsd()} USDC each for now.`);
    }
    async quote(key: string, b: any) {
        const action = String(b?.action);
        if (!['create', 'stake', 'trade', 'lpDeposit', 'lpWithdraw'].includes(action))
            throw new TradingError('Unknown market action.');
        const raw = b?.input ?? {}, input: any = {};
        const fields = action === 'create' ? ['kind', 'question', 'symbol', 'threshold', 'bettingMinutes', 'tradingMinutes'] : action === 'stake' ? ['id', 'side', 'usdc'] : action === 'lpDeposit' ? ['id', 'usdc'] : action === 'lpWithdraw' ? ['id', 'percent'] : ['id', 'action', 'amount'];
        for (const f of fields)
            if (raw[f] !== undefined)
                input[f] = raw[f];
        this.checkRace(key, action, input);
        this.checkBookie(key, action, input);
        if (action === 'create')
            await this.launchSol?.(key);
        const summary = action === 'lpDeposit' || action === 'lpWithdraw' ? await this.service.bookiePreview(key, action, input) : await this.service.preview(key, action, input);
        if ('quotedMinOutput' in summary)
            input.quotedMinOutput = summary.quotedMinOutput;
        input.requestId = randomUUID();
        const id = randomUUID(), expires = Date.now() + 60000;
        this.store.db.prepare('INSERT INTO wallet_quotes VALUES(?,?,?,?,?,?,?,NULL)').run(id, key, action, JSON.stringify(input), JSON.stringify(summary), expires, 'quoted');
        return { quoteId: id, summary, expiresAt: expires };
    }
    async confirm(key: string, b: any) {
        await this.authorize(key, b?.privyToken);
        const q = this.store.db.prepare('SELECT * FROM wallet_quotes WHERE id=? AND who=?').get(String(b?.quoteId), key) as any;
        if (!q)
            throw new TradingError('Quote not found.', 404);
        if (q.status === 'confirmed')
            return JSON.parse(q.result);
        if (q.status !== 'quoted')
            throw new TradingError('This confirmation was already attempted. Check the wallet history before creating another.', 409);
        if (Date.now() > q.expires)
            throw new TradingError('Quote expired. Get a new quote.');
        const raceUsdc = this.checkRace(key, q.action, JSON.parse(q.body));
        this.checkBookie(key, q.action, JSON.parse(q.body));
        if (q.action === 'create')
            await this.launchSol?.(key);
        const changed = this.store.db.prepare("UPDATE wallet_quotes SET status='executing' WHERE id=? AND status='quoted'").run(q.id).changes;
        if (!changed)
            throw new TradingError('This action is already in progress.', 409);
        try {
            const input = JSON.parse(q.body);
            if (q.action === 'lpDeposit' || q.action === 'lpWithdraw')
                await this.service.bookiePreview(key, q.action, input);
            else
                await this.service.preview(key, q.action, input);
            const r = await (q.action === 'create' ? this.service.create(key, input) : q.action === 'stake' ? this.service.stake(key, input) : q.action === 'lpDeposit' ? this.service.bookieDeposit(key, input) : q.action === 'lpWithdraw' ? this.service.bookieWithdraw(key, input) : this.service.trade(key, input));
            this.store.db.prepare("UPDATE wallet_quotes SET status='confirmed',result=? WHERE id=?").run(JSON.stringify(r), q.id);
            if (raceUsdc)
                this.race!.add(key.slice(5), raceUsdc);
            // The desk fee goes in its own small transfer after the bet has landed, so the bet itself never waits on it or fails because of it.
            const basis = feeBasisMicro(q.action, input);
            if (basis > 0n && this.fee)
                void this.fee(key.slice(5), basis, 'pm-' + q.action).catch(() => { });
            return r;
        }
        catch (e) {
            this.store.db.prepare('UPDATE wallet_quotes SET status=? WHERE id=?').run((e as Error).name === 'MarketSubmissionUncertain' ? 'unknown' : 'failed', q.id);
            throw e;
        }
    }
}
export function createPmAmm(config: () => TradingConfig, accounts: TradingStore, wallets: WalletProvider, signLimit?: (userId: string) => void, fee?: MarketFee) {
    const initial = config();
    const chain = new PrivyMarketsChain(config, accounts, wallets, { signLimit });
    const cfg: MarketsConfig = { masterSecret: '', rpcUrl: initial.solanaRpcUrl, nakamaUrl: initial.nakamaUrl, host: initial.host, port: initial.port, dataDir: path.join(initial.dataDir, 'pm-amm-mainnet'), proposeMinutes: 20, disputeMinutes: 10, voteMinutes: 20, voidGraceSecs: 7200 };
    const store = new Store(cfg.dataDir);
    const service = new MarketsService({ config: () => cfg, store, chain, pyth: new Pyth(chain.connection), realRace: () => config().raceRealEnabled && readiness(config()).trading, sharedWallet: { wallet: key => chain.wallet(key), ensureFunded: (key, min) => chain.ensureFunded(key, min) } });
    const raceDay = () => 'race:' + new Date().toISOString().slice(0, 10);
    const raceRules: RaceRules = {
        enabled: () => config().raceRealEnabled && readiness(config()).trading,
        allowed: userId => { const list = config().raceRealAllow; return list.includes('*') || list.includes(userId); },
        maxBetUsd: () => config().raceRealMaxBetUsd,
        maxDailyUsd: () => config().raceRealMaxDailyUsd,
        spentToday: userId => Number(accounts.spentToday(userId, raceDay())) / 1e6,
        add: (userId, usdc) => accounts.addSpend(userId, raceDay(), BigInt(Math.round(usdc * 1e6))),
    };
    const bookieRules: BookieRules = {
        enabled: () => config().bookieRealEnabled === true && readiness(config()).trading,
        allowed: userId => { const list = config().bookieRealAllow ?? []; return list.includes('*') || list.includes(userId); },
        maxDepositUsd: () => config().bookieRealMaxDepositUsd ?? 5,
    };
    const actions = new PmActions(service, store, (key, token) => chain.authorize(key, token), raceRules, bookieRules, fee, key => chain.ensureLaunchSol(key));
    let verified = false;
    const verify = async () => { await chain.assertNetwork(); const info = await chain.connection.getAccountInfo(new (await import('@solana/web3.js')).PublicKey(PROGRAM_ID)); if (!info?.executable)
        throw new TradingError('The pm-AMM mainnet program is unavailable.', 503); await chain.initializeResolver(); verified = true; };
    const routes: Record<string, (key: string, b: any, url: URL) => unknown> = {
        'GET /markets/status': () => ({ sharedWallet: true, network: 'mainnet-beta', programId: PROGRAM_ID, ready: readiness(config()).trading && verified }),
        // The pool race on the real network. Shows nothing, and starts nothing, unless the switch is on and this player is invited.
        'GET /markets/race/now': async (key, _b, url) => {
            const c = config(), userId = key.slice(5);
            const real = { enabled: raceRules.enabled(), allowed: raceRules.allowed(userId), maxBetUsd: c.raceRealMaxBetUsd, maxDailyUsd: c.raceRealMaxDailyUsd, spentToday: raceRules.spentToday(userId) };
            if (!real.enabled || !real.allowed || !verified)
                return { real, now: Date.now(), race: null, market: null };
            return { real, ...(await service.race(key, url.searchParams.get('watch') === '1')) };
        },
        // The Bookie Booth on the real network. Shows the switch and, only when it is on for this player, the pools and the board.
        'GET /markets/bookie': async (key) => {
            const c = config(), userId = key.slice(5);
            const real = { enabled: bookieRules.enabled(), allowed: bookieRules.allowed(userId), maxDepositUsd: c.bookieRealMaxDepositUsd ?? 5 };
            // Still shown while switched off, so anyone with money in a pool can see it and take it out.
            if (!verified)
                return { real, pools: [], me: null, board: [], bookies: 0, rules: null };
            return { real, ...(await service.bookie(key)) };
        },
        'GET /markets/list': key => service.list(key),
        'GET /markets/wallet': key => service.wallet_(key),
        'GET /markets/positions': key => service.positions(key),
        'GET /markets/feed': (_key, _b, url) => service.feed(Number(url.searchParams.get('after')) || 0),
        'POST /markets/quote': async (key, b) => { await chain.authorize(key, b?.privyToken); if (!verified)
            await verify(); return actions.quote(key, b); },
        'POST /markets/confirm': (key, b) => actions.confirm(key, b),
        'POST /markets/report': async (key, b) => { await chain.authorize(key, b?.privyToken); return service.report(key, b); },
        'POST /markets/dispute': async (key, b) => { await chain.authorize(key, b?.privyToken); return service.disputeResult(key, b); },
        'POST /markets/vote': async (key, b) => { await chain.authorize(key, b?.privyToken); return service.vote(key, b); },
    };
    return { routes, service, verify, ready: () => verified };
}
