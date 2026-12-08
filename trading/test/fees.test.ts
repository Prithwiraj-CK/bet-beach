import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatSol, formatUsdc, parseSolToLamports, parseUsdc, splitUsdcFee, USDC_FEE_CAP_MICRO, usdcFee } from '../src/fees.js';

test('USDC fees are basis points of the basis, rounded down and capped', () => {
  assert.equal(usdcFee(20_000_000n, 100), 200_000n);
  assert.equal(usdcFee(250_000_000n, 5), 125_000n);
  assert.equal(usdcFee(999n, 100), 9n);
  assert.equal(usdcFee(10_000_000_000n, 500), USDC_FEE_CAP_MICRO);
  for (const bad of [0, -5, 501, 1.5, NaN]) assert.equal(usdcFee(20_000_000n, bad), 0n, String(bad));
});

test('referral split: 20% to a referrer with a USDC account, always adding up', () => {
  for (const total of [1n, 4n, 5n, 99n, 200_000n, 123_457n]) {
    const s = splitUsdcFee(total, { hasUsdcAccount: true });
    assert.equal(s.treasury + s.referrer, total);
    assert.equal(s.referrer, (total * 20n) / 100n);
  }
  assert.deepEqual(splitUsdcFee(500_000n, null), { total: 500_000n, treasury: 500_000n, referrer: 0n });
  assert.deepEqual(splitUsdcFee(500_000n, { hasUsdcAccount: false }), { total: 500_000n, treasury: 500_000n, referrer: 0n, referralNote: 'referrer-wallet-unfunded' });
});

test('USDC and SOL text parsing and formatting', () => {
  assert.equal(parseUsdc('12.5'), 12_500_000n);
  assert.equal(parseUsdc('0.000001'), 1n);
  for (const bad of ['', '-1', '1e3', '1.1234567', 'abc', '12345678']) assert.equal(parseUsdc(bad), null, bad);
  assert.equal(formatUsdc(12_509_999n), '12.50');
  assert.equal(formatUsdc(-1_000_000n), '-1.00');
  assert.equal(parseSolToLamports('0.5'), 500_000_000n);
  assert.equal(formatSol(1_500_000_000n), '1.500000000');
});
