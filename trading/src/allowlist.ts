import { createHash } from 'node:crypto';
import { getAssociatedTokenAddressSync, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey, Transaction } from '@solana/web3.js';
import { ALLOWED_PROGRAM_IDS, MAX_COMPUTE_UNIT_PRICE, PROGRAMS, WRAPPED_SOL_MINT } from './constants.js';

/**
 * The last check before a player's wallet signs a transaction the server built itself (desk fees and
 * withdrawals), so a failure here means a bug or a tampered dependency: refuse, never "fix up".
 * Transactions Jupiter builds go through guard.ts instead.
 */
export interface SigningRules {
  /** The player's own wallet: fee payer and the only wallet whose funds may move. */
  owner: string;
  /** Other signers the server generated for this transaction (none today). */
  extraSigners: string[];
  /** SOL may go only to these wallets (treasury, the player's referrer, the confirmed withdrawal address). */
  solDestinations: string[];
  /** Token accounts that may receive tokens (only the withdrawal address's token account, on withdraw). */
  tokenDestinations?: string[];
}

export interface TransferSummary {
  /** Lamports sent by System transfers, keyed by destination wallet (wrapping into the player's own wSOL account excluded). */
  sol: Record<string, bigint>;
  /** Raw token amounts sent by Token transfers, keyed by destination token account. */
  tokens: Record<string, bigint>;
}

export class SigningRefused extends Error {
  constructor(public readonly problems: string[]) {
    super('Refused to sign: ' + problems.join('; '));
    this.name = 'SigningRefused';
  }
}

export function anchorDiscriminator(name: string): string {
  return createHash('sha256').update('global:' + name).digest().subarray(0, 8).toString('hex');
}

/** Throws SigningRefused unless every instruction passes. Returns where value goes. */
export function checkTransaction(tx: Transaction, rules: SigningRules): TransferSummary {
  const problems: string[] = [];
  const owner = rules.owner;
  const signersAllowed = new Set([owner, ...rules.extraSigners]);
  const solDest = new Set(rules.solDestinations);
  const tokenDest = new Set(rules.tokenDestinations ?? []);
  const ownerPk = new PublicKey(owner);
  const ownWsol = new Set([
    getAssociatedTokenAddressSync(new PublicKey(WRAPPED_SOL_MINT), ownerPk, true, TOKEN_PROGRAM_ID).toBase58(),
    getAssociatedTokenAddressSync(new PublicKey(WRAPPED_SOL_MINT), ownerPk, true, TOKEN_2022_PROGRAM_ID).toBase58(),
  ]);
  const summary: TransferSummary = { sol: {}, tokens: {} };

  if (!tx.feePayer || tx.feePayer.toBase58() !== owner) problems.push('fee payer is not the player wallet');
  if (tx.instructions.length === 0) problems.push('empty transaction');

  tx.instructions.forEach((ix, i) => {
    const program = ix.programId.toBase58();
    const at = `instruction ${i + 1}`;
    if (!ALLOWED_PROGRAM_IDS.has(program)) {
      problems.push(`${at}: program ${program} is not on the allow-list`);
      return;
    }
    for (const k of ix.keys) {
      if (k.isSigner && !signersAllowed.has(k.pubkey.toBase58())) problems.push(`${at}: unexpected signer ${k.pubkey.toBase58()}`);
    }
    const key = (n: number) => ix.keys[n]?.pubkey.toBase58();
    const d = ix.data;
    switch (program) {
      case PROGRAMS.computeBudget: {
        if (d[0] === 2 && d.length === 5) break; // SetComputeUnitLimit
        if (d[0] === 3 && d.length === 9) {
          if (d.readBigUInt64LE(1) > MAX_COMPUTE_UNIT_PRICE) problems.push(`${at}: priority fee too high`);
          break;
        }
        problems.push(`${at}: compute budget instruction ${d[0]} not allowed`);
        break;
      }
      case PROGRAMS.system: {
        if (d.length !== 12 || d.readUInt32LE(0) !== 2) {
          problems.push(`${at}: only SOL transfers are allowed from the System program`);
          break;
        }
        const from = key(0), to = key(1) ?? '';
        const lamports = d.readBigUInt64LE(4);
        if (from !== owner) problems.push(`${at}: SOL transfer not from the player wallet`);
        if (ownWsol.has(to)) break; // wrapping SOL into the player's own wSOL account
        if (!solDest.has(to)) {
          problems.push(`${at}: SOL transfer to ${to} is not an allowed destination`);
          break;
        }
        summary.sol[to] = (summary.sol[to] ?? 0n) + lamports;
        break;
      }
      case PROGRAMS.token:
      case PROGRAMS.token2022: {
        const kind = d[0];
        if (kind === 17) break; // SyncNative
        if (kind === 9) {
          // CloseAccount: rent and any wSOL go back to the player only.
          if (key(1) !== owner || key(2) !== owner) problems.push(`${at}: token account close must return to the player`);
          break;
        }
        if (kind === 3 || kind === 12) {
          const dest = kind === 3 ? key(1) : key(2);
          const authority = kind === 3 ? key(2) : key(3);
          if (authority !== owner) problems.push(`${at}: token transfer authority is not the player`);
          if (!dest || !tokenDest.has(dest)) problems.push(`${at}: token transfer to ${dest} is not allowed`);
          else summary.tokens[dest] = (summary.tokens[dest] ?? 0n) + d.readBigUInt64LE(1);
          break;
        }
        problems.push(`${at}: token instruction ${kind} not allowed`);
        break;
      }
      case PROGRAMS.associatedToken: {
        if (!(d.length === 0 || d[0] === 0 || d[0] === 1)) problems.push(`${at}: associated token instruction not allowed`);
        else if (key(0) !== owner) problems.push(`${at}: token account must be paid for by the player`);
        break;
      }
    }
  });

  // Every required signature must belong to the player or a server-made position account.
  try {
    const message = tx.compileMessage();
    for (let i = 0; i < message.header.numRequiredSignatures; i++) {
      const signer = message.accountKeys[i].toBase58();
      if (!signersAllowed.has(signer)) problems.push(`signer ${signer} is not allowed`);
    }
  } catch (e) {
    problems.push('transaction does not compile: ' + (e as Error).message);
  }

  if (problems.length) throw new SigningRefused(problems);
  return summary;
}

/** Fee transfers in the signed transactions must equal exactly what the player was shown. */
export function assertFeeTransfers(summaries: TransferSummary[], expected: Record<string, bigint>): void {
  const got: Record<string, bigint> = {};
  for (const s of summaries) for (const [k, v] of Object.entries(s.sol)) got[k] = (got[k] ?? 0n) + v;
  const keys = new Set([...Object.keys(got), ...Object.keys(expected).filter((k) => expected[k] > 0n)]);
  const problems: string[] = [];
  for (const k of keys) if ((got[k] ?? 0n) !== (expected[k] ?? 0n)) problems.push(`transfer to ${k} is ${got[k] ?? 0n}, expected ${expected[k] ?? 0n}`);
  if (problems.length) throw new SigningRefused(problems);
}
