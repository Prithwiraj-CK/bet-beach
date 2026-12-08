import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PassingError, tradingApi } from '../src/net/trading';

const answer = (status: number, body: unknown, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });
/** Runs one call against a scripted network: each entry is one attempt, an Error standing for a dropped connection. */
async function against(script: (Response | Error)[], run: () => Promise<unknown>) {
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { const next = script[Math.min(calls++, script.length - 1)]!; if (next instanceof Error) throw next; return next.clone(); }) as typeof fetch;
  try { return { value: await run().catch((e: unknown) => e), calls }; }
  finally { globalThis.fetch = real; }
}

test('a dropped connection or a restarting server is retried for reads', async () => {
  const dropped = await against([new TypeError('Failed to fetch'), answer(200, { ok: 1 })], () => tradingApi('GET', 'wallet', undefined, 't'));
  assert.deepEqual(dropped.value, { ok: 1 });
  assert.equal(dropped.calls, 2);
  const restarting = await against([answer(500, '', 'text/plain'), answer(200, [])], () => tradingApi('GET', 'predict/positions', undefined, 't'));
  assert.deepEqual(restarting.value, []);
  assert.equal(restarting.calls, 2);
});

test('an order is never sent a second time, and a silent one says to check first', async () => {
  const dropped = await against([new TypeError('Failed to fetch')], () => tradingApi('POST', 'confirm', {}, 't'));
  assert.equal(dropped.calls, 1);
  assert.ok(dropped.value instanceof PassingError);
  const silent = await against([Object.assign(new Error('timed out'), { name: 'TimeoutError' })], () => tradingApi('POST', 'confirm', {}, 't'));
  assert.equal(silent.calls, 1);
  assert.match((silent.value as Error).message, /Check your open positions/);
});

test('a real answer is shown at once, without retries', async () => {
  const refused = await against([answer(400, { error: 'Not enough USDC.' })], () => tradingApi('GET', 'wallet', undefined, 't'));
  assert.equal(refused.calls, 1);
  assert.equal((refused.value as Error).message, 'Not enough USDC.');
  assert.ok(!(refused.value instanceof PassingError));
});
