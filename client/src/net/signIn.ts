import type { Session } from '@heroiclabs/nakama-js';
import { useUI } from '../game/store';
import { enterWithUsername, signInWithTicket } from './nakama';
import { readProviderReturn } from './providerReturn';
import { privyAccessToken, privyFinishGoogle, privyLogout, takeReturningApp, tradingApi } from './trading';

/** Whether accounts on this server need an email. Without the trading service saying so, guests may play. */
export interface SignInOffer { privyAppId: string | null; guests?: boolean }

export async function fetchSignInOffer(): Promise<SignInOffer> {
  try {
    const res = await fetch('/trading/sign-in', { signal: AbortSignal.timeout(8000) });
    if (res.ok && String(res.headers.get('content-type') ?? '').includes('application/json')) {
      const body = await res.json();
      if (body?.required === true && typeof body.privyAppId === 'string') return { privyAppId: body.privyAppId, guests: body.guests === true };
    }
  } catch {
    /* no trading service here */
  }
  return { privyAppId: null };
}

const within = <T>(ms: number, work: Promise<T>) => Promise.race([
  work,
  new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Privy did not answer.')), ms)),
]);

/** The Privy login this browser already holds, if it still works. Never waits long for Privy. */
const heldLogin = (appId: string) => within(10_000, privyAccessToken(appId)).catch(() => null);

// Read as the page loads, so the one-time codes leave the address bar at once.
const returned = typeof window === 'undefined' ? null : readProviderReturn(window.location.href);
if (returned) window.history.replaceState(window.history.state, '', returned.cleanPath);

let finishing: Promise<void> | null = null;
let outcome: { error: string } | null = null;

/** Completes a Google sign-in the player has just come back from. Safe to call more than once. */
export function finishGoogleReturn(): Promise<void> {
  return (finishing ??= (async () => {
    if (!returned) return;
    try {
      const appId = takeReturningApp() ?? (await fetchSignInOffer()).privyAppId;
      if (!appId || !returned.code || !returned.state) throw new Error('Nothing to finish.');
      await within(20_000, privyFinishGoogle(appId, returned.code, returned.state));
      outcome = { error: '' };
    } catch {
      outcome = { error: 'Google sign-in did not finish. Try again.' };
    }
  })());
}

/** How the return from Google went, told once. Null if the player has not just come back. */
export function claimGoogleReturn() {
  const now = outcome;
  outcome = null;
  return now;
}

let leaving: Promise<void> = Promise.resolve();

/** Signing out of the game also ends the email login, so the next person here cannot walk back in. */
export function signOutEmail(): Promise<void> {
  leaving = fetchSignInOffer().then((o) => (o.privyAppId ? privyLogout(o.privyAppId) : undefined));
  return leaving;
}

/** What the sign-in screen should show first. */
export async function loadSignIn() {
  await leaving;
  const offer = await fetchSignInOffer();
  return { appId: offer.privyAppId, guests: !!offer.guests, signedIn: !!offer.privyAppId && !!(await heldLogin(offer.privyAppId)) };
}

const GUEST_KEY = 'afterlife.judgeGuest';
const guestName = () => 'guest_' + Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

/**
 * Judge mode: a guest account with devnet test money only, no email. This browser keeps the same guest,
 * so coming back opens the same character and wallet.
 */
export async function enterAsGuest(): Promise<Session> {
  for (let tries = 0; tries < 3; tries++) {
    const saved = localStorage.getItem(GUEST_KEY);
    const name = saved && /^guest_[a-z0-9]{6}$/.test(saved) ? saved : guestName();
    localStorage.setItem(GUEST_KEY, name);
    try {
      return await enterWithUsername(name);
    } catch (error) {
      // Another browser has this name (very unlikely): pick a new one, unless this browser made it.
      if (saved || !/already exists/.test((error as Error).message ?? '')) throw error;
      localStorage.removeItem(GUEST_KEY);
    }
  }
  throw Error('Could not make a guest account. Try again.');
}

export function tellOnceInGame(text: string) {
  const arrived = (s: ReturnType<typeof useUI.getState>) => s.status === 'online' && s.sceneReady && (s.avatarReady || s.showCreator);
  const stop = useUI.subscribe((s) => {
    if (!arrived(s)) return;
    stop();
    s.toast(text, 'warn');
  });
}

/**
 * Enters the game with the login Privy holds (email code or Google), and makes sure the account has its wallet.
 * Returns null for a new player who still has to pick a username.
 */
export async function enterWithEmail(appId: string, username?: string): Promise<Session | null> {
  const name = username?.trim().toLowerCase();
  if (name !== undefined && !/^[a-z0-9_]{3,16}$/.test(name)) throw Error('Use 3–16 letters, numbers or underscores.');
  const privyToken = await heldLogin(appId);
  if (!privyToken) throw Error('Your sign-in has expired. Please sign in again.');
  const ticket = await tradingApi<{ id: string; exp: string; proof: string }>('POST', 'sign-in', { privyToken });
  let session: Session;
  try {
    session = await signInWithTicket(ticket, name);
  } catch (error) {
    if (error instanceof Response && error.status === 404 && !name) return null;
    if (error instanceof Response && error.status === 409) throw Error('That username is taken.');
    throw error;
  }
  try {
    // Creates the wallet the first time, and does nothing after that.
    await tradingApi('POST', 'link', { privyToken }, session.token);
  } catch (error) {
    tellOnceInGame(`Your wallet is not ready yet: ${(error as Error).message}`);
  }
  return session;
}
