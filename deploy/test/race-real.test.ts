import assert from 'node:assert/strict';
import { test } from 'node:test';
// @ts-ignore plain module
import { realFileContent } from '../windows/race-real.mjs';

test('real races stay off unless settings.env turns them on', () => {
  assert.deepEqual(realFileContent({}), { tradingEnabled: true });
  assert.deepEqual(realFileContent({ RACE_REAL_ENABLED: 'false', AFTERLIFE_ADMIN_USER_ID: 'owner' }), { tradingEnabled: true });
});

test('real races are invite-only: with no list they go to the owner alone, and never to everyone', () => {
  assert.deepEqual(realFileContent({ RACE_REAL_ENABLED: 'true', AFTERLIFE_ADMIN_USER_ID: 'owner' }), { tradingEnabled: true, raceRealEnabled: true, raceRealAllow: ['owner'] });
  assert.deepEqual(realFileContent({ RACE_REAL_ENABLED: 'true' }), { tradingEnabled: true }, 'no one to invite: stays off');
  const c = realFileContent({ RACE_REAL_ENABLED: 'TRUE', RACE_REAL_ALLOW: ' a , b ,', RACE_REAL_MAX_BET_USD: '3', RACE_REAL_MAX_DAILY_USD: 'x' });
  assert.deepEqual(c, { tradingEnabled: true, raceRealEnabled: true, raceRealAllow: ['a', 'b'], raceRealMaxBetUsd: 3 });
});

test('RACE_REAL_ALLOW=* opens real races to every signed-in player, still with the caps', () => {
  assert.deepEqual(realFileContent({ RACE_REAL_ENABLED: 'true', RACE_REAL_ALLOW: '*', RACE_REAL_MAX_BET_USD: '5', RACE_REAL_MAX_DAILY_USD: '25' }), { tradingEnabled: true, raceRealEnabled: true, raceRealAllow: ['*'], raceRealMaxBetUsd: 5, raceRealMaxDailyUsd: 25 });
});

test('the Bookie Booth switch works the same way: off by default, invite-only, with a cap', () => {
  assert.deepEqual(realFileContent({ AFTERLIFE_ADMIN_USER_ID: 'owner' }), { tradingEnabled: true });
  assert.deepEqual(realFileContent({ BOOKIE_REAL_ENABLED: 'true', AFTERLIFE_ADMIN_USER_ID: 'owner' }), { tradingEnabled: true, bookieRealEnabled: true, bookieRealAllow: ['owner'] });
  assert.deepEqual(realFileContent({ BOOKIE_REAL_ENABLED: 'true' }), { tradingEnabled: true }, 'nobody to invite: stays off');
  assert.deepEqual(realFileContent({ BOOKIE_REAL_ENABLED: 'true', BOOKIE_REAL_ALLOW: '*', BOOKIE_REAL_MAX_DEPOSIT_USD: '3' }), { tradingEnabled: true, bookieRealEnabled: true, bookieRealAllow: ['*'], bookieRealMaxDepositUsd: 3 });
  const both = realFileContent({ RACE_REAL_ENABLED: 'true', RACE_REAL_ALLOW: '*', BOOKIE_REAL_ENABLED: 'true', BOOKIE_REAL_ALLOW: 'a' });
  assert.equal(both.raceRealEnabled, true);
  assert.equal(both.bookieRealEnabled, true);
});
