import { create } from 'zustand';
import { isGuestName } from '@afterlife/shared';
import { useUI } from '../game/store';

/** Which money this browser trades with. Null until the player has picked once. */
export type AccountMode = 'demo' | 'real';

const KEY = 'afterlife.account.mode';
/** Guests play with test money only; the server refuses them anything else. */
export const isGuest = () => isGuestName(useUI.getState().session?.username);
const allowed = (mode: AccountMode | null) => (mode === 'real' && isGuest() ? 'demo' : mode);
function saved(): AccountMode | null {
  try {
    const v = localStorage.getItem(KEY);
    return allowed(v === 'demo' || v === 'real' ? v : null);
  } catch { return null; }
}

export const useAccountMode = create<{ mode: AccountMode | null; signInFirst: boolean; choose: (mode: AccountMode) => void }>((set) => ({
  mode: saved(),
  /** A guest has asked for real money, which needs an email account. */
  signInFirst: false,
  choose: (mode) => {
    if (mode === 'real' && isGuest()) return set({ signInFirst: true });
    try { localStorage.setItem(KEY, mode); } catch { /* the choice lasts until the page reloads */ }
    set({ mode, signInFirst: false });
  },
}));

// A browser that last used real money can come back as a guest: that guest plays with demo money, and the saved choice stays.
useUI.subscribe((now, before) => {
  if (now.session !== before.session) useAccountMode.setState({ mode: allowed(useAccountMode.getState().mode), signInFirst: false });
});

/** Real money only when the player has explicitly picked it; everything else is demo. */
export const isReal = () => useAccountMode.getState().mode === 'real';
