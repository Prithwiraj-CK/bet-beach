import { createHash } from 'node:crypto';
import { PublicKey, SystemProgram, SystemInstruction, Transaction, VersionedTransaction } from '@solana/web3.js';
import { Chain as MarketsChain, type MarketSigner } from '../../markets/src/chain.js';
import { DEVNET_USDC, PROGRAM_ID } from '../../markets/src/config.js';
import { RACE_HOUSE } from '../../markets/src/service.js';
import { AnchorProvider, PmAmmClient } from '../../markets/src/sdk.js';
import { readiness, type TradingConfig } from './config.js';
import { SolanaChain, type Chain } from './chain.js';
import { assertSignedSame, checkJupiterTransaction, SOL_ALLOWANCE, type GuardResult, type GuardRules } from './guard.js';
import { USDC_MINT } from './jupiter.js';
import type { WalletProvider } from './privy.js';
import type { TradingStore } from './store.js';
import { TradingError } from './service.js';
interface PrivySigner extends MarketSigner {
    walletId: string;
    userId: string;
}
const instructions = new Set(['initialize_bet_vault', 'bet_commit', 'launch_bet_vault', 'resolve_bet_vault', 'settle_bet_vault', 'void_bet_vault', 'refund_bet', 'claim_bet', 'claim_winnings', 'swap', 'deposit_liquidity', 'withdraw_liquidity', 'redeem_pair']);
/** Putting money into a pool is allowed only while the Bookie Booth's own switch is on. Taking it out never depends on the switch. */
const liquidity = new Set(['deposit_liquidity']);
const admin = new Set(['initialize_bet_vault', 'launch_bet_vault', 'resolve_bet_vault', 'settle_bet_vault', 'void_bet_vault']);
const rentActions = new Set(['initialize_bet_vault', 'launch_bet_vault']);
/**
 * Most SOL a player's wallet may hand the operator for one market's rent. Launching a market on mainnet
 * costs about 0.0354 SOL (its two token-metadata accounts take most of it), so the old 0.0249 cap made every launch fail.
 */
export const MARKET_RENT_MAX_LAMPORTS = 45_000_000;
/** SOL a player needs before making a real-money market: about 0.005 to create it, 0.0354 to launch it, and network fees. */
export const MARKET_CREATE_MIN_SOL = 0.045;
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const COMPUTE = 'ComputeBudget111111111111111111111111111111';
/** The pm-AMM builder can only request its intended instruction, never a general wallet transfer. */
export function assertPmInstructions(tx: Transaction, expected: string, owner: PublicKey, operator?: PublicKey) {
    if (!instructions.has(expected))
        throw new TradingError('Unknown pm-AMM instruction.');
    const discriminator = createHash('sha256').update('global:' + expected).digest().subarray(0, 8);
    let count = 0;
    for (const ix of tx.instructions) {
        const p = ix.programId.toBase58();
        if (p === PROGRAM_ID) {
            count++;
            if (!ix.data.subarray(0, 8).equals(discriminator))
                throw new TradingError('Unexpected pm-AMM instruction.');
        }
        else if (p === ATA) {
            if (ix.keys[0]?.pubkey.toBase58() !== owner.toBase58() || ix.keys[2]?.pubkey.toBase58() !== owner.toBase58() || ix.data.length > 1 || (ix.data.length === 1 && ix.data[0] !== 1))
                throw new TradingError('Unexpected token account instruction.');
        }
        else if (p === SystemProgram.programId.toBase58() && operator && rentActions.has(expected)) {
            const t = SystemInstruction.decodeTransfer(ix);
            if (!t.fromPubkey.equals(owner) || !t.toPubkey.equals(operator) || BigInt(t.lamports) <= 0n || BigInt(t.lamports) > BigInt(MARKET_RENT_MAX_LAMPORTS))
                throw new TradingError('Unexpected rent funding transfer.');
        }
        else if (p !== COMPUTE)
            throw new TradingError('Unexpected program in pm-AMM transaction.');
    }
    if (count !== 1)
        throw new TradingError('A pm-AMM transaction must contain exactly one action.');
}
type Guard = (connection: any, base64: string, rules: GuardRules) => Promise<GuardResult>;
/** Uses the very same persisted Privy account, daily spend counter and RPC as the Jupiter desks. */
export class PrivyMarketsChain extends MarketsChain {
    private readonly execution: Chain;
    private readonly initialRpc: string;
    private readonly guard: Guard;
    private readonly signLimit: (userId: string) => void;
    private operator: {
        walletId: string;
        publicKey: PublicKey;
    } | null = null;
    async initializeResolver() {
        if (this.operator)
            return;
        if (!this.wallets.resolverWallet)
            throw new TradingError('pm-AMM resolver is unavailable.', 503);
        const w = await this.wallets.resolverWallet();
        this.operator = { walletId: w.walletId, publicKey: new PublicKey(w.address) };
    }
    protected override resolver(_ref: MarketSigner) { if (!this.operator)
        throw new TradingError('pm-AMM resolver is not ready.', 503); return this.operator.publicKey; }
    constructor(private readonly config: () => TradingConfig, private readonly accounts: TradingStore, private readonly wallets: WalletProvider, options: {
        execution?: Chain;
        guard?: Guard;
        signLimit?: (userId: string) => void;
    } = {}) {
        const c = config();
        // A devnet rehearsal uses test USDC on the test network; everything else is real USDC.
        super(c.solanaRpcUrl, c.pmammNetwork === 'devnet' ? { network: 'devnet', collateralMint: DEVNET_USDC } : { network: 'mainnet-beta', collateralMint: USDC_MINT });
        this.initialRpc=c.solanaRpcUrl;
        this.execution = options.execution ?? new SolanaChain(() => config().solanaRpcUrl);
        this.guard = options.guard ?? checkJupiterTransaction;
        this.signLimit = options.signLimit ?? (() => { });
    }
    wallet(key: string): PrivySigner {
        // The pool race is opened, launched, resolved and refunded by the resort's own operator wallet.
        if (key === RACE_HOUSE) {
            if (!this.operator)
                throw new TradingError('pm-AMM resolver is not ready.', 503);
            return { publicKey: this.operator.publicKey, walletId: this.operator.walletId, userId: RACE_HOUSE };
        }
        if (!key.startsWith('game:'))
            throw new TradingError('Invalid game account.');
        const userId = key.slice(5), a = this.accounts.account(userId);
        if (!a)
            throw new TradingError('Link your shared Privy wallet first.', 409);
        return { publicKey: new PublicKey(a.address), walletId: a.wallet_id, userId };
    }
    private enabled() { if(this.config().solanaRpcUrl!==this.initialRpc)throw new TradingError('Restart the markets service after changing its RPC.',503);
      if (!readiness(this.config()).trading)
        throw new TradingError('Real trading is switched off.', 503); }
    async authorize(key: string, token: unknown) {
        this.enabled();
        const ref = this.wallet(key), a = this.accounts.account(ref.userId)!;
        if (!a.adult_at || !a.risk_at)
            throw new TradingError('Accept the wallet risk notice first.', 409);
        const claims = await this.wallets.verifyAccessToken(String(token ?? ''));
        if (claims.privyUserId !== a.privy_user_id)
            throw new TradingError('This Privy login does not own the wallet.', 403);
    }
    async ensureFunded(key: string, minUsdc: number) {
        this.enabled();
        const ref = this.wallet(key), b = await this.balances(ref.publicKey);
        if (b.usdc < minUsdc)
            throw new TradingError('Not enough USDC in your shared wallet. Deposit USDC or use Get USDC in the Wallet tab.');
        if (b.sol < .001)
            throw new TradingError('Your shared wallet needs SOL for network fees.');
    }
    /** A new market is opened from its creator's wallet once betting closes, so the SOL for that is checked before anyone can bet on it. */
    async ensureLaunchSol(key: string) {
        this.enabled();
        const b = await this.balances(this.wallet(key).publicKey);
        if (b.sol < MARKET_CREATE_MIN_SOL)
            throw new TradingError(`Making a real-money market needs about ${MARKET_CREATE_MIN_SOL} SOL in your wallet: it opens the live market once betting closes. Add SOL in the Wallet tab first.`);
    }
    protected override async signer(ref: MarketSigner, maxUsdcOut = 0n, instruction = '') {
        await this.assertNetwork();
        const wallet = { publicKey: admin.has(instruction) ? this.resolver(ref) : ref.publicKey, signTransaction: async () => { throw new Error('Use the checked Privy transaction path.'); }, signAllTransactions: async () => { throw new Error('Batch signing is unavailable.'); } };
        const provider = new AnchorProvider(this.connection, wallet as any, { commitment: 'confirmed' });
        provider.sendAndConfirm = (async (tx: Transaction, signers?: unknown[]) => {
            if (signers?.length)
                throw new TradingError('Unexpected additional signer.');
            return this.sendChecked(ref as PrivySigner, tx, maxUsdcOut, instruction);
        }) as typeof provider.sendAndConfirm;
        return PmAmmClient.fromProvider(provider, new PublicKey(PROGRAM_ID), this.collateralMint);
    }
    /**
     * The resort's operator wallet running a real-money race. It may only send the race's admin instructions,
     * never bets, and it signs nothing for any player. It pays the market rent from its own SOL.
     */
    private async sendHouse(ref: PrivySigner, tx: Transaction, instruction: string): Promise<string> {
        this.enabled();
        if (!this.config().raceRealEnabled)
            throw new TradingError('Real-money races are switched off.', 503);
        if (!admin.has(instruction))
            throw new TradingError('The resort wallet may only run races, never bet.', 403);
        const operator = this.operator;
        if (!operator || operator.walletId !== ref.walletId || !operator.publicKey.equals(ref.publicKey))
            throw new TradingError('Wallet identity changed.');
        assertPmInstructions(tx, instruction, ref.publicKey);
        const block = await this.execution.latestBlockhash();
        tx.feePayer = ref.publicKey;
        tx.recentBlockhash = block.blockhash;
        const finalTx = new VersionedTransaction(tx.compileMessage());
        const checked = await this.guard(this.execution.connection, Buffer.from(finalTx.serialize()).toString('base64'), { owner: ref.publicKey.toBase58(), maxUsdcOut: 0n, maxSolOut: SOL_ALLOWANCE + BigInt(MARKET_RENT_MAX_LAMPORTS), allowKeeperSigner: false, extraPrograms: [PROGRAM_ID], allowedUnsignedSigners: [], usdcMint: this.collateralMint.toBase58() });
        this.enabled();
        let submitted = false;
        try {
            const signed = assertSignedSame(checked.tx, await this.wallets.signTransaction(ref.walletId, Buffer.from(checked.tx.serialize()).toString('base64')), ref.publicKey.toBase58());
            this.enabled();
            submitted = true;
            const sig = await this.execution.sendAndConfirm(Buffer.from(signed.serialize()), block.lastValidBlockHeight, block.blockhash);
            this.accounts.audit({ at: Date.now(), user_id: 'house:race', action: 'pm-' + instruction, status: 'confirmed', signatures: [sig], details: {} });
            return sig;
        }
        catch (e) {
            this.accounts.audit({ at: Date.now(), user_id: 'house:race', action: 'pm-' + instruction, status: submitted ? 'submitted-unknown' : 'refused' });
            if (submitted)
                throw Object.assign(new TradingError('Transaction submitted; confirmation is pending.', 409), { name: 'MarketSubmissionUncertain' });
            throw e;
        }
    }
    async sendChecked(ref: PrivySigner, tx: Transaction, maxUsdcOut: bigint, instruction: string): Promise<string> {
        if (ref.userId === RACE_HOUSE)
            return this.sendHouse(ref, tx, instruction);
        this.enabled();
        const current = this.wallet('game:' + ref.userId);
        if (current.walletId !== ref.walletId || !current.publicKey.equals(ref.publicKey))
            throw new TradingError('Wallet identity changed.');
        const a = this.accounts.account(ref.userId)!;
        if (!a.adult_at || !a.risk_at)
            throw new TradingError('Accept the wallet risk notice first.');
        if (liquidity.has(instruction) && !this.config().bookieRealEnabled)
            throw new TradingError('The Bookie Booth is switched off for real money.', 503);
        assertPmInstructions(tx, instruction, ref.publicKey);
        const limits = this.config().limits;
        if (maxUsdcOut < 0n || maxUsdcOut > BigInt(Math.floor(limits.maxTradeUsd * 1e6)))
            throw new TradingError('The action exceeds the shared wallet trade limit.');
        const block = await this.execution.latestBlockhash();
        tx.feePayer = ref.publicKey;
        tx.recentBlockhash = block.blockhash;
        const operator = admin.has(instruction) ? this.operator : null;
        if (admin.has(instruction) && !operator)
            throw new TradingError('pm-AMM resolver is not ready.');
        // The app-owned authority enforces dispute decisions. The creator pays the exact account
        // rent, computed by an unsigned simulation; unused SOL is never transferred as a reserve.
        if (operator && rentActions.has(instruction)) {
            const available = await this.execution.connection.getBalance(ref.publicKey);
            const reserve = Math.min(MARKET_RENT_MAX_LAMPORTS, Math.max(0, available - (await this.execution.connection.getMinimumBalanceForRentExemption(0)) - 100000));
            if (!reserve)
                throw new TradingError('Your wallet needs SOL for market rent and network fees.');
            const probe = new Transaction({ feePayer: ref.publicKey, recentBlockhash: block.blockhash }).add(SystemProgram.transfer({ fromPubkey: ref.publicKey, toPubkey: operator.publicKey, lamports: reserve }), ...tx.instructions);
            const sim = await this.execution.connection.simulateTransaction(new VersionedTransaction(probe.compileMessage()), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: [operator.publicKey.toBase58()] } });
            if (sim.value.err)
                throw new TradingError('The market cannot be created within the confirmed SOL rent limit. Nothing was signed.');
            const remaining = sim.value.accounts?.[0]?.lamports ?? 0;
            const required = Math.max(0, reserve - remaining);
            if (required > reserve)
                throw new TradingError('Market rent exceeds the confirmed limit.');
            if (required)
                tx.instructions.unshift(SystemProgram.transfer({ fromPubkey: ref.publicKey, toPubkey: operator.publicKey, lamports: required }));
        }
        assertPmInstructions(tx, instruction, ref.publicKey, operator?.publicKey);
        const finalTx = new VersionedTransaction(tx.compileMessage());
        const checked = await this.guard(this.execution.connection, Buffer.from(finalTx.serialize()).toString('base64'), { owner: ref.publicKey.toBase58(), maxUsdcOut, maxSolOut: operator && rentActions.has(instruction) ? SOL_ALLOWANCE + BigInt(MARKET_RENT_MAX_LAMPORTS) : SOL_ALLOWANCE, allowKeeperSigner: false, extraPrograms: [PROGRAM_ID], allowedUnsignedSigners: operator ? [operator.publicKey.toBase58()] : [], usdcMint: this.collateralMint.toBase58() });
        this.enabled();
        this.signLimit(ref.userId);
        const day = 'usd:' + new Date().toISOString().slice(0, 10);
        if (this.accounts.spentToday(ref.userId, day) + maxUsdcOut > BigInt(Math.floor(this.config().limits.maxDailyUsd * 1e6)))
            throw new TradingError('Daily shared wallet limit reached.');
        const solDay = new Date().toISOString().slice(0, 10);
        if (this.accounts.spentToday(ref.userId, solDay) + SOL_ALLOWANCE > BigInt(Math.floor(this.config().limits.maxDailySol * 1e9)))
            throw new TradingError('Daily shared wallet SOL limit reached.');
        this.accounts.addSpend(ref.userId, day, maxUsdcOut);
        this.accounts.addSpend(ref.userId, solDay, SOL_ALLOWANCE);
        let submitted = false;
        try {
            let encoded = Buffer.from(checked.tx.serialize()).toString('base64');
            if (operator)
                encoded = Buffer.from(assertSignedSame(checked.tx, await this.wallets.signTransaction(operator.walletId, encoded), operator.publicKey.toBase58()).serialize()).toString('base64');
            const signed = assertSignedSame(checked.tx, await this.wallets.signTransaction(ref.walletId, encoded), ref.publicKey.toBase58());
            if (operator)
                assertSignedSame(checked.tx, Buffer.from(signed.serialize()).toString('base64'), operator.publicKey.toBase58());
            this.enabled();
            submitted = true;
            const sig = await this.execution.sendAndConfirm(Buffer.from(signed.serialize()), block.lastValidBlockHeight, block.blockhash);
            this.accounts.addSpend(ref.userId, solDay, -SOL_ALLOWANCE + (checked.solDelta < 0n ? -checked.solDelta : 0n));
            this.accounts.audit({ at: Date.now(), user_id: ref.userId, action: 'pm-' + instruction, status: 'confirmed', signatures: [sig], details: { spendMicro: maxUsdcOut.toString() } });
            return sig;
        }
        catch (e) {
            if (!submitted) {
                this.accounts.addSpend(ref.userId, day, -maxUsdcOut);
                this.accounts.addSpend(ref.userId, solDay, -SOL_ALLOWANCE);
            }
            this.accounts.audit({ at: Date.now(), user_id: ref.userId, action: 'pm-' + instruction, status: submitted ? 'submitted-unknown' : 'refused' });
            if (submitted)
                throw Object.assign(new TradingError('Transaction submitted; confirmation is pending. Check your wallet before retrying.', 409), { name: 'MarketSubmissionUncertain' });
            throw e;
        }
    }
}
