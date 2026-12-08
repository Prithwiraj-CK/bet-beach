import { useEffect, useState } from 'react';
import { REPORT_REASONS } from '@afterlife/shared';
import type { ReportReason } from '@afterlife/shared';
import { useUI } from '../game/store';
import { listBlocked, sendReport, setBlocked } from '../net/moderation';
import { GameDialog } from './GameDialog';

const reasonLabel: Record<ReportReason, string> = {
  harassment: 'Harassment', spam: 'Spam', inappropriate_name: 'Inappropriate name', other: 'Other',
};

export function Moderation() {
  const modal = useUI((s) => s.moderation);
  const close = () => useUI.getState().set({ moderation: null });
  if (!modal) return null;
  return modal.kind === 'blocked' ? <BlockedList onClose={close} /> :
    <Report key={modal.userId} userId={modal.userId} name={modal.name} onClose={close} />;
}

function BlockedList({ onClose }: { onClose: () => void }) {
  const [users, setUsers] = useState<Awaited<ReturnType<typeof listBlocked>> | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const own = useUI((s) => s.blocks?.own);
  useEffect(() => {
    let ignore = false;
    void listBlocked().then((list) => { if (!ignore) setUsers(list); }).catch(() => {
      if (!ignore) setError('Could not load blocked players. Close the list and try again.');
    });
    return () => { ignore = true; };
  }, [own]);

  async function unblock(id: string) {
    setPending(id);
    setError('');
    try {
      await setBlocked(id, false);
      setUsers((current) => current?.filter((u) => u.id !== id) ?? null);
    } catch { setError('Could not unblock this player. Try again.'); }
    finally { setPending(null); }
  }

  return (
    <GameDialog title="Blocked players" onClose={onClose}>
      {error && <p role="alert" className="form-error">{error}</p>}
      {users === null && !error && <p className="muted">Loading…</p>}
      {users?.length === 0 && <p className="muted">You haven’t blocked anyone.</p>}
      <ul className="blocked-list">
        {users?.map((user) => <li key={user.id}>
          <span>{user.name}</span>
          <button type="button" className="btn" disabled={pending !== null} onClick={() => void unblock(user.id)}>Unblock</button>
        </li>)}
      </ul>
    </GameDialog>
  );
}

function Report({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const [reason, setReason] = useState<ReportReason>('harassment');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  return (
    <GameDialog title={'Report ' + name} onClose={onClose}>
      <form className="game-form" onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        setError('');
        try {
          const result = await sendReport(userId, reason, note);
          if (!result.ok) { setError(result.error || 'Could not send the report.'); return; }
          useUI.getState().toast('Report sent.');
          onClose();
        } catch { setError('Could not send the report. Try again.'); }
        finally { setPending(false); }
      }}>
        <label>Reason
          <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
            {REPORT_REASONS.map((key) => <option key={key} value={key}>{reasonLabel[key]}</option>)}
          </select>
        </label>
        <label>Note (optional)<textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <p className="muted small">The report includes recent nearby chat between you and this player.</p>
        {error && <p role="alert" className="form-error">{error}</p>}
        <button className="btn primary" type="submit" disabled={pending}>{pending ? 'Sending…' : 'Send report'}</button>
      </form>
    </GameDialog>
  );
}
