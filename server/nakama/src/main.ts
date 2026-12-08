import {rpcCallStart,rpcCallState,rpcCallAction,rpcCallToken,refreshBlockedCall} from './calls';
import {phoneCallInit,phoneCallJoinAttempt,phoneCallJoin,phoneCallLeave,phoneCallLoop,phoneCallTerminate,phoneCallSignal} from './callMatch';
import { rpcSocialState, rpcSocialAction, rpcSocialSend, rpcJoinFriend, beforeSocialFriends, afterSocialFriends, beforeSocialJoin, beforeSocialHistory, beforeSocialGroupUsers, beforeSocialStorageWrite, beforeSocialStorageDelete, beforeSocialUserGroups, denySocialMutation } from './social';

/**
 * AFTERLIFE Nakama runtime module (bundled by build.mjs into build/index.js).
 *
 * Nakama re-creates the JS VM for each match and finds handlers by their global names, so every
 * function passed to `register*` below must be a top-level function declaration.
 */
import { MAX_PLAYERS_PER_INSTANCE, parseWorldConditions, validateAppearance } from '@afterlife/shared';
import type { FindInstanceResult, VoiceTokenResult } from '@afterlife/shared';
import { resortInit, resortJoinAttempt, resortJoin, resortLeave, resortLoop, resortTerminate, resortSignal } from './match';

import { parseReport, refreshResortBlocks } from './moderation';
import { beforeAuthenticateCustom, beforeAuthenticateDevice, beforeOtherSignIn, beforeUpdateAccount, checkSignInSetting, denyEmailIdentityChange, emailSignInRequired, judgeGuestsOn } from './signIn';
import { managesWorld, writeWorldConditions } from './worldConditions';

const RESORT_MODULE = 'resort';
const VOICE_TOKEN_TTL_SEC = 90;

function rpcFindInstance(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, _payload: string): string {
  if (!ctx.userId) throw Error('Sign in first.');
  const matches = nk.matchList(50, true, null, null, MAX_PLAYERS_PER_INSTANCE - 1, '+label.kind:resort');
  let best: nkruntime.Match | null = null;
  for (const m of matches) if (!best || m.size > best.size) best = m;
  if (best) return JSON.stringify({ matchId: best.matchId } as FindInstanceResult);
  const matchId = nk.matchCreate(RESORT_MODULE, {});
  logger.info('created resort instance %s', matchId);
  return JSON.stringify({ matchId } as FindInstanceResult);
}

/** Mints a LiveKit access token (HS256 JWT) for the proximity-voice room of the caller's instance. */
function rpcVoiceToken(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw Error('Sign in first.');
  const env = ctx.env || {};
  const url = env['LIVEKIT_URL'];
  const key = env['LIVEKIT_API_KEY'];
  const secret = env['LIVEKIT_API_SECRET'];
  if (!url || !key || !secret) throw Error('Voice is not configured on this server.');

  let matchId = '';
  try {
    matchId = String(JSON.parse(payload || '{}').matchId || '');
  } catch (_e) {
    throw Error('Bad request.');
  }
  if (!matchId) throw Error('Bad request.');

  // Only players currently inside the instance may join its voice room.
  let room = '';
  try {
    const member = JSON.parse(nk.matchSignal(matchId, JSON.stringify({ type: 'member', userId: ctx.userId })));
    if (member.member === true && typeof member.room === 'string') room = member.room;
  } catch (e) {
    logger.warn('voice_token: match signal failed: %v', e);
  }
  if (!room) throw Error('Join the instance before joining its voice.');

  let name = ctx.username || ctx.userId;
  try {
    const users = nk.usersGetId([ctx.userId]);
    if (users.length && users[0].displayName) name = users[0].displayName;
  } catch (_e) {
    /* keep username */
  }

  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: key,
    sub: ctx.userId,
    name,
    nbf: now - 10,
    exp: now + VOICE_TOKEN_TTL_SEC,
    video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false },
  };
  const token = signHs256(nk, claims, secret);
  return JSON.stringify({ url, token, room } as VoiceTokenResult);
}

function signHs256(nk: nkruntime.Nakama, claims: { [key: string]: any }, secret: string): string {
  const header = nk.base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }), false);
  const body = nk.base64UrlEncode(JSON.stringify(claims), false);
  const signature = nk.base64UrlEncode(nk.hmacSha256Hash(header + '.' + body, secret), false);
  return header + '.' + body + '.' + signature;
}

/** Tick-time statistics for the load test. */
function rpcMatchStats(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw Error('Sign in first.');
  const matchId = String(JSON.parse(payload || '{}').matchId || '');
  if (!matchId) throw Error('Bad request.');
  return nk.matchSignal(matchId, JSON.stringify({ type: 'stats' }));
}

function afterFriendBlockChange(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama): void {
  if (ctx.userId) { refreshResortBlocks(nk, logger, ctx.userId); refreshBlockedCall(nk, ctx.userId); }
}

function rpcReportPlayer(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw Error('Sign in first.');
  if (payload.length > 4096) throw Error('Invalid report.');
  const body = JSON.parse(payload || '{}');
  const report = parseReport(body);
  if (!report || typeof body.matchId !== 'string' || !body.matchId) throw Error('Invalid report.');
  return nk.matchSignal(body.matchId, JSON.stringify({ ...report, type: 'report', userId: ctx.userId }));
}

function rpcUpdateAppearance(ctx: nkruntime.Context, _logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw Error('Sign in first.');
  if (payload.length > 4096) throw Error('Invalid appearance.');
  const body = JSON.parse(payload || '{}');
  const appearance = validateAppearance(body?.appearance);
  if (!appearance || typeof body.matchId !== 'string' || !body.matchId) throw Error('Invalid appearance.');
  return nk.matchSignal(body.matchId, JSON.stringify({ type: 'appearance', userId: ctx.userId, appearance }));
}

function rpcSetWorldConditions(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!managesWorld(ctx)) throw Error('Only the game owner can change time and weather.');
  if (!payload || payload.length > 256) throw Error('Invalid world conditions.');
  const settings = parseWorldConditions(JSON.parse(payload));
  if (!settings) throw Error('Invalid time or weather.');
  const conditions = writeWorldConditions(nk, settings);
  for (const match of nk.matchList(100, true, null, 0, null, '+label.kind:resort')) {
    try { nk.matchSignal(match.matchId, JSON.stringify({ type: 'world_conditions' })); }
    catch (_e) { logger.warn('World settings could not reach a resort match.'); }
  }
  return JSON.stringify(conditions);
}

function InitModule(ctx: nkruntime.Context, logger: nkruntime.Logger, _nk: nkruntime.Nakama, initializer: nkruntime.Initializer) {
  initializer.registerMatch(RESORT_MODULE, {
    matchInit: resortInit,
    matchJoinAttempt: resortJoinAttempt,
    matchJoin: resortJoin,
    matchLeave: resortLeave,
    matchLoop: resortLoop,
    matchTerminate: resortTerminate,
    matchSignal: resortSignal,
  });
  initializer.registerMatch('phone_call',{matchInit:phoneCallInit,matchJoinAttempt:phoneCallJoinAttempt,matchJoin:phoneCallJoin,matchLeave:phoneCallLeave,matchLoop:phoneCallLoop,matchTerminate:phoneCallTerminate,matchSignal:phoneCallSignal});
  initializer.registerRpc('call_start',rpcCallStart);
  initializer.registerRpc('call_state',rpcCallState);
  initializer.registerRpc('call_action',rpcCallAction);
  initializer.registerRpc('call_token',rpcCallToken);
  initializer.registerRpc('find_instance', rpcFindInstance);
  initializer.registerRpc('voice_token', rpcVoiceToken);
  initializer.registerRpc('match_stats', rpcMatchStats);
  initializer.registerRpc('report_player', rpcReportPlayer);
  initializer.registerRpc('update_appearance', rpcUpdateAppearance);
  initializer.registerRpc('set_world_conditions', rpcSetWorldConditions);
  initializer.registerRpc('social_state', rpcSocialState);
  initializer.registerRpc('social_action', rpcSocialAction);
  initializer.registerRpc('social_send', rpcSocialSend);
  initializer.registerRpc('join_friend', rpcJoinFriend);
  initializer.registerBeforeWriteStorageObjects(beforeSocialStorageWrite);
  initializer.registerBeforeDeleteStorageObjects(beforeSocialStorageDelete);
  initializer.registerBeforeAddFriends(beforeSocialFriends);
  initializer.registerAfterAddFriends(afterSocialFriends);
  initializer.registerRtBefore('ChannelJoin', beforeSocialJoin);
  initializer.registerRtBefore('ChannelMessageSend', denySocialMutation);
  initializer.registerRtBefore('ChannelMessageUpdate', denySocialMutation);
  initializer.registerRtBefore('ChannelMessageRemove', denySocialMutation);
  initializer.registerBeforeListChannelMessages(beforeSocialHistory);
  initializer.registerBeforeListGroupUsers(beforeSocialGroupUsers);
  initializer.registerBeforeListGroups(denySocialMutation);
  initializer.registerBeforeListUserGroups(beforeSocialUserGroups);
  initializer.registerBeforeCreateGroup(denySocialMutation);
  initializer.registerBeforeUpdateGroup(denySocialMutation);
  initializer.registerBeforeDeleteGroup(denySocialMutation);
  initializer.registerBeforeJoinGroup(denySocialMutation);
  initializer.registerBeforeLeaveGroup(denySocialMutation);
  initializer.registerBeforeAddGroupUsers(denySocialMutation);
  initializer.registerBeforeKickGroupUsers(denySocialMutation);
  initializer.registerBeforeBanGroupUsers(denySocialMutation);
  initializer.registerBeforePromoteGroupUsers(denySocialMutation);
  initializer.registerBeforeDemoteGroupUsers(denySocialMutation);
  initializer.registerAfterBlockFriends(afterFriendBlockChange);
  initializer.registerAfterDeleteFriends(afterFriendBlockChange);
  checkSignInSetting(ctx);
  initializer.registerBeforeAuthenticateCustom(beforeAuthenticateCustom);
  initializer.registerBeforeAuthenticateDevice(beforeAuthenticateDevice);
  initializer.registerBeforeAuthenticateEmail(beforeOtherSignIn);
  initializer.registerBeforeAuthenticateApple(beforeOtherSignIn);
  initializer.registerBeforeAuthenticateFacebook(beforeOtherSignIn);
  initializer.registerBeforeAuthenticateFacebookInstantGame(beforeOtherSignIn);
  initializer.registerBeforeAuthenticateGameCenter(beforeOtherSignIn);
  initializer.registerBeforeAuthenticateGoogle(beforeOtherSignIn);
  initializer.registerBeforeAuthenticateSteam(beforeOtherSignIn);
  initializer.registerBeforeUpdateAccount(beforeUpdateAccount);
  initializer.registerBeforeLinkCustom(denyEmailIdentityChange);
  initializer.registerBeforeUnlinkCustom(denyEmailIdentityChange);
  logger.info(emailSignInRequired(ctx) ? 'Accounts need an email sign-in' + (judgeGuestsOn(ctx) ? ' (judge mode: test-money guests allowed)' : '') : 'Guest accounts are on (no EMAIL_SIGN_IN_SECRET)');
  logger.info('AFTERLIFE runtime module loaded');
}

// Keeps the bundler from dropping InitModule; Nakama calls it by name.
// eslint-disable-next-line @typescript-eslint/no-unused-expressions
!InitModule && InitModule.bind(null);
