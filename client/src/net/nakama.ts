import { restoreBrowserAccount, type BrowserAccountBackup } from './browserAccount';
import { Client, Session } from '@heroiclabs/nakama-js';

// By default the client talks to Nakama through the page's own origin: the Vite dev server and
// `vite preview` proxy /v2 (REST) and /ws (socket) to Nakama. That way one public HTTPS address
// (for example a Cloudflare tunnel) serves both the game and its API. Set VITE_NAKAMA_HOST to
// connect to a separate Nakama address instead.
const env = import.meta.env;
const sameOrigin = !env.VITE_NAKAMA_HOST;
const pageSSL = window.location.protocol === 'https:';
const host = sameOrigin ? window.location.hostname : (env.VITE_NAKAMA_HOST as string);
const port = sameOrigin
  ? window.location.port || (pageSSL ? '443' : '80')
  : (env.VITE_NAKAMA_PORT as string | undefined) || '7350';
const ssl = sameOrigin ? pageSSL : env.VITE_NAKAMA_SSL === 'true';
const serverKey = (env.VITE_NAKAMA_SERVER_KEY as string | undefined) || 'defaultkey';

export const nakama = new Client(serverKey, host, port, ssl);
// A cold public connection can exceed the SDK's 7-second HTTP deadline.
// Scope the longer deadline to startup discovery; realtime and voice stay unchanged.
export const entryNakama = new Client(serverKey, host, port, ssl, 20_000);
// Route planning can be slower on a cold VM; keep realtime/voice timeouts unchanged.
export const fareNakama = new Client(serverKey, host, port, ssl, 20_000);
export const useSSL = ssl;

/**
 * `?profile=name` keeps a separate saved session per profile, so two accounts can be signed in
 * from two tabs of the same browser while testing multiplayer.
 */
const profile = new URLSearchParams(window.location.search).get('profile');
const STORAGE_KEY = `afterlife.session${profile ? '.' + profile : ''}`;

function save(session: Session): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: session.token, refresh: session.refresh_token }));
  } catch {
    /* storage unavailable: session lasts for this page only */
  }
}

export function forgetSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Restores the saved session, refreshing it if needed. Returns null if there is none. */
export async function restoreSession(): Promise<Session | null> {
  let saved: { token: string; refresh: string } | null = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    saved = null;
  }
  if (!saved?.token) return null;
  let session = Session.restore(saved.token, saved.refresh);
  const now = Date.now() / 1000;
  if (session.isexpired(now + 60)) {
    if (session.isrefreshexpired(now)) {
      forgetSession();
      return null;
    }
    try {
      session = await nakama.sessionRefresh(session);
      save(session);
    } catch {
      forgetSession();
      return null;
    }
  }
  return session;
}

function isTemporaryConnectionError(error: unknown): boolean {
  if (error instanceof Response) {
    return [502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527, 530].includes(error.status);
  }
  return error === 'Request timed out.' ||
    (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError' || error instanceof TypeError));
}

async function authenticateWithRetry(authenticate: () => Promise<Session>): Promise<Session> {
  const delays = [750, 2_000];
  for (const delay of delays) {
    try {
      return await authenticate();
    } catch (error) {
      if (!isTemporaryConnectionError(error)) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
  return authenticate();
}

export async function enterWithUsername(value: string): Promise<Session> {
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9_]{3,16}$/.test(username)) {
    throw Error('Use 3–16 letters, numbers or underscores.');
  }

  const key = `${STORAGE_KEY}.device.${username}`;
  const saved = localStorage.getItem(key);
  const device = saved ?? crypto.randomUUID();
  // Persist before signup so a lost response can be retried with the same credential.
  if (!saved) localStorage.setItem(key, device);
  let session: Session;
  try {
    session = await authenticateWithRetry(() => nakama.authenticateDevice(device, true, username));
  } catch (error) {
    if (error instanceof Response && (error.status === 400 || error.status === 409)) {
      throw Error('That username already exists. If the game address changed, import your sign-in backup below. Your account has not been deleted.');
    }
    throw error;
  }
  save(session);
  return session;
}

/** Email accounts: the ticket comes from the trading service. A username is given only to create the account. */
export async function signInWithTicket(ticket: { id: string; exp: string; proof: string }, username?: string): Promise<Session> {
  const session = await authenticateWithRetry(() => nakama.authenticateCustom(ticket.id, !!username, username, { exp: ticket.exp, proof: ticket.proof }));
  save(session);
  return session;
}

export async function signInLegacy(login: string, password: string): Promise<Session> {
  const session = await authenticateWithRetry(() => nakama.authenticateEmail(login.trim(), password, false));
  save(session);
  return session;
}

export async function signOut(session: Session): Promise<void> {
  // Clear only the session being left, before the network wait. A new login can
  // finish while this request is pending and must keep its own saved tokens.
  forgetSession();
  try {
    await nakama.sessionLogout(session, session.token, session.refresh_token);
  } catch {
    /* already invalid */
  }
}

/** Turns Nakama's error responses into one readable line. */
export async function errorText(e: unknown): Promise<string> {
  if (isTemporaryConnectionError(e)) return 'The game server is temporarily unreachable. Try again in a moment.';
  if (e instanceof Response) {
    try {
      const body = await e.json();
      if (body?.message) return humanize(body.message);
    } catch {
      /* fall through */
    }
    if (e.status === 401) return 'Wrong email or password.';
    if (e.status === 409) return 'That username or email is already taken.';
    return `Server error (${e.status}).`;
  }
  if (e instanceof Error) return e.message;
  return 'Could not reach the server. Is the backend running?';
}

function humanize(message: string): string {
  if (/Invalid credentials/i.test(message)) return 'Wrong email or password.';
  if (/User account not found/i.test(message)) return 'No account with that email. Create one instead.';
  if (/Username is already in use/i.test(message)) return 'That username is taken.';
  if (/Password must be at least/i.test(message)) return 'Password must be at least 8 characters.';
  if (/Invalid email/i.test(message)) return 'Enter a valid email address.';
  return message;
}

export async function importSignInBackup(text:string):Promise<Session>{
  return restoreBrowserAccount(text,(device,create)=>authenticateWithRetry(()=>nakama.authenticateDevice(device,create)),localStorage,STORAGE_KEY);
}
function currentDeviceBackup():BrowserAccountBackup|null{
  try{const saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null');if(!saved?.token)return null;const username=Session.restore(saved.token,saved.refresh).username?.toLowerCase();if(!username)return null;const device=localStorage.getItem(`${STORAGE_KEY}.device.${username}`);return device?{format:'afterlife-account-v1',username,device}:null;}catch{return null;}
}
export function hasSignInBackup(){return currentDeviceBackup()!==null;}
export function downloadSignInBackup(){
  const backup=currentDeviceBackup();if(!backup)throw Error('This sign-in does not have a browser account backup.');
  const url=URL.createObjectURL(new Blob([JSON.stringify(backup)],{type:'application/json'})),link=document.createElement('a');
  link.href=url;link.download=`afterlife-${backup.username}-sign-in.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
