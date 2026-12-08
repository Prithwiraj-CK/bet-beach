import type { ReportReason } from '@afterlife/shared';
import { game } from './game';
import { nakama } from './nakama';

function session() {
  if (!game.currentSession) throw Error('Sign in first.');
  return game.currentSession;
}

export async function setBlocked(userId: string, blocked: boolean): Promise<void> {
  if (blocked) await nakama.blockFriends(session(), [userId]);
  else await nakama.deleteFriends(session(), [userId]);
}

export async function listBlocked(): Promise<{ id: string; name: string }[]> {
  const current = session();
  const users: { id: string; name: string }[] = [];
  let cursor: string | undefined;
  do {
    const page = await nakama.listFriends(current, 3, 100, cursor);
    for (const friend of page.friends || []) {
      const user = friend.user;
      if (user?.id) users.push({ id: user.id, name: user.display_name || user.username || 'Player' });
    }
    cursor = page.cursor || undefined;
  } while (cursor);
  return users.sort((a, b) => a.name.localeCompare(b.name));
}

export async function sendReport(targetId: string, reason: ReportReason, note: string): Promise<{ ok: boolean; error?: string }> {
  const { payload } = await nakama.rpc(session(), 'report_player', { matchId: game.matchId, targetId, reason, note });
  return payload as { ok: boolean; error?: string };
}
