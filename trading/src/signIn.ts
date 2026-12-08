import { createHmac } from 'node:crypto';
import { SIGN_IN_SECRET_MIN, SIGN_IN_TTL_SEC, signInMessage } from '../../shared/src/signIn.js';
import type { TradingConfig } from './config.js';

/** Whether accounts here need an email, and the public Privy app ID the sign-in screen uses. */
export function signInOffer(c: TradingConfig) {
  const on = c.signInSecret.length >= SIGN_IN_SECRET_MIN && !!c.privyAppId && !!c.privyAppSecret;
  return { required: on, privyAppId: on ? c.privyAppId : null, guests: on && c.judgeGuests === true };
}

/** The ticket the game server accepts as proof that this player signed in with their email. */
export function signInTicket(secret: string, privyUserId: string, now: number) {
  const exp = Math.floor(now / 1000) + SIGN_IN_TTL_SEC;
  return { id: privyUserId, exp: String(exp), proof: createHmac('sha256', secret).update(signInMessage(privyUserId, exp)).digest('hex') };
}
