import { useEffect, useRef, useState } from 'react';
import type { Session } from '@heroiclabs/nakama-js';
import { enterWithUsername, errorText, signInLegacy, importSignInBackup } from '../net/nakama';
import { claimGoogleReturn, enterAsGuest, enterWithEmail, fetchSignInOffer, loadSignIn } from '../net/signIn';
import { privyGoogle, privyLogin, privyLogout, privySendCode } from '../net/trading';

type SignedIn = (s: Session) => void;

export function AuthScreen({ onSession, onReturned, touch }: {
  onSession: SignedIn;
  /** Signed in without a click here (back from Google): the front door still asks the player to enter, which lets sound play. */
  onReturned: SignedIn;
  touch: boolean;
}) {
  const [way, setWay] = useState<{ appId: string | null; signedIn: boolean; guests?: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    void loadSignIn().then((w) => active && setWay(w));
    return () => { active = false; };
  }, []);

  return (
    <div className={touch ? 'auth touch-auth' : 'auth'}>
      <div className="auth-shade" />
      <div className="auth-layout">
        <div className="brand">
          <div className="wordmark">BET BEACH</div>
          <p className="tagline">Prediction markets, perps and pools you play with friends, in a 3D resort on Solana.</p>
        </div>
        {!way ? <div className="panel auth-card"><p className="muted" role="status">Opening sign-in…</p></div>
          : way.appId ? <EmailSignIn appId={way.appId} signedIn={way.signedIn} guests={!!way.guests} onSession={onSession} onReturned={onReturned} />
            : <GuestSignIn onSession={onSession} onEmailNeeded={(appId) => setWay({ appId, signedIn: false })} />}
      </div>
    </div>
  );
}

function useAttempt() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempt = async (f: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await f();
    } catch (err) {
      setError(await errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, attempt };
}

const Problem = ({ text }: { text: string }) => (text ? <div className="form-error" role="alert">{text}</div> : null);

/** Every account here belongs to an email, shown by a code Privy sends or by Google. The wallet comes with the account. */
function EmailSignIn({ appId, signedIn, guests, onSession, onReturned }: { appId: string; signedIn: boolean; guests: boolean; onSession: SignedIn; onReturned: SignedIn }) {
  const [step, setStep] = useState<'email' | 'code' | 'resume' | 'username'>(signedIn ? 'resume' : 'email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [username, setUsername] = useState('');
  const { busy, error, setError, attempt } = useAttempt();

  const enter = async (name?: string) => {
    const session = await enterWithEmail(appId, name);
    if (session) onSession(session);
    else setStep('username');
  };
  const claimed = useRef(false);
  useEffect(() => {
    if (claimed.current) return;
    claimed.current = true;
    const back = claimGoogleReturn();
    if (back?.error) setError(back.error);
    else if (back) void attempt(async () => {
      const session = await enterWithEmail(appId);
      if (session) onReturned(session);
      else setStep('username');
    });
  }, []);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void attempt(async () => {
      if (step === 'email') {
        await privySendCode(appId, email.trim());
        setCode('');
        setStep('code');
      } else if (step === 'code') {
        await privyLogin(appId, email.trim(), code.trim());
        // The code is used up now: if the game cannot be reached, the next try starts from here.
        setStep('resume');
        await enter();
      } else await enter(step === 'username' ? username : undefined);
    });
  };
  const startOver = () => void attempt(async () => {
    await privyLogout(appId);
    setError('');
    setStep('email');
  });

  return (
    <form className="panel auth-card" onSubmit={submit}>
      {step === 'email' && (
        <>
          <button type="button" className="btn wide" disabled={busy} onClick={() => void attempt(() => privyGoogle(appId))}>Continue with Google</button>
          <p className="muted small fineprint">or use your email</p>
        </>
      )}
      {step === 'email' && (
        <label>Email<input type="email" name="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></label>
      )}
      {step === 'code' && (
        <>
          <p className="muted small">We sent a code to {email.trim()}.</p>
          <label>Code from the email<input name="code" inputMode="numeric" autoComplete="one-time-code" required autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></label>
        </>
      )}
      {step === 'resume' && <p className="muted">Your sign-in is confirmed on this browser.</p>}
      {step === 'username' && (
        <label>Choose a username
          <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus maxLength={16}
            value={username} onChange={(e) => setUsername(e.target.value)} placeholder="3–16 letters, numbers or underscores" />
        </label>
      )}
      <Problem text={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'One moment…' : step === 'email' ? 'Email me a code' : step === 'username' ? 'Create my account' : 'Enter Bet Beach'}
      </button>
      {step !== 'email' && <button type="button" className="link" disabled={busy} onClick={startOver}>Sign in again</button>}
      {guests && step === 'email' && (
        <div className="guest-try">
          <p className="muted small fineprint">Just looking, or judging? No email needed:</p>
          <button type="button" className="btn wide" disabled={busy} onClick={() => void attempt(async () => onSession(await enterAsGuest()))}>
            Try it as a guest · test money only
          </button>
        </div>
      )}
      <p className="muted small fineprint">Your account opens on any device: sign in the same way each time. A Solana wallet is created with it. Privy holds the wallet keys; this game never sees them.</p>
    </form>
  );
}

/** A server that does not ask for email: a username, remembered by this browser. */
function GuestSignIn({ onSession, onEmailNeeded }: { onSession: SignedIn; onEmailNeeded: (appId: string) => void }) {
  const [legacy, setLegacy] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const username = useRef('');
  const backupInput = useRef<HTMLInputElement>(null);
  const { busy, error, setError, attempt } = useAttempt();

  const enter = (f: () => Promise<Session>) => attempt(async () => {
    try {
      onSession(await f());
    } catch (err) {
      // The game server may ask for email while the sign-in service was not answering yet.
      const offer = await fetchSignInOffer();
      if (offer.privyAppId) onEmailNeeded(offer.privyAppId);
      throw err;
    }
  });
  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get('username');
    void enter(() => (legacy ? signInLegacy(email, password) : enterWithUsername(String(name ?? ''))));
  };

  return (
    <form className="panel auth-card" onSubmit={submit}>
      {legacy ? (
        <>
          <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Password<input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        </>
      ) : (
        <label>
          Username
          <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={16}
            defaultValue={username.current} onChange={(event) => { username.current = event.currentTarget.value; }}
            placeholder="3–16 letters, numbers or underscores" />
        </label>
      )}
      <Problem text={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'Entering…' : 'Enter Bet Beach'}
      </button>
      {!legacy && <p className="muted small fineprint">This browser remembers your account at this address. Keep a sign-in backup before changing devices or game links.</p>}
      <input ref={backupInput} type="file" accept="application/json,.json" aria-label="Sign-in backup file" hidden onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!file) return;
        void enter(async () => {
          if (file.size > 2048) throw Error('Choose a Bet Beach sign-in backup file.');
          return importSignInBackup(await file.text());
        });
      }} />
      <button type="button" className="link" disabled={busy} onClick={() => backupInput.current?.click()}>Import sign-in backup</button>
      <button type="button" className="link" disabled={busy} onClick={() => { setLegacy(!legacy); setError(''); }}>
        {legacy ? 'Use username only' : 'Sign in to an older email account'}
      </button>
    </form>
  );
}
