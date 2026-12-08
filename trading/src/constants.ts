/** Fixed numbers for the trading desks. */

export const LAMPORTS_PER_SOL = 1_000_000_000n;

/** 20% of each fee goes to the player's referrer. */
export const REFERRAL_SHARE_PERCENT = 20n;
/** Rent-exempt minimum for a plain wallet. A transfer that leaves a wallet below it fails. */
export const RENT_EXEMPT_MIN_LAMPORTS = 890_880n;

export const PROGRAMS = {
  system: '11111111111111111111111111111111',
  token: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  token2022: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  associatedToken: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
  computeBudget: 'ComputeBudget111111111111111111111111111111',
} as const;

export const ALLOWED_PROGRAM_IDS: ReadonlySet<string> = new Set(Object.values(PROGRAMS));

export const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112';

/** Highest priority price the server will sign, in micro-lamports per compute unit. */
export const MAX_COMPUTE_UNIT_PRICE = 2_000_000n;
/** How long a shown quote (and its exact fee) stays valid. A Solana blockhash lasts about 60 s. */
export const QUOTE_TTL_MS = 45_000;
