import { isGuest, useAccountMode, type AccountMode } from '../net/accountMode';
import { useUI } from '../game/store';
import './account.css';

/** What a guest sees in place of real money. This browser keeps the guest, so signing out of it loses nothing. */
export function SignInFirst() {
  const asked = useAccountMode((s) => s.signInFirst);
  const signIn = () => {
    const ui = useUI.getState();
    ui.set({ showMarkets: false, marketFocus: null, showTrading: false });
    ui.leave?.();
  };
  return (
    <div className="account-cards">
      <section className="account-card" aria-labelledby="sign-in-first">
        <h4 id="sign-in-first">Real money needs an email account</h4>
        <p className="small">You are playing as a guest, with test money. Sign in with your email or Google to get your own wallet, held by Privy. Your guest stays saved on this browser.</p>
        <div className="row">
          <button type="button" className="btn primary" onClick={signIn}>Sign in</button>
          {asked && <button type="button" className="btn" onClick={() => useAccountMode.getState().choose('demo')}>Keep playing with test money</button>}
        </div>
      </section>
    </div>
  );
}

/** The first visit to a desk: play money, or a Privy account for real money. */
export function AccountChooser({ demo, onPick }: { demo: string; onPick: (mode: AccountMode) => void }) {
  const signInFirst = useAccountMode((s) => s.signInFirst);
  return (
    <section className="account-chooser" aria-labelledby="account-title">
      <h3 id="account-title">How do you want to trade?</h3>
      {signInFirst && <SignInFirst />}
      <div className="account-cards">
        <div className="account-card">
          <h4>Demo account · $1,000</h4>
          <p className="small">{demo}</p>
          <button type="button" className="btn primary" onClick={() => onPick('demo')}>Start with $1,000 demo</button>
        </div>
        <div className="account-card">
          <h4>Real money · Privy</h4>
          <p className="small">{isGuest() ? 'Sign in with your email or Google to get' : 'You are already signed in. Set up'} your own wallet, held by Privy, then deposit your own SOL or USDC. You can lose it.</p>
          <button type="button" className="btn" onClick={() => onPick('real')}>Set up my wallet</button>
        </div>
      </div>
      <p className="small muted">You can switch between them at any time.</p>
    </section>
  );
}

/** Always visible on a desk, so it is clear which money is in play. */
export function AccountSwitch({ linked, balance, onPick }: { linked: boolean; balance: number | null; onPick: (mode: AccountMode) => void }) {
  const mode = useAccountMode((s) => s.mode), signInFirst = useAccountMode((s) => s.signInFirst);
  return (<>
    <div className="account-switch" role="group" aria-label="Account">
      <button type="button" className="btn" aria-pressed={mode === 'demo'} onClick={() => mode !== 'demo' && onPick('demo')}>
        {balance === null ? 'Demo account' : `Demo · $${balance.toLocaleString('en-US', { maximumFractionDigits: 2 })}`}
      </button>
      <button type="button" className="btn account-privy" aria-pressed={mode === 'real'} onClick={() => mode !== 'real' && onPick('real')}>
        {linked ? 'Real money · Privy' : mode === 'real' ? 'Real money' : 'Real money wallet'}
      </button>
    </div>
    {signInFirst && <SignInFirst />}
  </>);
}
