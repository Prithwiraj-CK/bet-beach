/**
 * Who may sign in. With `EMAIL_SIGN_IN_SECRET` in the runtime environment, every account belongs to an
 * email: the trading service checks the player's Privy login and signs a short-lived ticket, and that
 * ticket is the only way in. Without it the server keeps guest accounts, for local play and tests.
 */
import { GUEST_NAME, SIGN_IN_SECRET_MIN, SIGN_IN_TTL_SEC, isGuestName, signInMessage } from '@afterlife/shared';

const PERMISSION_DENIED = 7;

function refuse(message: string): never {
  throw { message, code: PERMISSION_DENIED };
}

function hex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  return out;
}

/** Compares without stopping at the first wrong character. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return different === 0;
}

export const emailSignInRequired = (ctx: nkruntime.Context) => !!ctx.env['EMAIL_SIGN_IN_SECRET'];
/** Judge mode: guests may try the resort with test money even though accounts otherwise need an email. */
export const judgeGuestsOn = (ctx: nkruntime.Context) => ctx.env['JUDGE_GUESTS'] === '1';

/** A secret too short to sign with would lock every player out, so the server does not start with one. */
export function checkSignInSetting(ctx: nkruntime.Context): void {
  const secret = ctx.env['EMAIL_SIGN_IN_SECRET'];
  if (secret && secret.length < SIGN_IN_SECRET_MIN) throw Error('EMAIL_SIGN_IN_SECRET must be at least ' + SIGN_IN_SECRET_MIN + ' characters.');
}

/**
 * A custom sign-in is an email sign-in. It is never accepted without a valid ticket, whatever the
 * mode: otherwise anyone who learned a player's Privy ID could sign in as them.
 */
export function beforeAuthenticateCustom(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.AuthenticateCustomRequest) {
  const secret = ctx.env['EMAIL_SIGN_IN_SECRET'] || '';
  const account = data.account;
  const id = (account && account.id) || '';
  const vars = (account && account.vars) || {};
  const expires = Number(vars['exp']);
  const now = Math.floor(Date.now() / 1000);
  if (secret.length < SIGN_IN_SECRET_MIN || !account || !id || Math.floor(expires) !== expires ||
    expires < now || expires > now + SIGN_IN_TTL_SEC + 30 ||
    !same(String(vars['proof'] || ''), hex(nk.hmacSha256Hash(signInMessage(id, expires), secret)))) {
    refuse('Sign in with your email again.');
  }
  // A new account (create is on unless the request says otherwise) picks its own name.
  if (data.create !== false && !/^[a-z0-9_]{3,16}$/.test(data.username || '')) refuse('Use 3-16 letters, numbers or underscores.');
  // Guest names mark test-money-only accounts, so an email account may not take one.
  if (isGuestName(data.username)) refuse('Usernames starting with guest_ are for guest players.');
  // The ticket has done its job; it does not belong in the session token.
  account.vars = {};
  return data;
}

/** Every other way of signing in: closed once accounts need an email. */
export function beforeOtherSignIn(ctx: nkruntime.Context, _logger: nkruntime.Logger, _nk: nkruntime.Nakama, data: any) {
  if (emailSignInRequired(ctx)) refuse('Sign in with your email to play.');
  return data;
}

/**
 * Device sign-in is how this browser's guest account comes back. Once accounts need an email it is closed,
 * except in judge mode, and then only for an account named like a guest (a new one must be created with such a name).
 */
export function beforeAuthenticateDevice(ctx: nkruntime.Context, _logger: nkruntime.Logger, _nk: nkruntime.Nakama, data: nkruntime.AuthenticateDeviceRequest) {
  if (!emailSignInRequired(ctx)) return data;
  if (!judgeGuestsOn(ctx)) refuse('Sign in with your email to play.');
  if (!GUEST_NAME.test(data.username || '')) refuse('Guest play needs a guest name.');
  return data;
}

/**
 * The services tell a guest by its name alone, so a guest may not change it, and nobody else may take such a name.
 */
export function beforeUpdateAccount(ctx: nkruntime.Context, _logger: nkruntime.Logger, _nk: nkruntime.Nakama, data: nkruntime.UserUpdateAccount) {
  const wanted = data.username;
  if (!emailSignInRequired(ctx) || !wanted || wanted === ctx.username) return data;
  if (isGuestName(ctx.username)) refuse('Guest accounts keep their guest name.');
  if (isGuestName(wanted)) refuse('Usernames starting with guest_ are for guest players.');
  return data;
}

/** Attaching or removing an email identity from a signed-in account would let someone take another player's. */
export function denyEmailIdentityChange(): never {
  refuse('The email on an account cannot be changed here.');
}
