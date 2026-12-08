import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { assertSignedSame, checkJupiterTransaction, verifyEd25519 } from '../src/guard.js';
import { FakeConnection, jupiterTx, PERPS_PROGRAM, PREDICTION_PROGRAM, usdcAta } from './fakes.js';

const owner = Keypair.generate();
const rules = { owner: owner.publicKey.toBase58(), maxUsdcOut: 20_000_000n, maxSolOut: 25_000_000n, allowKeeperSigner: false };
function conn() {
  const c = new FakeConnection();
  c.lamports.set(owner.publicKey.toBase58(), 1_000_000_000n);
  c.usdc.set(usdcAta(owner.publicKey.toBase58()), 100_000_000n);
  c.simulate = () => ({ solDelta: -5000n, usdcDelta: -20_000_000n });
  return c as any;
}

test('a Jupiter prediction order within the confirmed amount passes', async () => {
  const r = await checkJupiterTransaction(conn(), jupiterTx(owner.publicKey.toBase58(), PREDICTION_PROGRAM), rules);
  assert.equal(r.usdcDelta, -20_000_000n);
  assert.ok(r.programs.includes(PREDICTION_PROGRAM));
});

test('someone else as fee payer, or an unsigned stranger, is refused', async () => {
  await assert.rejects(checkJupiterTransaction(conn(), jupiterTx(Keypair.generate().publicKey.toBase58(), PREDICTION_PROGRAM), rules), /fee payer/);
  await assert.rejects(checkJupiterTransaction(conn(), jupiterTx(owner.publicKey.toBase58(), PERPS_PROGRAM, { keeper: true }), rules), /unexpected signer/);
});

test('perps may carry one keeper slot, and slots Jupiter already signed', async () => {
  const tx = jupiterTx(owner.publicKey.toBase58(), PERPS_PROGRAM, { keeper: true, jupiterSigned: true });
  await assert.doesNotReject(checkJupiterTransaction(conn(), tx, { ...rules, allowKeeperSigner: true }));
});

test('unreadable bytes are refused', async () => {
  await assert.rejects(checkJupiterTransaction(conn(), 'bm90IGEgdHJhbnNhY3Rpb24=', rules), /cannot be read/);
});

test('the signed copy must carry the same message and a valid player signature', () => {
  const b64 = jupiterTx(owner.publicKey.toBase58(), PREDICTION_PROGRAM);
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, 'base64'));
  const signed = VersionedTransaction.deserialize(Buffer.from(b64, 'base64'));
  signed.sign([owner]);
  assert.doesNotThrow(() => assertSignedSame(tx, Buffer.from(signed.serialize()).toString('base64'), owner.publicKey.toBase58()));
  assert.throws(() => assertSignedSame(tx, b64, owner.publicKey.toBase58()), /signature/);
  const other = VersionedTransaction.deserialize(Buffer.from(jupiterTx(owner.publicKey.toBase58(), PREDICTION_PROGRAM), 'base64'));
  other.sign([owner]);
  assert.throws(() => assertSignedSame(tx, Buffer.from(other.serialize()).toString('base64'), owner.publicKey.toBase58()), /differs/);
  assert.equal(verifyEd25519(owner.publicKey.toBytes(), Buffer.from('x'), new Uint8Array(64)), false);
});
