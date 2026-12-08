import { createPublicKey, verify } from 'node:crypto';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey, VersionedTransaction, type AddressLookupTableAccount, type Connection } from '@solana/web3.js';
import { MAX_COMPUTE_UNIT_PRICE } from './constants.js';
import { SigningRefused } from './allowlist.js';
import { USDC_MINT } from './jupiter.js';

/**
 * The last check before a player's wallet signs a transaction that Jupiter built. We cannot read
 * Jupiter's own instructions field by field, so the guard checks what it can know for certain:
 *
 *  1. The player's wallet pays the network fee, and every other signer is either already signed
 *     by Jupiter or (perps only) Jupiter's keeper, who signs after us without changing the message.
 *  2. Every program is one we expect: Jupiter's prediction, perps, oracle and swap programs, and the
 *     standard Solana programs. Anything else is refused and logged for the owner to check.
 *  3. A simulation of the exact transaction moves no more of the player's USDC and SOL than the
 *     amount they confirmed (plus a small allowance for network fees and refundable account rent).
 *
 * Any failure refuses to sign. It never "fixes up" a transaction.
 */
export const JUPITER_PROGRAMS: Record<string, string> = {
  '3ZZuTbwC6aJbvteyVxXUS7gtFYdf7AuXeitx6VyvjvUp': 'Jupiter prediction markets',
  PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu: 'Jupiter perpetuals',
  DoVEsk76QybCEHQGzkvYPWLQu9gzNoZZZt3TPiL597e: 'Jupiter price oracle (Doves)',
  JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4: 'Jupiter swap',
};
export const STANDARD_PROGRAMS: Record<string, string> = {
  '11111111111111111111111111111111': 'System',
  TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA: 'Token',
  TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb: 'Token-2022',
  ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL: 'Associated token',
  ComputeBudget111111111111111111111111111111: 'Compute budget',
  Ed25519SigVerify111111111111111111111111111: 'Ed25519 signature check',
  MemoSq4gqABAXKb96qnH8TyNgHGPkUP1tSHLx5Kpqqf: 'Memo',
};

export interface GuardRules {
  owner: string;
  /** The USDC mint the wallet's balance is read from. Real USDC unless a devnet rehearsal says otherwise. */
  usdcMint?: string;
  /** Most USDC (micro) the player's wallet may lose. 0 for sells, closes and claims. */
  maxUsdcOut: bigint;
  /** Most SOL (lamports) the player's wallet may lose, including network fees and account rent. */
  maxSolOut: bigint;
  /** Perps transactions carry one keeper signature that Jupiter adds after ours. */
  allowKeeperSigner: boolean;
  /** Extra program IDs the owner has checked and allowed in the config. */
  extraPrograms?: string[];
  /** Additional exact signer addresses supplied by a trusted local builder. */
  allowedUnsignedSigners?: string[];
}

export interface GuardResult {
  tx: VersionedTransaction;
  /** What the simulation showed: negative means the player's wallet loses that much. */
  usdcDelta: bigint;
  solDelta: bigint;
  programs: string[];
}

/** Network fees plus refundable account rent a single Jupiter transaction may take from SOL. */
export const SOL_ALLOWANCE = 25_000_000n; // 0.025 SOL

export async function checkJupiterTransaction(connection: Connection, base64: string, rules: GuardRules): Promise<GuardResult> {
  let tx: VersionedTransaction;
  try {
    tx = VersionedTransaction.deserialize(Buffer.from(base64, 'base64'));
  } catch {
    throw new SigningRefused(['Jupiter returned a transaction that cannot be read']);
  }
  const problems: string[] = [];
  const m = tx.message;
  const owner = rules.owner;
  const statics = m.staticAccountKeys.map((k) => k.toBase58());
  if (statics[0] !== owner) problems.push('fee payer is not the player wallet');

  // Signers: the player, plus slots Jupiter already signed, plus at most one keeper for perps.
  let keepers = 0;
  for (let i = 0; i < m.header.numRequiredSignatures; i++) {
    const signer = statics[i];
    if (signer === owner) continue;
    const signed = tx.signatures[i]?.some((b) => b !== 0);
    if (signed) continue;
    if (rules.allowedUnsignedSigners?.includes(signer)) continue;
    if (rules.allowKeeperSigner && keepers === 0) { keepers++; continue; }
    problems.push(`unexpected signer ${signer}`);
  }

  // Programs, with address lookup tables resolved from chain.
  let alts: AddressLookupTableAccount[] = [];
  try {
    alts = await Promise.all(m.addressTableLookups.map(async (l) => {
      const r = await connection.getAddressLookupTable(l.accountKey);
      if (!r.value) throw new Error('missing lookup table');
      return r.value;
    }));
  } catch {
    throw new SigningRefused(['could not read the transaction’s address lookup tables']);
  }
  const keys = m.getAccountKeys({ addressLookupTableAccounts: alts });
  const allowed = new Set([...Object.keys(JUPITER_PROGRAMS), ...Object.keys(STANDARD_PROGRAMS), ...(rules.extraPrograms ?? [])]);
  const programs: string[] = [];
  for (const ix of m.compiledInstructions) {
    const program = keys.get(ix.programIdIndex)?.toBase58() ?? '?';
    programs.push(program);
    if (!allowed.has(program)) problems.push(`program ${program} is not on the allow-list`);
    if (program === 'ComputeBudget111111111111111111111111111111' && ix.data[0] === 3 && ix.data.length >= 9) {
      if (Buffer.from(ix.data).readBigUInt64LE(1) > MAX_COMPUTE_UNIT_PRICE) problems.push('priority fee too high');
    }
  }
  if (problems.length) throw new SigningRefused(problems);

  // Simulate exactly this transaction and compare the player's balances before and after.
  const ownerPk = new PublicKey(owner);
  const usdcAta = getAssociatedTokenAddressSync(new PublicKey(rules.usdcMint ?? USDC_MINT), ownerPk, false, TOKEN_PROGRAM_ID);
  const [solBefore, usdcBefore] = await Promise.all([
    connection.getBalance(ownerPk, 'confirmed').then(BigInt),
    connection.getTokenAccountBalance(usdcAta, 'confirmed').then((r) => BigInt(r.value.amount), () => 0n),
  ]);
  const sim = await connection.simulateTransaction(tx, {
    sigVerify: false,
    replaceRecentBlockhash: true,
    commitment: 'confirmed',
    accounts: { encoding: 'base64', addresses: [owner, usdcAta.toBase58()] },
  });
  if (sim.value.err) {
    const log = (sim.value.logs ?? []).slice(-3).join(' | ').slice(0, 300);
    throw new SigningRefused([`Jupiter's transaction would fail on chain${log ? ': ' + log : ''}`]);
  }
  const [solAfterAcc, usdcAfterAcc] = sim.value.accounts ?? [];
  const solAfter = solAfterAcc ? BigInt(solAfterAcc.lamports) : solBefore;
  const usdcAfter = usdcAfterAcc?.data ? tokenAmount(usdcAfterAcc.data as unknown as [string, string]) : usdcBefore;
  const solDelta = solAfter - solBefore, usdcDelta = usdcAfter - usdcBefore;
  if (-usdcDelta > rules.maxUsdcOut) problems.push(`it would take ${-usdcDelta} micro-USDC, more than the ${rules.maxUsdcOut} confirmed`);
  if (-solDelta > rules.maxSolOut) problems.push(`it would take ${-solDelta} lamports of SOL, more than the ${rules.maxSolOut} allowed`);
  if (problems.length) throw new SigningRefused(problems);
  return { tx, usdcDelta, solDelta, programs };
}

/** SPL token account data: the amount is the u64 at byte 64. */
export function tokenAmount(data: [string, string] | string[]): bigint {
  const raw = Buffer.from(String(data[0] ?? ''), 'base64');
  return raw.length >= 72 ? raw.readBigUInt64LE(64) : 0n;
}

/**
 * Privy must sign exactly the message the guard checked, and the player's signature must be valid.
 * Returns the signed transaction.
 */
export function assertSignedSame(original: VersionedTransaction, signedBase64: string, owner: string): VersionedTransaction {
  const signed = VersionedTransaction.deserialize(Buffer.from(signedBase64, 'base64'));
  const message = Buffer.from(original.message.serialize());
  if (!Buffer.from(signed.message.serialize()).equals(message)) throw new SigningRefused(['signed transaction differs from the one that was checked']);
  const i = signed.message.staticAccountKeys.findIndex((k) => k.toBase58() === owner);
  const sig = i >= 0 ? signed.signatures[i] : undefined;
  if (!sig || !verifyEd25519(new PublicKey(owner).toBytes(), message, sig)) throw new SigningRefused(['the player’s signature is missing or invalid']);
  return signed;
}

export function verifyEd25519(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(publicKey).toString('base64url') }, format: 'jwk' });
    return verify(null, message, key, signature);
  } catch {
    return false;
  }
}
