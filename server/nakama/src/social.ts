import { DEFAULT_SOCIAL_PREFERENCES, MAX_PLAYERS_PER_INSTANCE, SOCIAL_GROUP_LIMIT, SOCIAL_MESSAGE_LIMIT } from '@afterlife/shared';
import { cleanText } from './moderation';
import type { SocialConversation, SocialLocation, SocialMessage, SocialPerson, SocialPreferences } from '@afterlife/shared';

const SYSTEM = '00000000-0000-0000-0000-000000000000';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
interface ChannelRecord { type: 2 | 3; target: string; users: string[]; title: string }
const key = (collection: string, name: string, userId: string) => ({ collection, key: name, userId });
const read = (nk: nkruntime.Nakama, collection: string, name: string, userId: string) => nk.storageRead([key(collection, name, userId)])[0];
function privateWrite(nk: nkruntime.Nakama, collection: string, name: string, userId: string, value: any) {
  nk.storageWrite([{ ...key(collection, name, userId), value, permissionRead: 0, permissionWrite: 0 }]);
}
function actor(ctx: nkruntime.Context): string { if (!ctx.userId) throw Error('Sign in first.'); return ctx.userId; }
function id(value: any): string { if (typeof value !== 'string' || !UUID.test(value)) throw Error('Invalid player or chat.'); return value; }
function body(payload: string): any { if (payload.length > 4096) throw Error('Request too large.'); return JSON.parse(payload || '{}'); }
export function socialPreferences(nk: nkruntime.Nakama, userId: string): SocialPreferences {
  const value = read(nk, 'social_private', 'preferences', userId)?.value;
  return { messages: value?.messages === 'everyone' ? 'everyone' : DEFAULT_SOCIAL_PREFERENCES.messages,
    friendRequests: value?.friendRequests === 'nobody' ? 'nobody' : 'everyone' };
}
function friends(nk: nkruntime.Nakama, userId: string): nkruntime.Friend[] {
  const all: nkruntime.Friend[] = []; let cursor = '';
  do { const page = nk.friendsList(userId, 100, undefined, cursor); all.push(...(page.friends || [])); cursor = page.cursor || ''; } while (cursor);
  return all;
}
type RelationshipGraph = Record<string,nkruntime.Friend[]>;
function relation(nk: nkruntime.Nakama, a: string, b: string, graph?:RelationshipGraph) {
  const list = graph ? graph[a] || (graph[a] = friends(nk,a)) : friends(nk,a);
  return list.find(f=>f.user?.userId===b)?.state;
}
export function socialAllowed(nk: nkruntime.Nakama, a: string, b: string, graph:RelationshipGraph={}): void {
  if (a === b || relation(nk, a, b, graph) === 3 || relation(nk, b, a, graph) === 3) throw Error('This player is unavailable.');
}
function accepted(nk: nkruntime.Nakama, a: string, b: string, graph:RelationshipGraph={}) { return relation(nk, a, b, graph) === 0 && relation(nk, b, a, graph) === 0; }
export function areSocialFriends(nk:nkruntime.Nakama,a:string,b:string,graph:RelationshipGraph={}) { return accepted(nk,a,b,graph); }
function canMessage(nk: nkruntime.Nakama, a: string, b: string, graph:RelationshipGraph={}) {
  socialAllowed(nk, a, b, graph);
  if (socialPreferences(nk, b).messages === 'friends' && !accepted(nk, a, b, graph)) throw Error('This player accepts messages from friends only.');
}
/** CAS-backed counters are shared by HTTP, socket and concurrent runtime VMs. */
export function socialRate(nk: nkruntime.Nakama, userId: string, action: string, limit: number, window: number) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const previous = read(nk, 'social_limits', action, userId), now = Date.now();
    const start = Number(previous?.value.start || 0);
    const count = now - start < window ? Number(previous?.value.count || 0) : 0;
    if (count >= limit) throw Error('Too many requests. Try again in a moment.');
    try { nk.storageWrite([{ ...key('social_limits', action, userId), version: previous?.version || '*',
      value: { start: count ? start : now, count: count + 1 }, permissionRead: 0, permissionWrite: 0 }]); return; }
    catch (e) { if (attempt === 3) throw e; }
  }
}
function person(user: nkruntime.User, state?: number): SocialPerson {
  return { id: user.userId, username: user.username, name: user.displayName || user.username, state };
}
export function publishSocialPresence(nk: nkruntime.Nakama, userId: string, matchId: string, where?:Omit<SocialLocation,'matchId'>) {
  if (!matchId) return;
  nk.localcachePut('afterlife:social:presence:' + userId, matchId, 120);
  if (where) nk.localcachePut('afterlife:social:location:' + userId, JSON.stringify({...where,matchId}),3);
}
export function removeSocialPresence(nk: nkruntime.Nakama, userId: string, matchId: string) {
  if (!matchId) return;
  const k = 'afterlife:social:presence:' + userId;
  if (nk.localcacheGet(k) === matchId) { nk.localcacheDelete(k); nk.localcacheDelete('afterlife:social:location:' + userId); }
}
function location(nk: nkruntime.Nakama, userId: string, verify=false): SocialLocation | undefined {
  const matchId = nk.localcacheGet('afterlife:social:presence:' + userId);
  if (typeof matchId !== 'string') return;
  if (!verify) {
    let cached:SocialLocation|undefined;
    try { const raw=nk.localcacheGet('afterlife:social:location:' + userId); cached=typeof raw==='string'?JSON.parse(raw):undefined; } catch (_e) { return; }
    if (cached?.matchId===matchId && typeof cached.zone==='string' && nk.matchGet(matchId)) return cached;
    return;
  }
  try { const result = JSON.parse(nk.matchSignal(matchId, JSON.stringify({ type: 'social_presence', userId })));
    if (result.member && typeof result.zone === 'string') return { matchId, zone: result.zone };
  } catch (_e) { /* stale instance, never expose client status as location */ }
}
function record(nk: nkruntime.Nakama, channelId: string): ChannelRecord {
  if (typeof channelId !== 'string' || channelId.length > 128) throw Error('Invalid conversation.');
  const row = read(nk, 'social_channels', channelId, SYSTEM);
  if (!row || ![2, 3].includes(row.value.type)) throw Error('Conversation unavailable.');
  return row.value as ChannelRecord;
}
function groupMembers(nk: nkruntime.Nakama, groupId: string) {
  return (nk.groupUsersList(groupId, 100).groupUsers || []).filter(m => (m.state ?? 0) <= 2);
}
function members(nk: nkruntime.Nakama, channel: ChannelRecord): SocialPerson[] {
  if (channel.type === 3) return groupMembers(nk, channel.target).map(m => person(m.user, m.state));
  return nk.usersGetId(channel.users).map(u => person(u));
}
export function guardSocialChannel(nk: nkruntime.Nakama, userId: string, channelId: string, sending = false, graph:RelationshipGraph={}) {
  const channel = record(nk, channelId), list = members(nk, channel);
  if (channel.type === 2 && list.length !== 2) throw Error('Conversation unavailable.');
  if (!list.some(p => p.id === userId)) throw Error('You are not a member of this conversation.');
  if (list.length > SOCIAL_GROUP_LIMIT) throw Error('This chat exceeds eight members.');
  // Nakama broadcasts group channels to all members. Refuse text for the whole group while
  // a blocked pair remains, rather than leaking one member's message to the other.
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) socialAllowed(nk, list[i].id, list[j].id, graph);
  if (sending && channel.type === 2) list.filter(p => p.id !== userId).forEach(p => canMessage(nk, userId, p.id, graph));
  return { channel, list };
}
function storeChannel(nk: nkruntime.Nakama, channelId: string, channel: ChannelRecord) {
  const previous = read(nk, 'social_channels', channelId, SYSTEM);
  if (previous) return;
  try { nk.storageWrite([{ ...key('social_channels', channelId, SYSTEM), value: channel, version: '*', permissionRead: 0, permissionWrite: 0 }]); }
  catch (e) { if (!read(nk, 'social_channels', channelId, SYSTEM)) throw e; }
}
function touchInbox(nk: nkruntime.Nakama, userId: string, channelId: string, update?: { at: number; text: string; senderId: string }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const prev = read(nk, 'social_inbox', channelId, userId);
    if (!update && prev) return;
    if (update && Number(prev?.value.lastAt || 0) > update.at) return;
    try { nk.storageWrite([{ ...key('social_inbox', channelId, userId), version: prev?.version || '*',
      value: update ? { lastAt: update.at, preview: update.text.slice(0, 100), senderId: update.senderId } : { lastAt: 0, preview: '', senderId: '' }, permissionRead: 0, permissionWrite: 0 }]); return; }
    catch (e) { if (attempt === 3) throw e; }
  }
}
function conversation(nk: nkruntime.Nakama, userId: string, channelId: string, graph:RelationshipGraph={}): SocialConversation {
  const { channel, list } = guardSocialChannel(nk, userId, channelId, false, graph);
  const row = read(nk, 'social_inbox', channelId, userId)?.value || {};
  const readAt = Number(read(nk, 'social_reads', channelId, userId)?.value.at || 0);
  const peer = list.find(p => p.id !== userId);
  return { channelId, type: channel.type, target: channel.type === 2 ? peer!.id : channel.target,
    title: channel.type === 2 ? peer!.name : channel.title, members: list, role: list.find(p => p.id === userId)?.state,
    lastAt: Number(row.lastAt || 0), preview: String(row.preview || ''), unread: row.senderId !== userId && Number(row.lastAt || 0) > readAt };
}
function notice(nk: nkruntime.Nakama, ids: string[], code: number, subject: string, content: any, senderId: string, persistent = false) {
  if (ids.length) nk.notificationsSend(ids.map(userId => ({ userId, code, subject, content, senderId, persistent })));
}
function resolveTargets(nk: nkruntime.Nakama, data: nkruntime.AddFriendsRequest) {
  const ids = (data.ids || []).map(id);
  const names = data.usernames || [];
  for (const name of names) {
    if (typeof name !== 'string' || !/^@?[a-z0-9_]{3,16}$/i.test(name.trim())) throw Error('Enter a valid username.');
    const found = nk.usersGetUsername([name.trim().replace(/^@/, '').toLowerCase()])[0];
    if (!found) throw Error('No player found.'); ids.push(found.userId);
  }
  if (!ids.length || ids.length > 8 || new Set(ids).size !== ids.length) throw Error('Choose one to eight players.');
  return ids;
}
export function beforeSocialFriends(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.AddFriendsRequest) {
  const userId = actor(ctx), targets = resolveTargets(nk, data);
  for (const peer of targets) {
    socialAllowed(nk, userId, peer);
    const state = relation(nk, userId, peer);
    if (state !== 0 && state !== 2 && socialPreferences(nk, peer).friendRequests === 'nobody') throw Error('This player is not accepting friend requests.');
  }
  socialRate(nk, userId, 'friend', 12, 30000);
  return { ids: targets };
}
export function afterSocialFriends(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, _out: any, data: nkruntime.AddFriendsRequest) {
  if (!ctx.userId) return;
  const targets = resolveTargets(nk, data);
  notice(nk, targets, 110, 'Friends updated', {}, ctx.userId);
}
export function beforeSocialJoin(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.EnvelopeChannelJoin) {
  const userId = actor(ctx), request = data.channelJoin;
  if (request.type !== 2 && request.type !== 3) throw Error('Only private phone conversations are available.');
  const channelId = nk.channelIdBuild(userId, id(request.target), request.type);
  guardSocialChannel(nk, userId, channelId);
  request.persistence = true; request.hidden = false;
  return data;
}
export function beforeSocialHistory(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.ListChannelMessagesRequest) {
  guardSocialChannel(nk, actor(ctx), String(data.channelId || ''));
  data.limit = Math.max(1, Math.min(50, data.limit || 30)); return data;
}
/** Server RPCs call native channel/group APIs after validation. Block bypasses through bare client APIs. */
export function denySocialMutation(): never { throw Error('Use the phone to send messages or manage private chats.'); }
export function beforeSocialGroupUsers(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, data: nkruntime.ListGroupUsersRequest) {
  if (!groupMembers(nk, id(data.groupId)).some(m => m.user.userId === actor(ctx))) throw Error('Private chat.'); return data;
}
export function beforeSocialUserGroups(ctx: nkruntime.Context, _log: nkruntime.Logger, _nk: nkruntime.Nakama, data: nkruntime.ListUserGroupsRequest) {
  if (data.userId && data.userId !== actor(ctx)) throw Error('Private chats.'); return data;
}
export function beforeSocialStorageWrite(_ctx: nkruntime.Context, _log: nkruntime.Logger, _nk: nkruntime.Nakama, data: nkruntime.WriteStorageObjectsRequest) {
  if ((data.objects || []).some(o => /^(social_|call_|crash_)/.test(String(o.collection || '')))) throw Error('Social records are server-owned.');
  return data;
}
export function beforeSocialStorageDelete(_ctx: nkruntime.Context, _log: nkruntime.Logger, _nk: nkruntime.Nakama, data: nkruntime.DeleteStorageObjectsRequest) {
  if ((data.objectIds || []).some(o => /^(social_|call_|crash_)/.test(String(o.collection || '')))) throw Error('Social records are server-owned.');
  return data;
}
function evict(nk: nkruntime.Nakama, groupId: string, userId: string) {
  const stream = { mode: 3, subject: groupId };
  for (const presence of nk.streamUserList(stream, true, true)) if (presence.userId === userId) nk.streamUserLeave(userId, presence.sessionId, stream);
}
export function rpcSocialState(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama): string {
  const userId = actor(ctx); socialRate(nk, userId, 'state', 40, 10000);
  const graph:RelationshipGraph={};
  const ownRelations = friends(nk,userId); graph[userId]=ownRelations;
  const people = ownRelations.filter(f => !!f.user).map(f => {
    const p = person(f.user!, f.state);
    // Nakama removes the other party's accepted edge when either party blocks.
    // The current native accepted list therefore authorizes display without N reverse-list reads.
    // Actions and channel delivery still check both sides independently.
    if (f.state === 0) p.location = location(nk, p.id);
    return p;
  });
  const conversations: SocialConversation[] = []; let cursor = '';
  do { const page = nk.storageList(userId, 'social_inbox', 100, cursor);
    for (const row of page.objects || []) {
      try { conversations.push(conversation(nk, userId, row.key, graph)); }
      catch (_e) {
        // Keep a blocked group actionable: members may still leave or remove the blocked pair.
        try { const channel = record(nk, row.key), list = members(nk, channel);
          if (channel.type === 3 && list.some(p => p.id === userId)) conversations.push({ channelId: row.key, type: 3, target: channel.target, title: channel.title,
            members: list, role: list.find(p => p.id === userId)?.state, lastAt: Number(row.value.lastAt || 0), preview: '', unread: false,
            unavailable: 'Two members cannot share this chat. Leave, or ask its owner to remove a member.' });
        } catch (_e) { /* left group or blocked DM is omitted */ }
      }
    } cursor = page.cursor || '';
  } while (cursor);
  return JSON.stringify({ people, preferences: socialPreferences(nk, userId), conversations: conversations.sort((a,b) => b.lastAt - a.lastAt) });
}
export function rpcSocialAction(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  const userId = actor(ctx), req = body(payload);
  socialRate(nk, userId, 'action', 40, 10000);
  if (req.action === 'settings') {
    if (!req.preferences || !['everyone','friends'].includes(req.preferences.messages) || !['everyone','nobody'].includes(req.preferences.friendRequests) || Object.keys(req.preferences).length !== 2) throw Error('Invalid privacy settings.');
    privateWrite(nk, 'social_private', 'preferences', userId, req.preferences); return JSON.stringify({ ok: true });
  }
  if (req.action === 'lookup') {
    const name = typeof req.username === 'string' ? req.username.trim().replace(/^@/,'').toLowerCase() : '';
    if (!/^[a-z0-9_]{3,16}$/.test(name)) throw Error('Enter a valid username.');
    const user = nk.usersGetUsername([name])[0]; if (!user) throw Error('No player found.');
    socialAllowed(nk, userId, user.userId); return JSON.stringify(person(user, relation(nk,userId,user.userId)));
  }
  if (req.action === 'conversation') {
    const target = id(req.target); canMessage(nk, userId, target);
    if (!nk.usersGetId([target]).length) throw Error('No player found.');
    const channelId = nk.channelIdBuild(userId, target, 2);
    storeChannel(nk, channelId, { type: 2, target: '', users: [userId,target].sort(), title: '' });
    touchInbox(nk, userId, channelId); return JSON.stringify(conversation(nk,userId,channelId));
  }
  if (req.action === 'read') {
    guardSocialChannel(nk,userId,req.channelId);
    const at = Number(read(nk,'social_inbox',req.channelId,userId)?.value.lastAt || 0);
    privateWrite(nk,'social_reads',req.channelId,userId,{ at }); return JSON.stringify({ ok: true });
  }
  if (req.action === 'group.create') {
    const title = typeof req.title === 'string' ? req.title.trim() : '';
    if (!title || title.length > 40 || /[\x00-\x1f]/.test(title)) throw Error('Use a chat name with 1–40 characters.');
    const nonce = id(req.nonce), receipt = read(nk,'social_receipts',nonce,userId);
    if (receipt) { if (receipt.value.action !== 'group.create' || receipt.value.title !== title || JSON.stringify(receipt.value.targets) !== JSON.stringify(req.users)) throw Error('Request ID was already used.');
      if (!receipt.value.channelId) throw Error('Request is still being confirmed. Refresh your chats.');
      return JSON.stringify(conversation(nk,userId,receipt.value.channelId)); }
    const targets = Array.isArray(req.users) ? req.users.map(id) : [];
    if (!targets.length || targets.length >= SOCIAL_GROUP_LIMIT || targets.includes(userId) || new Set(targets).size !== targets.length) throw Error('A chat needs 2–8 different members.');
    for (const peer of targets) { canMessage(nk,userId,peer); if (!accepted(nk,userId,peer)) throw Error('Add accepted friends to group chats.'); }
    for (let i=0;i<targets.length;i++) for (let j=i+1;j<targets.length;j++) socialAllowed(nk,targets[i],targets[j]);
    socialRate(nk,userId,'group-create',3,30000);
    nk.storageWrite([{...key('social_receipts',nonce,userId),version:'*',value:{action:req.action,title,targets},permissionRead:0,permissionWrite:0}]);
    const group = nk.groupCreate(userId, 'afterlife-chat-' + nk.uuidv4(), userId, 'en', '', '', false, { afterlifePhone: true, title }, SOCIAL_GROUP_LIMIT);
    nk.groupUsersAdd(group.id,targets,userId);
    const channelId = nk.channelIdBuild(userId,group.id,3);
    storeChannel(nk,channelId,{type:3,target:group.id,users:[],title});
    for (const peer of [userId,...targets]) touchInbox(nk,peer,channelId);
    privateWrite(nk,'social_receipts',nonce,userId,{action:req.action,title,targets,channelId});
    notice(nk,targets,110,'Group chat created',{},userId);
    return JSON.stringify(conversation(nk,userId,channelId));
  }
  if (['group.add','group.remove','group.leave'].includes(req.action)) {
    const channel = record(nk,req.channelId); if (channel.type !== 3) throw Error('Choose a group chat.');
    const list = groupMembers(nk,channel.target), own = list.find(m => m.user.userId === userId);
    if (!own) throw Error('You are not a member.');
    if (req.action === 'group.leave') {
      if ((own.state ?? 0) === 0 && list.length > 1 && !list.some(m => m !== own && m.state === 0)) {
        const successor = list.filter(m=>m!==own).sort((a,b)=>a.user.userId.localeCompare(b.user.userId))[0];
        if (successor.state === 2) nk.groupUsersPromote(channel.target,[successor.user.userId],userId);
        nk.groupUsersPromote(channel.target,[successor.user.userId],userId);
      }
      nk.groupUserLeave(channel.target,userId,ctx.username || ''); evict(nk,channel.target,userId);
    } else {
      if ((own.state ?? 0) > 1) throw Error('Only the chat owner or an admin can manage members.');
      const target = id(req.target); if (target === userId) throw Error('Use Leave chat.');
      if (req.action === 'group.add') {
        if (list.length >= SOCIAL_GROUP_LIMIT || list.some(m=>m.user.userId===target)) throw Error('Chat full or player already added.');
        if (!accepted(nk,userId,target)) throw Error('Add an accepted friend.');
        for (const member of list) socialAllowed(nk,member.user.userId,target);
        canMessage(nk,userId,target);
        nk.groupUsersAdd(channel.target,[target],userId); touchInbox(nk,target,req.channelId);
      } else { nk.groupUsersKick(channel.target,[target],userId); evict(nk,channel.target,target); }
    }
    notice(nk,list.map(m=>m.user.userId),110,'Group updated',{},userId); return JSON.stringify({ok:true});
  }
  throw Error('Unknown social action.');
}
export function rpcSocialSend(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  const userId = actor(ctx), req = body(payload), nonce = id(req.nonce);
  const text = typeof req.text === 'string' ? req.text.trim() : '';
  if (!text || text.length > SOCIAL_MESSAGE_LIMIT || /[\x00-\x08\x0b-\x1f]/.test(text) || cleanText(text) !== text) throw Error('Write a message with 1–500 characters.');
  const receipt = read(nk,'social_receipts',nonce,userId);
  if (receipt) {
    if (receipt.value.action !== 'send' || receipt.value.channelId !== req.channelId || receipt.value.text !== text) throw Error('Request ID was already used.');
    // Revalidate current access even for a replay. A stored receipt is not a capability after a block/removal.
    guardSocialChannel(nk,userId,req.channelId,true);
    if (!receipt.value.message) throw Error('Message is still being confirmed. Check history before retrying.');
    return JSON.stringify(receipt.value.message);
  }
  const { list } = guardSocialChannel(nk,userId,req.channelId,true);
  socialRate(nk,userId,'message',5,5000);
  nk.storageWrite([{...key('social_receipts',nonce,userId),version:'*',value:{action:'send',channelId:req.channelId,text},permissionRead:0,permissionWrite:0}]);
  const ack = nk.channelMessageSend(req.channelId,{text},userId,ctx.username || '',true);
  const message: SocialMessage = { id:ack.messageId,senderId:userId,name:ctx.username || '',text,createdAt:Date.now() };
  privateWrite(nk,'social_receipts',nonce,userId,{action:'send',channelId:req.channelId,text,message});
  for (const peer of list) touchInbox(nk,peer.id,req.channelId,{at:message.createdAt,text,senderId:userId});
  notice(nk,list.filter(p=>p.id!==userId).map(p=>p.id),111,'New private message',{channelId:req.channelId,senderId:userId,name:ctx.username || '',text},userId);
  return JSON.stringify(message);
}
export function rpcJoinFriend(ctx: nkruntime.Context, _log: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  const userId = actor(ctx), target = id(body(payload).target);
  socialRate(nk,userId,'travel',6,10000); socialAllowed(nk,userId,target);
  if (!accepted(nk,userId,target)) throw Error('Join an accepted friend.');
  const where = location(nk,target,true); if (!where) throw Error('Your friend is offline.');
  const match = nk.matchGet(where.matchId);
  if (!match || match.size >= MAX_PLAYERS_PER_INSTANCE) throw Error('That instance is full.');
  return JSON.stringify(where);
}
