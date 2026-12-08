/** Email sign-in: what the trading service signs once Privy has vouched for a player, and the game server checks. */
export const SIGN_IN_TTL_SEC = 120;
/** A shared secret shorter than this is too weak to sign with. */
export const SIGN_IN_SECRET_MIN = 32;
export const signInMessage = (id: string, expires: number) => `afterlife-sign-in|1|${id}|${expires}`;

/**
 * Judge mode: on a server that needs email, a "try it as a guest" account plays with devnet test money only.
 * Guest usernames are exactly `guest_` and six letters or digits, and email accounts may not take that prefix,
 * so every service can tell a guest by name alone and keep it away from real money.
 */
export const GUEST_PREFIX = 'guest_';
export const GUEST_NAME = /^guest_[a-z0-9]{6}$/;
export const isGuestName = (name: string | undefined | null) => typeof name === 'string' && name.startsWith(GUEST_PREFIX);
