import { useCallback, useEffect, useState } from 'react';
import { useUI } from '../game/store';
import { useAccountMode } from '../net/accountMode';
import { privyAccessToken, tradingApi, type TradingStatus } from '../net/trading';
import { GameDialog } from './GameDialog';
import { PrivyLink } from './TradingDesk';
import './trading.css';
import './account.css';

/** Setting up a real-money wallet away from a trading screen, for example from the pool. */
export default function PrivyAccountDialog({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<TradingStatus | null>(null), [error, setError] = useState(''), [privyReady, setPrivyReady] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const s = await tradingApi<TradingStatus>('GET', 'status');
      setStatus(s);
      setError('');
      if (s.privyAppId) setPrivyReady(!!(await privyAccessToken(s.privyAppId)));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => void refresh(), [refresh]);
  const ready = !!status?.account && privyReady;
  return (
    <GameDialog title="Real-money wallet" onClose={onClose} className="trading-desk account-dialog">
      {error && <p className="notice warn" role="alert">Real-money accounts are not available on this server right now. {error}</p>}
      {!status && !error && <p role="status">Loading…</p>}
      {status?.account && !privyReady && <p>You already have a wallet here: <code>{status.account.address}</code>. Sign in with the same Google or email you used before to use it. No new account is made.</p>}
      {status && !ready && <PrivyLink status={status} privyReady={privyReady} onChange={() => void refresh()} onPrivy={setPrivyReady} />}
      {ready && (
        <>
          <p>Your wallet is ready. Wallet: <code>{status!.account!.address}</code></p>
          <button type="button" className="btn primary" onClick={() => { useAccountMode.getState().choose('real'); useUI.getState().toast('Trading desks now use your wallet.'); onClose(); }}>Use real money on the trading screens</button>
        </>
      )}
      <p className="small muted">A wallet is for the Prediction Hall, the Perps Arena and the pm-AMM Hall. Swimming bets always use demo money.</p>
    </GameDialog>
  );
}
