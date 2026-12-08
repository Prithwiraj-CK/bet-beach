import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SolanaChain } from '../src/chain.js';

/** A chain whose confirmation is decided by the test, counting every time the transaction is sent. */
function chain(confirm: () => Promise<{ value: { err: unknown } }>, landed = false) {
  const c = new SolanaChain('http://127.0.0.1:1', 5);
  const sent: { raw: string; skipPreflight?: boolean }[] = [];
  Object.assign(c.connection, {
    sendRawTransaction: async (raw: Buffer, o: { skipPreflight?: boolean }) => { sent.push({ raw: raw.toString('hex'), skipPreflight: o.skipPreflight }); return 'sig'; },
    confirmTransaction: confirm,
    getSignatureStatus: async () => ({ value: landed ? { err: null, confirmationStatus: 'confirmed' } : null }),
  });
  return { c, sent };
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('the same signed transaction is sent again until it is confirmed, then no more', async () => {
  const { c, sent } = chain(async () => { await wait(60); return { value: { err: null } }; });
  assert.equal(await c.sendAndConfirm(Buffer.from([1, 2, 3]), 10, 'hash'), 'sig');
  assert.ok(sent.length > 2, String(sent.length));
  assert.equal(new Set(sent.map((s) => s.raw)).size, 1, 'never a different transaction');
  assert.equal(sent[0].skipPreflight, false, 'the first send is still checked');
  const count = sent.length;
  await wait(30);
  assert.equal(sent.length, count);
});

test('a transaction that expires stops being sent and is reported as unconfirmed', async () => {
  const { c, sent } = chain(async () => { await wait(30); throw new Error('block height exceeded'); });
  await assert.rejects(c.sendAndConfirm(Buffer.from([1]), 10, 'hash'), (e: Error & { uncertain?: boolean }) => e.uncertain === true && /not confirmed/.test(e.message));
  const count = sent.length;
  await wait(30);
  assert.equal(sent.length, count);
});
