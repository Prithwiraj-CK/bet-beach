import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
// @ts-expect-error plain JavaScript, run directly by Node on the server
import { SETTINGS_TEMPLATE, blockers, ensureSecrets, layout, nakamaConfig, parseSettings, publicHost, readSettings, tradingEnv, webEnv } from '../windows/lib.mjs';
// @ts-expect-error plain JavaScript, run directly by Node on the server
import { open, seal } from '../windows/backup.mjs';

const folder = () => mkdtempSync(path.join(os.tmpdir(), 'resort-deploy-'));

test('settings saved by Windows editors are read', () => {
  const text = '﻿# note\r\nPUBLIC_HOST=play.example.com\r\nPRIVY_APP_ID = "abc" \r\nEMPTY=\r\n';
  assert.deepEqual(parseSettings(text), { PUBLIC_HOST: 'play.example.com', PRIVY_APP_ID: 'abc' });
  const file = path.join(folder(), 'settings.env');
  writeFileSync(file, Buffer.from(text, 'utf16le'));
  assert.equal(readSettings(file).PRIVY_APP_ID, 'abc');
});

test('a fresh server stays closed until sign-in is set up', () => {
  const missing = blockers(parseSettings(SETTINGS_TEMPLATE));
  assert.equal(missing.length, 2);
  assert.deepEqual(blockers({ PRIVY_APP_ID: 'a', PRIVY_APP_SECRET: 'b' }), []);
});

test('only a plain host name is accepted', () => {
  assert.equal(publicHost({ PUBLIC_HOST: 'https://Play.Example.com/' }), 'play.example.com');
  assert.equal(publicHost({}), '');
  for (const bad of ['play.example.com/path', 'localhost', 'a b.com', 'x.com:80']) assert.throws(() => publicHost({ PUBLIC_HOST: bad }), bad);
});

test('server keys are random, kept, and Nakama listens on this machine only', () => {
  const home = folder();
  const paths = layout(home);
  const secrets = ensureSecrets(paths.secrets);
  assert.deepEqual(ensureSecrets(paths.secrets), secrets);
  assert.equal(new Set(Object.values(secrets)).size, Object.keys(secrets).length);
  const config = nakamaConfig({ settings: {}, secrets, paths, release: home });
  assert.equal(config.match(/address: "127\.0\.0\.1"/g)?.length, 2);
  for (const name of ['sessionKey', 'refreshKey', 'httpKey', 'consoleKey', 'consolePassword', 'signInSecret', 'dbPassword']) assert.ok(config.includes(secrets[name]), name);
  assert.ok(!config.includes('defaultencryptionkey'));
});

test('real trading is on only with the exact word and every key, and never from the machine', () => {
  const home = folder();
  const paths = layout(home);
  const secrets = ensureSecrets(paths.secrets);
  const base = { PRIVY_APP_ID: 'a', PRIVY_APP_SECRET: 'b', PRIVY_SIGNER_ID: 's', PRIVY_POLICY_ID: 'p' };
  const machine = { TRADING_ENABLED: 'true', PRIVY_SIGNER_PRIVATE_KEY: 'k', TRADING_TREASURY_ADDRESS: 't', PATH: 'x' };
  // The machine's own environment never switches it on.
  let env = tradingEnv({ settings: base, secrets, paths }, machine);
  assert.equal(env.TRADING_ENABLED, 'false');
  assert.equal(env.PRIVY_SIGNER_PRIVATE_KEY, undefined);
  assert.equal(env.PATH, 'x');
  // The flag without the key, or a loose spelling, stays off.
  for (const settings of [{ ...base, TRADING_ENABLED: 'true' }, { ...base, TRADING_ENABLED: 'yes', PRIVY_SIGNER_PRIVATE_KEY: 'k', TRADING_TREASURY_ADDRESS: 't' }, { ...base, TRADING_ENABLED: 'true', PRIVY_SIGNER_PRIVATE_KEY: 'k' }]) {
    env = tradingEnv({ settings, secrets, paths }, {});
    assert.equal(env.TRADING_ENABLED, 'false');
    assert.equal(env.PRIVY_SIGNER_PRIVATE_KEY, undefined);
  }
  // Flag plus every value: on.
  env = tradingEnv({ settings: { ...base, TRADING_ENABLED: 'true', PRIVY_SIGNER_PRIVATE_KEY: 'k', TRADING_TREASURY_ADDRESS: 't' }, secrets, paths }, {});
  assert.equal(env.TRADING_ENABLED, 'true');
  assert.match(env.TRADING_CONFIG_FILE, /real-trading\.json$/);
  assert.equal(env.TRADING_TREASURY_ADDRESS, 't');
  // The real-money Trend bot: off by default, never from the machine, and only reachable once real trading is on.
  assert.equal(env.TREND_REAL_ENABLED, 'false');
  env = tradingEnv({ settings: { ...base, TRADING_ENABLED: 'true', PRIVY_SIGNER_PRIVATE_KEY: 'k', TRADING_TREASURY_ADDRESS: 't', TREND_REAL_ENABLED: 'true', TREND_REAL_CAP_USD: '10' }, secrets, paths }, { TREND_REAL_ENABLED: 'true' });
  assert.equal(env.TREND_REAL_ENABLED, 'true');
  assert.equal(env.TREND_REAL_CAP_USD, '10');
  env = tradingEnv({ settings: { ...base, TREND_REAL_ENABLED: 'true' }, secrets, paths }, { TREND_REAL_ENABLED: 'true' });
  assert.equal(env.TREND_REAL_ENABLED, 'false');
  assert.equal(webEnv({ settings: { PUBLIC_HOST: 'play.example.com' } }, {}).PUBLIC_HOST, 'play.example.com');
});

test('a backup opens only with its passphrase', () => {
  const sealed = seal([['a.txt', Buffer.from('hello')]], 'a long enough phrase');
  assert.ok(!sealed.includes('hello'));
  assert.equal(open(sealed, 'a long enough phrase')[0][1].toString(), 'hello');
  assert.throws(() => open(sealed, 'a different phrase!!'), /Wrong passphrase/);
  const damaged = Buffer.from(sealed);
  damaged[damaged.length - 1] ^= 1;
  assert.throws(() => open(damaged, 'a long enough phrase'));
});

test('the download list is pinned', () => {
  const list = JSON.parse(readFileSync(new URL('../windows/downloads.json', import.meta.url), 'utf8'));
  const { linux, ...windows } = list;
  for (const [name, item] of [...Object.entries<{ url: string; sha256?: string; signer?: string }>(windows), ...Object.entries<{ url: string; sha256?: string }>(linux)]) {
    assert.match(item.url, /^https:\/\/(nodejs\.org|github\.com|get\.enterprisedb\.com|aka\.ms)\//, name);
    assert.ok(/^[0-9a-f]{64}$/.test(item.sha256 ?? '') || item.signer, name);
  }
});
