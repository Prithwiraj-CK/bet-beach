import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import {
  ComputeBudgetProgram,
  Keypair,
  MessageV0,
  PublicKey,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
  type Connection,
} from '@solana/web3.js';
import type { Chain, TokenBalance } from '../src/chain.js';
import type { TradingConfig } from '../src/config.js';
import { Jupiter, USDC_MINT } from '../src/jupiter.js';
import type { WalletProvider } from '../src/privy.js';
import { TradingService } from '../src/service.js';
import { TradingStore } from '../src/store.js';

export const SECRET = 'super-secret-app-secret-value-123';
export const SIGNER_KEY = 'wallet-auth:' + 'A'.repeat(120);
export const PREDICTION_PROGRAM = '3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp';
export const PERPS_PROGRAM = 'PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu';

export function testConfig(over: Partial<TradingConfig> = {}): TradingConfig {
  return {
    privyAppId: 'app-id',
    privyAppSecret: SECRET,
    privySignerId: 'signer-id',
    privySignerPrivateKey: SIGNER_KEY,
    privyPolicyId: 'policy-id',
    judgeGuests: false,
    signInSecret: '',
    treasuryAddress: Keypair.generate().publicKey.toBase58(),
    solanaRpcUrl: 'http://127.0.0.1:1',
    tradingEnabled: true,
    nakamaUrl: 'http://127.0.0.1:1',
    host: '127.0.0.1',
    port: 0,
    dataDir: '',
    limits: { maxPositionSol: 5, maxDailySol: 20, requestsPerMinute: 1000, signsPerMinute: 6, maxTradeUsd: 250, maxDailyUsd: 1000, maxLeverage: 20 },
    jupiterApiKey: '',
    predictFeeBps: 10,
    perpsFeeBps: 5,
    extraPrograms: [],
    pmammNetwork: 'mainnet-beta',
    raceRealEnabled: false,
    raceRealMaxBetUsd: 5,
    raceRealMaxDailyUsd: 25,
    raceRealAllow: [],
    trendRealEnabled: false,
    trendRealCapUsd: 25,
    watchHosts: [],
    ...over,
  };
}

export const usdcAta = (owner: string) => getAssociatedTokenAddressSync(new PublicKey(USDC_MINT), new PublicKey(owner)).toBase58();

/** Plays Privy: tokens look like `privy:<user>`; wallets are local keypairs. Signs both transaction formats. */
export class FakeWallets implements WalletProvider {
  keys = new Map<string, Keypair>();
  signed: string[] = [];
  tamper = false;
  async verifyAccessToken(token: string) {
    if (!token.startsWith('privy:')) throw Object.assign(new Error('Your Privy sign-in has expired.'), { name: 'PrivyError' });
    return { privyUserId: token.slice(6) };
  }
  /** Privy users who signed in without an email (for example with only an outside wallet). */
  withoutEmail = new Set<string>();
  async hasEmail(privyUserId: string) { return !this.withoutEmail.has(privyUserId); }
  async createWallet(privyUserId: string) {
    const kp = Keypair.generate();
    this.keys.set('w-' + privyUserId, kp);
    return { walletId: 'w-' + privyUserId, address: kp.publicKey.toBase58() };
  }
  async signTransaction(walletId: string, b64: string) {
    const raw = Buffer.from(b64, 'base64');
    const key = this.keys.get(walletId)!;
    this.signed.push(walletId);
    // Versioned transactions start with a signature count then a 0x80 version prefix on the message.
    try {
      const v = VersionedTransaction.deserialize(raw);
      if (v.version === 0) {
        if (this.tamper) v.message.compiledInstructions[0].data = new Uint8Array([9, 9, 9]);
        v.sign([key]);
        return Buffer.from(v.serialize()).toString('base64');
      }
    } catch { /* legacy */ }
    const tx = Transaction.from(raw);
    tx.partialSign(key);
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  }
}

/**
 * The parts of a Solana connection the guard and the desk use. `simulate` decides how the player's
 * SOL and USDC change when a transaction is simulated.
 */
export class FakeConnection {
  lamports = new Map<string, bigint>();
  usdc = new Map<string, bigint>();
  /** Token accounts that exist (USDC accounts of the treasury and referrers). */
  existing = new Set<string>();
  simulate: (tx: VersionedTransaction) => { solDelta: bigint; usdcDelta: bigint; err?: unknown } = () => ({ solDelta: -5000n, usdcDelta: 0n });
  simulated: VersionedTransaction[] = [];
  async getAddressLookupTable() { return { value: null }; }
  async getAccountInfo(pk: PublicKey) { return this.existing.has(pk.toBase58()) ? { lamports: 2_039_280, data: Buffer.alloc(165), owner: PublicKey.default, executable: false } : null; }
  async getBalance(pk: PublicKey) { return Number(this.lamports.get(pk.toBase58()) ?? 0n); }
  async getTokenAccountBalance(pk: PublicKey) {
    if (!this.usdc.has(pk.toBase58())) throw new Error('could not find account');
    return { value: { amount: this.usdc.get(pk.toBase58())!.toString(), decimals: 6 } };
  }
  async simulateTransaction(tx: VersionedTransaction, opts: any) {
    this.simulated.push(tx);
    const r = this.simulate(tx);
    if (r.err) return { value: { err: r.err, logs: ['Program failed: custom error'], accounts: null } };
    const [owner, ata] = opts.accounts.addresses as string[];
    const usdcAfter = (this.usdc.get(ata) ?? 0n) + r.usdcDelta;
    const data = Buffer.alloc(165);
    data.writeBigUInt64LE(usdcAfter < 0n ? 0n : usdcAfter, 64);
    return { value: { err: null, logs: [], accounts: [
      { lamports: Number((this.lamports.get(owner) ?? 0n) + r.solDelta), data: ['', 'base64'] },
      { lamports: 2_039_280, data: [data.toString('base64'), 'base64'] },
    ] } };
  }
}

export class FakeChain implements Chain {
  readonly fake = new FakeConnection();
  connection = this.fake as unknown as Connection;
  sent: Transaction[] = [];
  sentRaw: Buffer[] = [];
  failSend = false;
  failNextSends = 0;
  blockhash = Keypair.generate().publicKey.toBase58();
  async latestBlockhash() {
    return { blockhash: this.blockhash, lastValidBlockHeight: 1000 };
  }
  async balance(a: string) {
    return this.fake.lamports.get(a) ?? 0n;
  }
  async tokenBalances(owner: string): Promise<TokenBalance[]> {
    const ata = usdcAta(owner);
    const amount = this.fake.usdc.get(ata);
    return amount === undefined ? [] : [{ mint: USDC_MINT, account: ata, amount, decimals: 6, program: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }];
  }
  async sendAndConfirm(raw: Buffer) {
    if (this.failSend || this.failNextSends-- > 0) throw Object.assign(new Error('Transaction failed on chain.'), { name: 'ChainError' });
    this.sentRaw.push(raw);
    try {
      const tx = Transaction.from(raw);
      this.sent.push(tx);
      return Buffer.from(tx.signature!).toString('hex').slice(0, 64);
    } catch {
      return 'swap-' + this.sentRaw.length;
    }
  }
}

/** A v0 transaction shaped like Jupiter's: compute budget, the program call, optional keeper signer. */
export function jupiterTx(owner: string, program: string, opts: { keeper?: boolean; jupiterSigned?: boolean } = {}): string {
  const payer = new PublicKey(owner);
  const keeper = Keypair.generate();
  const cosigner = Keypair.generate();
  const keys = [{ pubkey: payer, isSigner: true, isWritable: true }];
  if (opts.keeper) keys.push({ pubkey: keeper.publicKey, isSigner: true, isWritable: false });
  if (opts.jupiterSigned) keys.push({ pubkey: cosigner.publicKey, isSigner: true, isWritable: false });
  const msg = MessageV0.compile({
    payerKey: payer,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }),
      new TransactionInstruction({ programId: new PublicKey(program), keys, data: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]) }),
    ],
  });
  const tx = new VersionedTransaction(msg);
  if (opts.jupiterSigned) tx.sign([cosigner]);
  return Buffer.from(tx.serialize()).toString('base64');
}

/** Answers Jupiter's endpoints from memory and records what was executed. */
export class FakeJupiterApi {
  executed: { url: string; body: any }[] = [];
  market = { marketId: 'POLY-1', title: 'Nuggets', status: 'open', provider: 'polymarket', pricing: { buyYesPriceUsd: 720000, buyNoPriceUsd: 290000, sellYesPriceUsd: 710000, sellNoPriceUsd: 280000 } };
  predictPositions: any[] = [];
  perpPositions: any[] = [];
  program = PREDICTION_PROGRAM;
  perpPrice = '72.5';
  failExecute = false;
  fetch = async (url: string, init?: { method?: string; body?: any }) => {
    const u = new URL(url);
    const path = u.pathname;
    const body = init?.body;
    if (path.endsWith('/prediction/v1/events')) {
      return { data: [{ eventId: 'POLY-E1', category: 'sports', metadata: { title: 'Nuggets vs. 76ers', closeTime: '2026-12-04T00:00:00Z' }, volumeUsd: '5000000000', volume24hr: '900000000', markets: [this.market] }] };
    }
    if (path.includes('/prediction/v1/markets/')) return this.market;
    if (path.endsWith('/prediction/v1/trades')) return { data: [{ ownerPubkey: 'SECRETWALLET111111111111111111111111111111', marketTitle: 'Nuggets', eventTitle: 'Nuggets vs. 76ers', side: 'yes', action: 'buy', amountUsd: '9550000', timestamp: 1796240000 }] };
    if (path.endsWith('/prediction/v1/positions')) return { data: this.predictPositions };
    if (path.endsWith('/prediction/v1/orders')) return { transaction: jupiterTx(body.ownerPubkey, this.program), execution: { context: { orderId: 'o-1' } }, requiredSigners: [body.ownerPubkey] };
    if (/\/prediction\/v1\/positions\/.+\/claim$/.test(path)) return { transaction: jupiterTx(body.ownerPubkey, this.program), execution: { context: { claim: true } } };
    if (path.endsWith('/prediction/v1/execute')) {
      this.executed.push({ url, body });
      return this.failExecute ? { status: 'Failed', error: 'no fill' } : { status: 'Success', signature: 'pred-sig-' + this.executed.length, error: null };
    }
    if (path.endsWith('/market-stats')) return { price: this.perpPrice, priceChange24H: '-1.02', priceHigh24H: '74.1', priceLow24H: '71.8', volume: '115803528' };
    if (path.endsWith('/pool-info')) return { longUtilizationPercent: '10.2', shortUtilizationPercent: '59.8', longBorrowRatePercent: '0.0015', shortBorrowRatePercent: '0.0006', openFeePercent: '0.06' };
    if (path.endsWith('/jlp-info')) return { aumUsdFormatted: '672141183.22', jlpAprPct: '20.55', jlpPriceUsdFormatted: '3.68' };
    if (path.endsWith('/top-traders')) return { topTradersByPnl: [{ owner: '6hfJes2DEhRduFYCzMwk1pakYEHoeqAT8GkP5uDYDu54', totalPnlUsd: '38571879750', totalVolumeUsd: '1584905103980' }] };
    if (path.endsWith('/v1/positions') && !init?.method) return { dataList: this.perpPositions, count: this.perpPositions.length };
    if (path.endsWith('/positions/increase')) {
      const collateral = Number(body.collateralTokenDelta) / 1e6;
      return { positionPubkey: Keypair.generate().publicKey.toBase58(), serializedTxBase64: jupiterTx(body.walletAddress, PERPS_PROGRAM, { keeper: true, jupiterSigned: true }), quote: { entryPriceUsd: '72.50', liquidationPriceUsd: '36.44', positionSizeUsd: (collateral * Number(body.leverage)).toFixed(2), openFeeUsd: '0.0174', priceImpactFeeUsd: '0.0029' } };
    }
    if (path.endsWith('/positions/decrease')) return { serializedTxBase64: jupiterTx(body.walletAddress, PERPS_PROGRAM, { keeper: true, jupiterSigned: true }) };
    if (path.endsWith('/transaction/execute')) {
      this.executed.push({ url, body });
      if (this.failExecute) throw Object.assign(new Error('Jupiter answered 500.'), { name: 'JupiterError' });
      return { action: body.action, txid: 'perps-sig-' + this.executed.length };
    }
    if (path.endsWith('/swap/v1/quote')) return { outAmount: '14500000', otherAmountThreshold: '14350000' };
    if (path.endsWith('/swap/v1/swap')) return { swapTransaction: jupiterTx(body.userPublicKey, 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'), lastValidBlockHeight: 999 };
    throw new Error('unexpected Jupiter call ' + path);
  };
}

export function setup(over: Partial<TradingConfig> = {}) {
  let config = testConfig(over);
  let now = Date.UTC(2026, 11, 3, 12);
  const store = new TradingStore(null);
  const wallets = new FakeWallets();
  const chain = new FakeChain();
  const api = new FakeJupiterApi();
  const jupiter = new Jupiter(() => 'test-key', api.fetch, () => now);
  const history: Record<string, number[]> = {};
  const service = new TradingService({ config: () => config, store, wallets, chain, jupiter, now: () => now, closes: async (a) => history[a] ?? [] });
  if (config.treasuryAddress) chain.fake.existing.add(usdcAta(config.treasuryAddress));
  return {
    service, store, wallets, chain, api, jupiter, history,
    get config() { return config; },
    setConfig: (c: Partial<TradingConfig>) => (config = { ...config, ...c }),
    advance: (ms: number) => (now += ms),
    /** Links a wallet, accepts the notices and funds it with SOL and USDC. */
    async player(name: string, usdcMicro = 200_000_000n, lamports = 1_000_000_000n) {
      await service.link(name, 'privy:' + name);
      service.acknowledge(name, { adult: true, risk: true });
      const address = store.account(name)!.address;
      chain.fake.lamports.set(address, lamports);
      chain.fake.usdc.set(usdcAta(address), usdcMicro);
      chain.fake.existing.add(usdcAta(address));
      return address;
    },
  };
}

let n = 0;
export const rid = () => 'req-' + (++n).toString().padStart(6, '0') + '-' + Math.random().toString(36).slice(2, 8);
