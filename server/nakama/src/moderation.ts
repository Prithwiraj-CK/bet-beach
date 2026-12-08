import { REPORT_REASONS } from '@afterlife/shared';
import type { ReportReason } from '@afterlife/shared';

export function loadBlockIds(nk: nkruntime.Nakama, userId: string): string[] {
  const ids: string[] = [];
  let cursor = '';
  do {
    const page = nk.friendsList(userId, 100, 3, cursor);
    for (const friend of page.friends || []) {
      if (friend.user?.userId) ids.push(friend.user.userId);
    }
    cursor = page.cursor || '';
  } while (cursor);
  return ids;
}

/**
 * Text from players, made safe to store and relay: control characters (a NUL makes the database refuse the whole
 * write, which broke reporting for everyone in the instance) and half-finished emoji pairs are dropped.
 */
export function cleanText(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if ((c < 32 && c !== 9 && c !== 10 && c !== 13) || (c >= 127 && c <= 159)) continue;
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) { out += input[i] + input[i + 1]; i++; }
      continue;
    }
    if (c >= 0xdc00 && c <= 0xdfff) continue;
    out += input[i];
  }
  return out;
}

export interface NearbyChatRecord {
  senderId: string;
  recipients: string[];
  text: string;
  timestamp: number;
}

export function saveReport(
  nk: nkruntime.Nakama,
  instanceId: string,
  reporterId: string,
  targetId: string,
  reason: ReportReason,
  note: string,
  history: NearbyChatRecord[],
): boolean {
  const timestamp = Date.now();
  const cooldown = { collection: 'moderation_private', key: 'report_cooldown', userId: reporterId };
  const previous = nk.storageRead([cooldown])[0];
  if (previous && timestamp - Number(previous.value.timestamp) < 30000) return false;
  const chat = history.filter((line) =>
    (line.senderId === targetId && line.recipients.indexOf(reporterId) !== -1) ||
    (line.senderId === reporterId && line.recipients.indexOf(targetId) !== -1),
  ).slice(-20).map(({ senderId, text, timestamp }) => ({ senderId, text: cleanText(text), timestamp }));
  nk.storageWrite([
    { ...cooldown, version: previous?.version || '*', value: { timestamp }, permissionRead: 0, permissionWrite: 0 },
    {
      collection: 'reports',
      key: nk.uuidv4(),
      userId: reporterId,
      version: '*',
      value: { reporterId, targetId, reason, note: cleanText(note), timestamp, instanceId, chat },
      permissionRead: 0,
      permissionWrite: 0,
    },
  ]);
  return true;
}

export function parseReport(input: any): { targetId: string; reason: ReportReason; note: string } | null {
  if (!input || typeof input.targetId !== 'string' || !input.targetId ||
    REPORT_REASONS.indexOf(input.reason) === -1) return null;
  if (input.note !== undefined && (typeof input.note !== 'string' || input.note.length > 500)) return null;
  return { targetId: input.targetId, reason: input.reason, note: (input.note || '').trim() };
}

/** Native API writes take effect in the authoritative game even when made outside its HUD. */
export function refreshResortBlocks(nk: nkruntime.Nakama, logger: nkruntime.Logger, userId: string): void {
  const matches = nk.matchList(100, true, null, 1, null, '+label.kind:resort');
  for (const match of matches) {
    try {
      nk.matchSignal(match.matchId, JSON.stringify({ type: 'refresh_blocks', userId }));
    } catch (_e) {
      logger.warn('Could not refresh blocks in resort %s.', match.matchId);
    }
  }
}
