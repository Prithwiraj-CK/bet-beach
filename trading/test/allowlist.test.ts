import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { assertFeeTransfers, checkTransaction, SigningRefused } from '../src/allowlist.js';

test('fee transfers must match exactly what the player was shown', () => {
  const a = Keypair.generate().publicKey.toBase58();
  assert.doesNotThrow(() => assertFeeTransfers([{ sol: { [a]: 5n }, tokens: {} }], { [a]: 5n }));
  assert.throws(() => assertFeeTransfers([{ sol: { [a]: 6n }, tokens: {} }], { [a]: 5n }), SigningRefused);
});
import { PROGRAMS } from '../src/constants.js';

const owner = Keypair.generate().publicKey;
const treasury = Keypair.generate().publicKey;
const referrer = Keypair.generate().publicKey;
const stranger = Keypair.generate().publicKey;
const position = Keypair.generate();
const rules = { owner: owner.toBase58(), extraSigners: [position.publicKey.toBase58()], solDestinations: [treasury.toBase58(), referrer.toBase58()] };

/** A memo-free no-op from an allowed program, carrying the given signers. */
function plain(signers: PublicKey[] = [owner]) {
  return new TransactionInstruction({
    programId: new PublicKey(PROGRAMS.computeBudget),
    keys: signers.map((pubkey) => ({ pubkey, isSigner: true, isWritable: true })),
    data: Buffer.from([2, 0x40, 0x0d, 0x03, 0x00]),
  });
}

function tx(...ixs: TransactionInstruction[]) {
  const t = new Transaction().add(...ixs);
  t.feePayer = owner;
  t.recentBlockhash = Keypair.generate().publicKey.toBase58();
  return t;
}

const refused = (t: Transaction, r = rules, match?: RegExp) =>
  assert.throws(() => checkTransaction(t, r), (e: unknown) => e instanceof SigningRefused && (!match || match.test((e as Error).message)));

test('a USDC fee transfer to the treasury passes and reports where the tokens go', () => {
  const mint = Keypair.generate().publicKey;
  const dest = getAssociatedTokenAddressSync(mint, treasury);
  const s = checkTransaction(tx(createTransferCheckedInstruction(getAssociatedTokenAddressSync(mint, owner), mint, dest, owner, 7n, 6)), { ...rules, tokenDestinations: [dest.toBase58()] });
  assert.equal(s.tokens[dest.toBase58()], 7n);
});

test('a program outside the allow-list is refused', () => {
  const jupiter = new TransactionInstruction({ programId: new PublicKey('JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'), keys: [], data: Buffer.alloc(1) });
  refused(tx(jupiter), rules, /not on the allow-list/);
});

test('SOL may only go to the treasury, the referrer or the player’s own wSOL account', () => {
  refused(tx(SystemProgram.transfer({ fromPubkey: owner, toPubkey: stranger, lamports: 1 })), rules, /not an allowed destination/);
  // Withdrawal address is not allowed in a trade, only in a withdrawal.
  const withdrawRules = { ...rules, solDestinations: [stranger.toBase58()] };
  assert.doesNotThrow(() => checkTransaction(tx(SystemProgram.transfer({ fromPubkey: owner, toPubkey: stranger, lamports: 1 })), withdrawRules));
});

test('other System instructions (assign, create account) are refused', () => {
  refused(tx(SystemProgram.assign({ accountPubkey: owner, programId: stranger })), rules, /only SOL transfers/);
  const fresh = Keypair.generate();
  refused(tx(SystemProgram.createAccount({ fromPubkey: owner, newAccountPubkey: fresh.publicKey, lamports: 1, space: 0, programId: owner })), { ...rules, extraSigners: [fresh.publicKey.toBase58()] }, /only SOL transfers/);
});

test('fee payer must be the player and only known signers are allowed', () => {
  const t = tx(plain());
  t.feePayer = stranger;
  refused(t, rules, /fee payer/);
  refused(tx(plain([owner, stranger])), rules, /unexpected signer/);
});

test('priority fee above the cap is refused', () => {
  refused(tx(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000_000 })), rules, /priority fee/);
});

test('token accounts may only be closed back to the player', () => {
  const acct = Keypair.generate().publicKey;
  refused(tx(createCloseAccountInstruction(acct, stranger, owner)), rules, /return to the player/);
});

test('token transfers only to an allowed destination token account', () => {
  const mint = Keypair.generate().publicKey;
  const src = getAssociatedTokenAddressSync(mint, owner);
  const dest = getAssociatedTokenAddressSync(mint, stranger);
  const ix = createTransferCheckedInstruction(src, mint, dest, owner, 5n, 6);
  refused(tx(ix), rules, /token transfer/);
  const s = checkTransaction(tx(ix), { ...rules, solDestinations: [stranger.toBase58()], tokenDestinations: [dest.toBase58()] });
  assert.equal(s.tokens[dest.toBase58()], 5n);
});

test('associated token accounts must be paid for by the player', () => {
  const mint = Keypair.generate().publicKey;
  refused(tx(createAssociatedTokenAccountIdempotentInstruction(stranger, getAssociatedTokenAddressSync(mint, owner), owner, mint)), rules, /paid for by the player/);
});
