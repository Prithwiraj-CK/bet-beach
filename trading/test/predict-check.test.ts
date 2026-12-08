import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JupiterError } from '../src/jupiter.js';
import { setup } from './fakes.js';

const ask = { marketId: 'POLY-1', side: 'yes', usdc: '5' };

test('the ticket is told about missing shares before anything is signed', async () => {
  const t = setup();
  await t.player('ana');
  assert.deepEqual(await t.service.predictCheck('ana', ask), { ok: true });
  let built = 0;
  t.jupiter.buildOrder = async () => { built++; throw new JupiterError('Not enough shares available right now. Try again later.', 400); };
  t.advance(10_000);
  assert.deepEqual(await t.service.predictCheck('ana', ask), { ok: false, reason: 'Not enough shares available right now. Try again later.' });
  // The same question moments later does not go to Jupiter again.
  await t.service.predictCheck('ana', ask);
  assert.equal(built, 1);
});

test('trouble that is not about the market does not block the button', async () => {
  const t = setup();
  await t.player('ben');
  t.jupiter.buildOrder = async () => { throw new JupiterError('Jupiter is busy. Try again.', 502); };
  assert.deepEqual(await t.service.predictCheck('ben', ask), { ok: true });
  // Amounts Jupiter would refuse anyway are left to the ticket's own message.
  assert.deepEqual(await t.service.predictCheck('ben', { ...ask, usdc: '1' }), { ok: true });
});
