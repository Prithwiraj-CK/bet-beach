import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { signInTicket } from '../../trading/src/signIn';
import { beforeAuthenticateCustom, beforeAuthenticateDevice, beforeOtherSignIn, beforeUpdateAccount, denyEmailIdentityChange } from '../nakama/src/signIn';

const SECRET = 'a-test-only-shared-secret-of-forty-chars';
const nk = {
  hmacSha256Hash(input: string, key: string) {
    const d = createHmac('sha256', key).update(input).digest();
    return d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength);
  },
} as unknown as nkruntime.Nakama;
const ctx = (secret?: string) => ({ env: secret === undefined ? {} : { EMAIL_SIGN_IN_SECRET: secret } }) as unknown as nkruntime.Context;
const logger = {} as nkruntime.Logger;
const ID = 'did:privy:alice';
const request = (over: { id?: string; exp?: string; proof?: string; create?: boolean; username?: string; secret?: string; ago?: number } = {}) => {
  const t = signInTicket(over.secret ?? SECRET, ID, Date.now() - (over.ago ?? 0));
  return { account: { id: over.id ?? t.id, vars: { exp: over.exp ?? t.exp, proof: over.proof ?? t.proof } }, create: over.create, username: over.username ?? 'alice_1' };
};
const allowed = (data: ReturnType<typeof request>, secret: string | undefined = SECRET) => beforeAuthenticateCustom(ctx(secret), logger, nk, data);

test('a ticket from the trading service signs in, and does not stay on the session', () => {
  const out = allowed(request());
  assert.equal(out.account!.id, ID);
  assert.deepEqual(out.account!.vars, {});
  // Signing back in needs no username.
  allowed(request({ create: false, username: '' }));
});

test('anything but a fresh, untouched ticket is refused', () => {
  const refused = (data: ReturnType<typeof request>, secret: string | undefined = SECRET) => assert.throws(() => allowed(data, secret), (e: any) => e.code === 7);
  refused(request({ id: 'did:privy:mallory' }));
  refused(request({ proof: '0'.repeat(64) }));
  refused(request({ proof: '' }));
  refused(request({ exp: String(Math.floor(Date.now() / 1000) + 3600) }));
  refused(request({ exp: 'soon' }));
  refused(request({ ago: 5 * 60_000 }));
  refused(request({ secret: 'another-secret-another-secret-another' }));
  refused(request({ username: 'No Spaces!' }));
  refused(request({ username: '' }));
  // Without a secret on the game server, nobody gets in this way at all.
  assert.throws(() => beforeAuthenticateCustom(ctx(undefined), logger, nk, request()));
  assert.throws(() => beforeAuthenticateCustom(ctx('short'), logger, nk, request({ secret: 'short' })));
});

test('with email required every other sign-in is closed; without it guests still play', () => {
  const data = { account: { id: 'a-device-id' } };
  assert.throws(() => beforeOtherSignIn(ctx(SECRET), logger, nk, data), (e: any) => e.code === 7 && /email/.test(e.message));
  assert.equal(beforeOtherSignIn(ctx(undefined), logger, nk, data), data);
  assert.equal(beforeOtherSignIn(ctx(''), logger, nk, data), data);
  assert.throws(() => denyEmailIdentityChange(), (e: any) => e.code === 7);
});

test('judge mode: guests sign in by device only with a guest name, and email accounts cannot take one', () => {
  const env = (e: Record<string, string>) => ({ env: e }) as unknown as nkruntime.Context;
  const device = (username: string) => ({ account: { id: 'device-123456789' }, create: true, username }) as nkruntime.AuthenticateDeviceRequest;
  // Without email sign-in, device accounts are the normal way in.
  assert.doesNotThrow(() => beforeAuthenticateDevice(env({}), logger, nk, device('anyone')));
  // Email required, judge mode off: closed.
  assert.throws(() => beforeAuthenticateDevice(env({ EMAIL_SIGN_IN_SECRET: SECRET }), logger, nk, device('guest_abc123')));
  // Judge mode on: only guest names.
  const judge = env({ EMAIL_SIGN_IN_SECRET: SECRET, JUDGE_GUESTS: '1' });
  assert.doesNotThrow(() => beforeAuthenticateDevice(judge, logger, nk, device('guest_abc123')));
  for (const name of ['alice', 'guest_', 'guest_abc', 'guest_abc1234', '']) assert.throws(() => beforeAuthenticateDevice(judge, logger, nk, device(name)), name);
  assert.throws(() => allowed(request({ username: 'guest_abc123' })));
});

test('a guest keeps its guest name, and nobody else can take one', () => {
  const as = (username: string, secret: string = SECRET) => ({ env: secret ? { EMAIL_SIGN_IN_SECRET: secret } : {}, username }) as unknown as nkruntime.Context;
  const update = (ctx: nkruntime.Context, data: Partial<nkruntime.UserUpdateAccount>) => beforeUpdateAccount(ctx, logger, nk, data as nkruntime.UserUpdateAccount);
  assert.throws(() => update(as('guest_abc123'), { username: 'alice' }), (e: any) => e.code === 7);
  assert.throws(() => update(as('alice'), { username: 'guest_abc123' }), (e: any) => e.code === 7);
  // Changing anything else, or sending the same name, stays allowed.
  assert.doesNotThrow(() => update(as('guest_abc123'), { displayName: 'Judge' }));
  assert.doesNotThrow(() => update(as('guest_abc123'), { username: 'guest_abc123' }));
  assert.doesNotThrow(() => update(as('alice'), { username: 'alice_2' }));
  // A local server without email sign-in has no guest rule.
  assert.doesNotThrow(() => update(as('guest_abc123', ''), { username: 'alice' }));
});
