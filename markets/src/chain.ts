import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { DEVNET_GENESIS, DEVNET_USDC, MAINNET_GENESIS, MAINNET_USDC, PROGRAM_ID } from './config.js';
import { fetchMarkets, marketState, minOutput, quoteSwap } from './quotes.js';
import { AnchorProvider, BN, PmAmmClient, Wallet, type BetPositionAccount, type BetVaultAccount, type LpPositionAccount, type MarketAccount, type Side, type SwapDirection } from './sdk.js';
import { guardStatusChecks } from './rpc.js';

const program = new PublicKey(PROGRAM_ID);
export interface MarketSigner { publicKey: PublicKey }
export interface ChainSettings { network: 'devnet' | 'mainnet-beta'; collateralMint: string }
const DEFAULT_CHAIN: ChainSettings = {network:'devnet',collateralMint:DEVNET_USDC};
const USDC = 1_000_000;

/**
 * The legacy service defaults to devnet and test USDC. The explicit mainnet integration uses
 * real USDC and Privy. Both verify the RPC genesis before constructing a signing provider.
 */
export class Chain {
  readonly connection: Connection;
  private checked: Promise<void> | null = null;
  readonly reader: PmAmmClient;

  readonly collateralMint: PublicKey;
  constructor(rpcUrl: string, readonly settings: ChainSettings = DEFAULT_CHAIN) {
    this.collateralMint = new PublicKey(settings.collateralMint);
    if(settings.network==='mainnet-beta'&&settings.collateralMint!==MAINNET_USDC)throw new Error('Mainnet markets require real USDC.');
    this.connection = guardStatusChecks(new Connection(rpcUrl, 'confirmed'));
    this.reader = PmAmmClient.readOnly(this.connection, program, this.collateralMint);
  }

  assertDevnet(): Promise<void> {return this.assertNetwork();}

  assertNetwork(): Promise<void> {
    this.checked ??= this.connection.getGenesisHash().then((hash) => {
      if (hash !== (this.settings.network === 'devnet' ? DEVNET_GENESIS : MAINNET_GENESIS)) throw new Error('The markets RPC does not match the configured network.');
    }).catch((e) => { this.checked = null; throw e; });
    return this.checked;
  }

  protected async signer(kp: MarketSigner, _maxUsdcOut = 0n, _instruction = ''): Promise<PmAmmClient> {
    await this.assertNetwork();
    if (!(kp instanceof Keypair)) throw new Error('This wallet requires the Privy signer.');
    const provider = new AnchorProvider(this.connection, new Wallet(kp as Keypair), { commitment: 'confirmed' });
    return PmAmmClient.fromProvider(provider, program, this.collateralMint);
  }

  async balances(owner: PublicKey): Promise<{ sol: number; usdc: number }> {
    const ata = getAssociatedTokenAddressSync(this.collateralMint, owner, true);
    const [lamports, token] = await Promise.all([
      this.connection.getBalance(owner),
      this.connection.getTokenAccountBalance(ata).then((b) => Number(b.value.amount)).catch(() => 0),
    ]);
    return { sol: lamports / LAMPORTS_PER_SOL, usdc: token / USDC };
  }

  /** Top up a player's devnet SOL from the builder wallet, for fees and account rent. */
  async sendSol(from: Keypair, to: PublicKey, sol: number): Promise<string> {
    await this.assertNetwork();
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports: Math.round(sol * LAMPORTS_PER_SOL) }));
    return sendAndConfirmTransaction(this.connection, tx, [from], { commitment: 'confirmed' });
  }

  protected resolver(builder: MarketSigner) { return builder.publicKey; }

  /** Move test USDC from one wallet to another (the arena's fee, and starters for new players). Devnet only. */
  async sendUsdc(from: Keypair, to: PublicKey, usdc: number): Promise<string> {
    if (this.settings.network !== 'devnet') throw new Error('Only test money is moved this way.');
    await this.assertDevnet();
    const src = getAssociatedTokenAddressSync(this.collateralMint, from.publicKey, true), dst = getAssociatedTokenAddressSync(this.collateralMint, to, true);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(from.publicKey, dst, to, this.collateralMint),
      createTransferCheckedInstruction(src, this.collateralMint, dst, from.publicKey, BigInt(Math.round(usdc * USDC)), 6),
    );
    return sendAndConfirmTransaction(this.connection, tx, [from], { commitment: 'confirmed' });
  }

  async createBetVault(builder: MarketSigner, input: { name: string; commitSecs: number; marketSecs: number; minTotal: number; voidGraceSecs: number }) {
    const c = await this.signer(builder, 0n, 'initialize_bet_vault');
    return c.send.createBetVault({
      name: input.name, commitDurationSecs: input.commitSecs, marketDurationSecs: input.marketSecs,
      minTotal: input.minTotal, lpBps: 5000, voidGraceSecs: input.voidGraceSecs, resolver: this.resolver(builder),
    });
  }

  async betCommit(player: MarketSigner, vault: PublicKey, side: Side, usdc: number) { return (await this.signer(player, BigInt(Math.round(usdc * 1e6)), 'bet_commit')).send.betCommit(vault, side, usdc); }
  async launch(builder: MarketSigner, vault: PublicKey) { return (await this.signer(builder, 0n, 'launch_bet_vault')).send.launchBetVault(vault); }
  async resolve(builder: MarketSigner, vault: PublicKey, side: Side) { return (await this.signer(builder, 0n, 'resolve_bet_vault')).send.resolveBetVault(vault, side); }
  async settle(builder: MarketSigner, vault: PublicKey) { return (await this.signer(builder, 0n, 'settle_bet_vault')).send.settleBetVault(vault); }
  async voidVault(builder: MarketSigner, vault: PublicKey) { return (await this.signer(builder, 0n, 'void_bet_vault')).send.voidBetVault(vault); }
  async refund(player: MarketSigner, vault: PublicKey) { return (await this.signer(player, 0n, 'refund_bet')).send.refundBet(vault); }
  async claimBet(player: MarketSigner, vault: PublicKey) { return (await this.signer(player, 0n, 'claim_bet')).send.claimBet(vault); }
  async claimWinnings(player: MarketSigner, market: PublicKey) { return (await this.signer(player, 0n, 'claim_winnings')).send.claimWinnings(market); }

  /** Buy or sell outcome tokens on a launched market, with an exact quote and 1% slippage. */
  async swap(player: MarketSigner, market: PublicKey, direction: SwapDirection, amountRaw: number, quotedMinOutput?: number): Promise<{ signature: string; expectedOut: number; fee: number }> {
    const account = await this.reader.fetchMarket(market);
    if (!account) throw new Error('That market is not on chain.');
    const q = quoteSwap(account, direction, amountRaw);
    if (q.out <= 0) throw new Error('That trade is too small.');
    const signature = await (await this.signer(player, direction.startsWith('usdc') ? BigInt(amountRaw) : 0n, 'swap')).send.swap(market, direction, amountRaw, quotedMinOutput ?? minOutput(q));
    return { signature, expectedOut: q.out, fee: q.fee };
  }

  /** Put USDC into a launched market as liquidity (the Bookie Booth). */
  async lpDeposit(player: MarketSigner, market: PublicKey, usdc: number) { return (await this.signer(player, BigInt(Math.round(usdc * 1e6)), 'deposit_liquidity')).send.depositLiquidity(market, usdc); }
  /** Burn liquidity shares: the program pays out the matching YES and NO tokens, and any it already released. */
  async lpWithdraw(player: MarketSigner, market: PublicKey, shares: InstanceType<typeof BN>) { return (await this.signer(player, 0n, 'withdraw_liquidity')).send.withdrawLiquidity(market, shares); }
  /** Turn equal amounts of YES and NO tokens (raw units) back into USDC. */
  async redeemPair(player: MarketSigner, market: PublicKey, amountRaw: number) { return (await this.signer(player, 0n, 'redeem_pair')).send.redeemPair(market, amountRaw); }

  /** Liquidity positions, read in one call. null where the player has none. */
  async lpPositions(pairs: { market: PublicKey; owner: PublicKey }[]): Promise<(LpPositionAccount | null)[]> {
    if (!pairs.length) return [];
    const ns = this.reader.program.account as unknown as { lpPosition: { fetchMultiple(a: PublicKey[]): Promise<(LpPositionAccount | null)[]> } };
    return ns.lpPosition.fetchMultiple(pairs.map((p) => this.reader.lpPosition(p.market, p.owner)));
  }

  quote(account: MarketAccount, direction: SwapDirection, amountRaw: number) { return quoteSwap(account, direction, amountRaw); }

  async vaults(pdas: PublicKey[]): Promise<(BetVaultAccount | null)[]> {
    if (!pdas.length) return [];
    const ns = this.reader.program.account as unknown as { betVault: { fetchMultiple(a: PublicKey[]): Promise<(BetVaultAccount | null)[]> } };
    return ns.betVault.fetchMultiple(pdas);
  }

  markets(pdas: PublicKey[]): Promise<(MarketAccount | null)[]> { return pdas.length ? fetchMarkets(this.reader, pdas) : Promise.resolve([]); }

  position(vault: PublicKey, owner: PublicKey): Promise<BetPositionAccount | null> { return this.reader.fetchBetPosition(vault, owner); }

  /** YES and NO token balances a player holds on a launched market (raw units). */
  async outcomeTokens(market: PublicKey, owner: PublicKey): Promise<{ yes: number; no: number }> {
    const atas = [this.reader.yesMint(market), this.reader.noMint(market)].map((mint) => getAssociatedTokenAddressSync(mint, owner, true));
    const infos = await this.connection.getMultipleParsedAccounts(atas);
    const amount = (i: number) => Number((infos.value[i]?.data as any)?.parsed?.info?.tokenAmount?.amount ?? 0);
    return { yes: amount(0), no: amount(1) };
  }

  price(account: MarketAccount): number { return marketState(account).price; }
}

export const toUsdc = (raw: { toString(): string } | number | bigint) => Number(raw.toString()) / USDC;
export const vaultName = (v: BetVaultAccount) => Buffer.from(v.name as unknown as number[]).toString('utf8').replace(/\0+$/, '');
export const explorer = (address: string) => `https://solscan.io/account/${address}?cluster=devnet`;
export const txLink = (signature: string) => `https://solscan.io/tx/${signature}?cluster=devnet`;
