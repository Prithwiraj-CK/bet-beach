import { useEffect, useState } from 'react';
import { PrivyProvider, useLogin, usePrivy } from '@privy-io/react-auth';
import { useExportWallet } from '@privy-io/react-auth/solana';
import { expectProviderReturn } from '../net/trading';
import { ownsExportWallet } from './walletExportAccount';

/** The provider renders its own export dialog. The game only passes the public address. */
export default function WalletExport({ appId, address, onClose }: {
  appId: string;
  address: string;
  onClose: () => void;
}) {
  // Signing in with Google from here reloads the game, which finishes the sign-in.
  useEffect(() => expectProviderReturn(appId), [appId]);
  return <PrivyProvider appId={appId} config={{
    loginMethods: ['email', 'google'],
    appearance: { theme: 'dark', walletChainType: 'solana-only' },
    embeddedWallets: { solana: { createOnLogin: 'off' }, ethereum: { createOnLogin: 'off' } },
  }}>
    <ExportActions address={address} onClose={onClose} />
  </PrivyProvider>;
}

function ExportActions({ address, onClose }: { address: string; onClose: () => void }) {
  const { authenticated, ready, user, logout } = usePrivy();
  const { login } = useLogin();
  const { exportWallet } = useExportWallet();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ownsWallet = ownsExportWallet(user?.linkedAccounts, address);
  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    try { await action(); }
    catch { setError(message); }
    finally { setBusy(false); }
  };
  return <section className="trading-withdraw" aria-label="Export Solana wallet">
    <h3>Export Solana wallet</h3>
    <p className="small muted">Use the Privy account linked to this address. Anyone with the exported key can control the wallet.</p>
    <code className="trading-address">{address}</code>
    {!ready ? <p role="status">Connecting to Privy…</p> : !authenticated
      ? <button type="button" className="btn" onClick={() => login()}>Sign in with Privy</button>
      : ownsWallet
        ? <button type="button" className="btn primary" disabled={busy}
          onClick={() => void run(() => exportWallet({ address }), 'Privy did not complete the export. Reopen the export dialog to try again.')}>Open Privy export</button>
        : <><p role="status">This Privy account does not own the game wallet shown above.</p>
          <button type="button" className="btn" disabled={busy}
            onClick={() => void run(logout, 'Privy sign-out did not complete. Try again.')}>Switch Privy account</button></>}
    {error && <p className="notice warn" role="alert">{error}</p>}
    <button type="button" className="btn" onClick={onClose}>Close export</button>
  </section>;
}
