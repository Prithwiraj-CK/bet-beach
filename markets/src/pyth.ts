import { Connection, PublicKey } from '@solana/web3.js';

/**
 * Pyth prices read straight from Solana: Pyth's sponsored price-feed accounts (PriceUpdateV2),
 * which Pyth keeps updated on devnet as on mainnet. Price questions settle from these, so the
 * result comes from the chain, not from the resort.
 */
export const PYTH_RECEIVER = 'rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ';

export const FEEDS = {
  SOL: { account: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE', feedId: 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d' },
  BTC: { account: '4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo', feedId: 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43' },
} as const;
export type FeedSymbol = keyof typeof FEEDS;

export interface PythPrice { price: number; confidence: number; publishTime: number }

/** A settling update must be published within this long after the end. */
export const SETTLE_WINDOW_SECS = 120;
/** A price to settle on, 'missed' when the moment has passed unseen, or null to keep waiting. */
export type Settle = PythPrice | 'missed' | null;

/**
 * Only the first Pyth update after the end may settle a question. The feed account keeps no history,
 * so if the service only sees an update long after the end (it was down), settling on it would be
 * unfair: the question is voided and every stake returned instead.
 */
export function settleFrom(p: PythPrice, endSecs: number): Settle {
  if (p.publishTime < endSecs) return null;
  return p.publishTime <= endSecs + SETTLE_WINDOW_SECS ? p : 'missed';
}

/** Decode a PriceUpdateV2 account. Throws when it is not the expected Pyth feed. */
export function decodePriceUpdate(data: Buffer, expectedFeedId: string): PythPrice {
  let o = 8 + 32; // discriminator, write authority
  const level = data[o];
  o += level === 0 ? 2 : 1; // VerificationLevel::Partial carries one extra byte
  const feedId = data.subarray(o, o + 32).toString('hex');
  if (feedId !== expectedFeedId) throw new Error('This account is not the expected Pyth price feed.');
  o += 32;
  const price = data.readBigInt64LE(o); o += 8;
  const conf = data.readBigUInt64LE(o); o += 8;
  const expo = data.readInt32LE(o); o += 4;
  const publishTime = Number(data.readBigInt64LE(o));
  const scale = 10 ** expo;
  return { price: Number(price) * scale, confidence: Number(conf) * scale, publishTime };
}

export class Pyth {
  constructor(private readonly connection: Connection) {}

  async price(symbol: FeedSymbol): Promise<PythPrice> {
    const feed = FEEDS[symbol];
    const info = await this.connection.getAccountInfo(new PublicKey(feed.account));
    if (!info) throw new Error(`The ${symbol} price feed is not available.`);
    if (info.owner.toBase58() !== PYTH_RECEIVER) throw new Error('That price account is not owned by Pyth.');
    return decodePriceUpdate(info.data, feed.feedId);
  }

  /** The price that settles a question ending at `endSecs`; see `settleFrom`. */
  async settlingPrice(symbol: FeedSymbol, endSecs: number): Promise<Settle> {
    return settleFrom(await this.price(symbol), endSecs);
  }
}
