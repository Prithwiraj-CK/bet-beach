import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maxAmount, money, roughLiquidation, signed, signedPct, tone } from '../src/ui/desk/format';

test('Max leaves room for the desk fee, which is charged on top', () => {
  const bet = maxAmount(100, 0.1, 1, 250);
  assert.ok(bet * 1.001 <= 100, 'stake and fee fit the free balance');
  assert.ok((bet + 0.01) * 1.001 > 100, 'and not a cent more would');
  const perp = maxAmount(100, 0.05, 20, 250);
  assert.ok(perp + perp * 20 * 0.0005 <= 100, 'a leveraged position pays the fee on its size');
});

test('Max never passes the cap for one trade, and an empty account offers nothing', () => {
  assert.equal(maxAmount(900, 0.1, 1, 250), 250);
  assert.equal(maxAmount(0, 0.1, 1, 250), 0);
  assert.equal(maxAmount(-3, 0.1, 1, 250), 0);
});

test('profit and loss always shows which way it went', () => {
  assert.equal(signed(1.234), '+$1.23');
  assert.equal(signed(-0.5), '-$0.50');
  assert.equal(signed(0.001), '$0.00');
  assert.equal(signedPct(-12.345), '-12.35%');
  assert.deepEqual([tone(1), tone(-1), tone(0)], ['up', 'down', 'flat']);
  assert.equal(money(12345.6), '$12,346');
  assert.equal(money(-3), '-$3.00');
});

test('the liquidation estimate is the right side of the price and tightens with leverage', () => {
  assert.ok(Math.abs(roughLiquidation(55.26, 'long', 5) - 44.39) < 0.1, 'close to what a filled 5x long reports');
  assert.ok(roughLiquidation(100, 'short', 5) > 100);
  assert.ok(roughLiquidation(100, 'long', 20) > roughLiquidation(100, 'long', 2));
});
