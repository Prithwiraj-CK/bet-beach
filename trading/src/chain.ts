import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { Connection, PublicKey } from '@solana/web3.js';
import { guardStatusChecks } from '../../markets/src/rpc.js';

export interface TokenBalance {
  mint: string;
  account: string;
  amount: bigint;
  decimals: number;
  program: string;
}

/** Reads and sends on Solana. Tests replace it with a fake that records what would be sent. */
export interface Chain {
  connection: Connection;
  latestBlockhash(): Promise<{ blockhash: string; lastValidBlockHeight: number }>;
  balance(address: string): Promise<bigint>;
  tokenBalances(owner: string): Promise<TokenBalance[]>;
  /** Sends a fully signed transaction and waits for confirmation. Returns the signature. */
  sendAndConfirm(raw: Buffer, lastValidBlockHeight: number, blockhash: string): Promise<string>;
}

export class SolanaChain implements Chain {
  private currentUrl = '';
  private currentConn!: Connection;
  private readonly getUrl: () => string;

  constructor(rpcUrl: string | (() => string), private readonly resendMs = 2000) {
    this.getUrl = typeof rpcUrl === 'function' ? rpcUrl : () => rpcUrl;
    this.refresh();
  }

  private refresh(): Connection {
    const raw = this.getUrl();
    const url = /^https?:\/\//i.test(raw) ? raw : 'https://api.mainnet-beta.solana.com';
    if (url !== this.currentUrl) {
      this.currentUrl = url;
      this.currentConn = guardStatusChecks(new Connection(url, 'confirmed'));
    }
    return this.currentConn;
  }

  get connection(): Connection {
    return this.refresh();
  }
  latestBlockhash() {
    return this.connection.getLatestBlockhash('confirmed');
  }
  async balance(address: string) {
    return BigInt(await this.connection.getBalance(new PublicKey(address), 'confirmed'));
  }
  async tokenBalances(owner: string) {
    const out: TokenBalance[] = [];
    for (const program of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
      const res = await this.connection.getParsedTokenAccountsByOwner(new PublicKey(owner), { programId: program }, 'confirmed');
      for (const a of res.value) {
        const info = (a.account.data as any).parsed?.info;
        if (!info) continue;
        out.push({ mint: info.mint, account: a.pubkey.toBase58(), amount: BigInt(info.tokenAmount.amount), decimals: info.tokenAmount.decimals, program: program.toBase58() });
      }
    }
    return out;
  }
  async sendAndConfirm(raw: Buffer, lastValidBlockHeight: number, blockhash: string) {
    // Same bytes on a retry produce the same signature, so Solana cannot run it twice.
    const signature = await this.connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3, preflightCommitment: 'confirmed' });
    // Solana can drop a transaction without saying so. Until it lands or expires, the same signed bytes are sent
    // again; they carry one signature, so they can only ever run once.
    const again = setInterval(() => { void this.connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {}); }, this.resendMs);
    try {
      const res = await this.connection.confirmTransaction({ signature, blockhash, lastValidBlockHeight }, 'confirmed');
      if (res.value.err) throw new ChainError(`Transaction ${signature} failed on chain.`, signature);
      return signature;
    } catch (e) {
      if (e instanceof ChainError) throw e;
      // Waiting timed out or the connection dropped: ask once more whether it landed before calling it failed.
      const status = (await this.connection.getSignatureStatus(signature, { searchTransactionHistory: true }).catch(() => null))?.value;
      if (status && !status.err && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) return signature;
      throw new ChainError(`Transaction ${signature} was not confirmed. Check your wallet before trying again.`, signature, true);
    } finally {
      clearInterval(again);
    }
  }
}

export class ChainError extends Error {
  /** `uncertain`: it may still have landed, so nothing is given back or retried automatically. */
  constructor(message: string, public readonly signature?: string, public readonly uncertain = false) {
    super(message);
    this.name = 'ChainError';
  }
}
