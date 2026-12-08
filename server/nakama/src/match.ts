import {createResortStaff,staffAway,staffSnapshot,requestStaffInteraction,releaseStaff,stepResortStaff,type ResortStaffState} from './resortStaff';
import {handleResortBar,stepRefreshment} from './resortBar';
import { grabLanding } from './grabLanding';
import { publishSocialPresence, removeSocialPresence } from './social';
import { changeVillaTV } from './villaTV';
import { managesWorld, readWorldConditions } from './worldConditions';
import { findPairPose } from './pairPlacement';
import { cleanText, loadBlockIds, parseReport, saveReport } from './moderation';
import type { NearbyChatRecord } from './moderation';
/**
 * The authoritative resort instance. One match = one copy of the resort, up to 20 players.
 *
 * Nakama's JS runtime looks these handlers up by their global names, so they must stay top-level
 * function declarations (see main.ts).
 */
import {
  ADMIN_GRAB_RANGE,
  Anim,
  BAR_VOICES,
  CHAT_MAX_LENGTH,
  CHAT_MIN_INTERVAL_TICKS,
  CHAT_RADIUS,
  DEFAULT_WORLD_CONDITIONS,
  EMPTY_INSTANCE_TICKS,
  Flag,
  IMPORTED_ANIMATIONS,
  IMPORTED_ANIMATION_CAPABILITY,
  INPUT_ALLOWANCE_MAX,
  INPUT_QUEUE_MAX,
  INTERACT_RADIUS,
  INVITE_TIMEOUT_TICKS,
  JUMP_TICKS,
  MAX_HEALTH,
  MAX_PLAYERS_PER_INSTANCE,
  Op,
  PAIR_KINDS,
  PAIR_SPECS,
  PLAYER_RADIUS,
  RESORT_BAR,
  RESORT_LAYOUT_VERSION,
  SEAT_RADIUS,
  SMOKING_DAMAGE,
  SOLO_EMOTES,
  SOLO_SPECS,
  SOL_RESORT,
  STARTING_CASH,
  TICK_DT,
  TICK_RATE,
  WALK_SPEED,
  atResortTV,
  dist2,
  emptyVillaTV,
  findResident,
  handholdFollower,
  importedAvatarTarget,
  inResortPool,
  parseTVControl,
  placedCharacterBoxes,
  randomAppearance,
  resolveCircle,
  resortStandStep,
  round4,
  stepHandhold,
  stepLocomotion,
  validateAppearance,
  verifiedImportedPair,
  yawFromDir,
  zoneGeometry,
} from '@afterlife/shared';
import type { AnimId, Appearance, Box, CarriedRefreshment, CharacterGrab, CharacterPlacement, InputMsg, InviteMsg, PairKind, PlayerLife, PlayerMeta, SnapPlayer, SnapshotMsg, SoloEmote, VillaTVState, WorldConditionsState, ZoneId } from '@afterlife/shared';

interface Player {
  lastResortTVTick?: number;
  life?: PlayerLife;
  refreshment?:CarriedRefreshment;
  lastBarTick?:number;
  lastBarTalkTick?:number;
  id: number;
  zone: ZoneId;
  revision: number;
  lastLifeTick: number;
  nextCheckpointTick: number;
  savedPosition?: { x: number; z: number; ry: number };
  userId: string;
  sessionId: string;
  name: string;
  presence: nkruntime.Presence;
  appearance: Appearance;
  x: number;
  z: number;
  ry: number;
  anim: AnimId;
  animStart: number;
  lastMoveTick: number;
  lastInputTick: number;
  vx: number;
  vz: number;
  run: boolean;
  crouched: boolean;
  seq: number;
  inputs: InputMsg[];
  allowance: number;
  seat: string | null;
  jumpStart: number | null;
  emote: { anim: AnimId | 'point'; until: number } | null;
  pair: { partner: number; until: number; anim: AnimId; initiator?: boolean } | null;
  link: { partner: number; role: 'leader' | 'follower' } | null;
  lastChatTick: number;
  canCuddle?: boolean;
  canImportedAnimations?: boolean;
  blocks: string[];
}

interface Invite {
  id: number;
  from: number;
  to: number;
  kind: PairKind;
  expires: number;
}

interface PendingJoin {
  canCuddle?: boolean;
  canImportedAnimations?: boolean;
  name: string;
  needsCreator: boolean;
  appearance: Appearance;
  x: number;
  z: number;
  ry: number;
}

interface Stats {
  windowStart: number;
  ticks: number;
  sumMs: number;
  maxMs: number;
  msgMs: number;
  simMs: number;
  sendMs: number;
  lastStarted: number;
  maxGapMs: number;
  maxCheckpointMs: number;
  checkpointWrites: number;
  checkpointSkips: number;
  last: { avgMs: number; maxMs: number; msgMs: number; simMs: number; sendMs: number; players: number; ticks: number; maxGapMs: number; maxCheckpointMs: number; checkpointWrites: number; checkpointSkips: number } | null;
}

export interface ResortState {
  resortTV: VillaTVState;
  resortServingUntil?:number;
  resortStaff?:ResortStaffState;
  characterPlacements?: Record<string,CharacterPlacement>;
  characterGrab?: CharacterGrab | null;
  conditions: WorldConditionsState;
  players: { [sessionId: string]: Player };
  ids: { [id: number]: string };
  pending: { [sessionId: string]: PendingJoin };
  invites: { [inviteId: number]: Invite };
  nearbyChat: NearbyChatRecord[];
  seats: { [seatId: string]: number };
  nextId: number;
  nextInvite: number;
  emptyTicks: number;
  voiceEpochs: Record<string, number>;
  stats: Stats;
}

const COLLECTION_STATE = 'state';
const COLLECTION_PROFILE = 'profile';
const SAVE_EVERY_TICKS = TICK_RATE * 60;
const STATS_WINDOW_TICKS = TICK_RATE * 10;

// ---------------------------------------------------------------- helpers

function count(state: ResortState): number {
  let n = 0;
  for (const _ in state.players) n++;
  return n;
}

function byId(state: ResortState, id: number): Player | null {
  const sid = state.ids[id];
  return sid ? state.players[sid] || null : null;
}

function label(state: ResortState): string {
  return JSON.stringify({ kind: 'resort', players: count(state) });
}

function send(dispatcher: nkruntime.MatchDispatcher, op: number, data: unknown, to: Player[] | null): void {
  dispatcher.broadcastMessage(op, JSON.stringify(data), to ? to.map((p) => p.presence) : null, null, true);
}

function zonePlayers(state: ResortState, zone: ZoneId): Player[] {
  return Object.keys(state.players).map((id) => state.players[id]).filter((player) => player.zone === zone);
}

function voiceRoom(matchId: string, state: ResortState, zone: ZoneId): string {
  return 'inst-' + matchId + '-' + zone.replace(':', '-') + '-' + (state.voiceEpochs[zone] || 0);
}

function rotateVoice(state: ResortState, dispatcher: nkruntime.MatchDispatcher, zone: ZoneId): void {
  state.voiceEpochs[zone] = (state.voiceEpochs[zone] || 0) + 1;
  const remaining = zonePlayers(state, zone);
  if (remaining.length) send(dispatcher, Op.VoiceRoomChanged, {}, remaining);
}

function notice(dispatcher: nkruntime.MatchDispatcher, p: Player, text: string, tone: 'info' | 'warn' = 'info'): void {
  send(dispatcher, Op.Notice, { text, tone }, [p]);
}

function meta(p: Player): PlayerMeta {
  return { id: p.id, userId: p.userId, name: p.name, username: p.presence.username, canCuddle: p.canCuddle === true, appearance: p.appearance };
}

function distance(a: Player, b: Player): number {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
}

function restricted(a: Player, b: Player): boolean {
  return a.blocks.indexOf(b.userId) !== -1 || b.blocks.indexOf(a.userId) !== -1;
}

function sendBlocks(state: ResortState, dispatcher: nkruntime.MatchDispatcher): void {
  const all = Object.keys(state.players).map((sid) => state.players[sid]);
  for (const player of all) {
    send(dispatcher, Op.Blocks, {
      own: player.blocks,
      restricted: all.filter((other) => restricted(player, other)).map((other) => other.userId),
    }, [player]);
  }
}

function enforceBlocks(state: ResortState, dispatcher: nkruntime.MatchDispatcher, player: Player): void {
  if (player.link) {
    const peer = byId(state, player.link.partner);
    if (peer && restricted(player, peer)) unlink(state, dispatcher, player, null);
  }
  if (player.pair) {
    const peer = byId(state, player.pair.partner);
    if (peer && restricted(player, peer)) {
      player.pair = null;
      peer.pair = null;
    }
  }
  for (const key in state.invites) {
    const invite = state.invites[key];
    if (invite.from !== player.id && invite.to !== player.id) continue;
    const from = byId(state, invite.from), to = byId(state, invite.to);
    if (!from || !to || !restricted(from, to)) continue;
    delete state.invites[key];
    send(dispatcher, Op.InviteClosed, { inviteId: invite.id }, [to]);
  }
}

function parse(nk: nkruntime.Nakama, data: ArrayBuffer): any {
  try {
    return JSON.parse(nk.binaryToString(data));
  } catch (_e) {
    return null;
  }
}


function savePositions(nk: nkruntime.Nakama, logger: nkruntime.Logger, players: Player[]): void {
  if (!players.length) return;
  try {
    nk.storageWrite(
      players.map((p) => ({
        collection: COLLECTION_STATE,
        key: 'position',
        userId: p.userId,
        value: { x: p.x, z: p.z, ry: p.ry, zone: p.zone },
        permissionRead: 1 as nkruntime.ReadPermissionValues,
        permissionWrite: 0 as nkruntime.WritePermissionValues,
      })),
    );
    for (const p of players) p.savedPosition = { x: p.x, z: p.z, ry: p.ry };
  } catch (e) {
    logger.warn('could not save positions: %v', e);
  }
}

function standingPosition(p: Player): { x: number; z: number } {
  const world = zoneGeometry(p.zone);
  const seat = world.seats.find((entry) => entry.id === p.seat);
  if (!seat) return { x: p.x, z: p.z };
  const step = resortStandStep(seat.id);
  const out = resolveCircle(seat.x + Math.sin(seat.ry) * step, seat.z + Math.cos(seat.ry) * step, PLAYER_RADIUS, world.collision);
  return { x: round4(out.x), z: round4(out.z) };
}

function standUp(state: ResortState, p: Player): void {
  if (!p.seat) return;
  const pos = standingPosition(p);
  delete state.seats[p.zone + '/' + p.seat];
  p.seat = null;
  p.x = pos.x;
  p.z = pos.z;
}

function unlink(state: ResortState, dispatcher: nkruntime.MatchDispatcher, p: Player, reason: string | null): void {
  if (!p.link) return;
  const other = byId(state, p.link.partner);
  p.link = null;
  if (other && other.link && other.link.partner === p.id) {
    other.link = null;
    if (reason) notice(dispatcher, other, `${p.name} ${reason}`);
  }
}

function closeInvitesOf(state: ResortState, dispatcher: nkruntime.MatchDispatcher, p: Player): void {
  for (const k in state.invites) {
    const inv = state.invites[k];
    if (inv.from !== p.id && inv.to !== p.id) continue;
    delete state.invites[k];
    if (inv.from === p.id) {
      const target = byId(state, inv.to);
      if (target) send(dispatcher, Op.InviteClosed, { inviteId: inv.id }, [target]);
    }
  }
}

function busy(state: ResortState, p: Player): boolean {
  return grabbed(state,p) || p.jumpStart !== null || !!(p.pair || p.link) || inResortPool(p.zone, p.x, p.z);
}

function residentAt(state: ResortState, zone: ZoneId, id: number) {
  const pose=state.characterPlacements?.[zone+':'+id];
  const base=findResident(zone,id);
  const staff=id===RESORT_BAR.bartenderId?state.resortStaff:undefined;
  return base && (pose||staff) ? {...base,...(pose??staff)} : base;
}
function grabbed(state:ResortState,p:Player) { return state.characterGrab?.target===p.id; }
function releaseGrab(state:ResortState,dispatcher:nkruntime.MatchDispatcher) {
  const hold=state.characterGrab;if(!hold)return;
  const target=byId(state,hold.target);
  if(target) {
    target.inputs=[];target.vx=target.vz=0;target.revision++;
    send(dispatcher,Op.AdminTeleport,{revision:target.revision},[target]);
  } else {
    const pose=state.characterPlacements?.[hold.zone+':'+hold.target];
    if(pose)delete pose.heldBy;
  }
  state.characterGrab=null;
}
function grabObstacles(state:ResortState,p:Player,target:number):Box[] {
  const boxes=placedCharacterBoxes(p.zone,Object.values(state.characterPlacements??{}),target);
  for(const other of Object.values(state.players))if(other.id!==p.id&&other.id!==target&&other.zone===p.zone)
    boxes.push({minX:other.x-.32,minZ:other.z-.32,maxX:other.x+.32,maxZ:other.z+.32});
  return boxes;
}
function onAdminGrab(ctx:nkruntime.Context,state:ResortState,dispatcher:nkruntime.MatchDispatcher,tick:number,p:Player,msg:any) {
  if(!managesWorld(ctx,p.userId))return notice(dispatcher,p,'Only the game owner can grab characters.','warn');
  if(msg?.action==='release'){releaseGrab(state,dispatcher);return;}
  if(msg?.action!=='grab'||!Number.isSafeInteger(msg.target)||msg.target===p.id||msg.revision!==p.revision)return;
  if(p.seat||busy(state,p))return notice(dispatcher,p,'Stand on foot with your hands free before grabbing.','warn');
  const target=byId(state,msg.target),person=residentAt(state,p.zone,msg.target);
  const spot=target?.zone===p.zone?target:person;
  if(!spot||Math.hypot(spot.x-p.x,spot.z-p.z)>ADMIN_GRAB_RANGE)return notice(dispatcher,p,'Move closer to that character.','warn');
  const radius=.36;
  const landing=grabLanding(p,grabObstacles(state,p,msg.target),radius);
  if(!landing)return notice(dispatcher,p,'Find clear ground before grabbing.','warn');
  releaseGrab(state,dispatcher);
  if(target) {
    if(target.seat)standUp(state,target);
    unlink(state,dispatcher,target,null);if(target.pair){const peer=byId(state,target.pair.partner);if(peer)peer.pair=null;target.pair=null;}
    closeInvitesOf(state,dispatcher,target);target.emote=null;target.jumpStart=null;target.crouched=false;target.inputs=[];
    target.vx=target.vz=0;target.anim=Anim.Idle;target.animStart=tick;
  }
  state.characterGrab={owner:p.id,target:msg.target,zone:p.zone,name:target?.name??person!.name,radius};
  if(!target)(state.characterPlacements??={})[p.zone+':'+msg.target]={id:msg.target,zone:p.zone,...landing,heldBy:p.id};
  else Object.assign(target,landing);
  notice(dispatcher,p,'Grabbed '+state.characterGrab.name+'. Move, then press X to ungrab and place.');
}
function stepGrab(state:ResortState,dispatcher:nkruntime.MatchDispatcher) {
  const hold=state.characterGrab;if(!hold)return;
  const owner=byId(state,hold.owner),target=byId(state,hold.target);
  if(!owner||owner.zone!==hold.zone||(hold.target>0&&(!target||target.zone!==hold.zone))||owner.seat||busy(state,owner)) {
    releaseGrab(state,dispatcher);return;
  }
  const landing=grabLanding(owner,grabObstacles(state,owner,hold.target),hold.radius);
  // A blocked carry keeps the last safe position; release is always available.
  if(!landing)return;
  if(target)Object.assign(target,landing,{inputs:[],vx:0,vz:0,anim:Anim.Idle});
  else Object.assign(state.characterPlacements![hold.zone+':'+hold.target],landing);
}

// ---------------------------------------------------------------- message handlers

function onInput(p: Player, msg: any): void {
  if (!msg || typeof msg.s !== 'number' || typeof msg.x !== 'number' || typeof msg.z !== 'number' || !isFinite(msg.x) || !isFinite(msg.z)) return;
  if ((msg.revision ?? 0) !== p.revision || !Number.isSafeInteger(msg.s)) return;
  if (msg.s <= p.seq) return; // stale or replayed
  if (p.inputs.length && msg.s <= p.inputs[p.inputs.length - 1].s) return;
  p.inputs.push({ s: msg.s, x: msg.x, z: msg.z, r: msg.r ? 1 : 0 });
  if (p.inputs.length > INPUT_QUEUE_MAX) p.inputs.shift();
}

function onChat(state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, p: Player, msg: any): void {
  if (!msg || typeof msg.text !== 'string') return;
  const text = cleanText(msg.text).replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX_LENGTH);
  if (!text) return;
  if (tick - p.lastChatTick < CHAT_MIN_INTERVAL_TICKS) return notice(dispatcher, p, 'Slow down a little.', 'warn');
  p.lastChatTick = tick;
  const listeners: Player[] = [];
  for (const sid in state.players) {
    const o = state.players[sid];
    if (o.zone === p.zone && distance(o, p) <= CHAT_RADIUS && !restricted(p, o)) listeners.push(o);
  }
  state.nearbyChat.push({ senderId: p.userId, recipients: listeners.map((o) => o.userId), text, timestamp: Date.now() });
  if (state.nearbyChat.length > 600) state.nearbyChat.shift();
  send(dispatcher, Op.Chat, { id: p.id, text }, listeners);
}

/** The only resident request left to the client: cancel an animation that failed to load. */
function onResidentTalk(state: ResortState, dispatcher: nkruntime.MatchDispatcher, p: Player, msg: any): void {
  if (!msg || msg.id !== RESORT_BAR.bartenderId || msg.action !== 'animation-failed') return;
  if (state.resortStaff?.task?.customer === p.id && state.resortStaff.task.importedPair === msg.pairId) onRelease(state, dispatcher, p);
}

/** Puts a player back at the resort entrance and resets their client's prediction. */
function returnToEntrance(state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, p: Player): void {
  standUp(state, p);
  unlink(state, dispatcher, p, null);
  if (p.pair) {
    const other = byId(state, p.pair.partner);
    if (other) other.pair = null;
    p.pair = null;
  }
  closeInvitesOf(state, dispatcher, p);
  const position = SOL_RESORT.inside;
  const peers = zonePlayers(state, p.zone).filter((other) => other !== p);
  const world = zoneGeometry(p.zone);
  const clear = [0, .92, -.92, 1.84, -1.84].map((offset) =>
    resolveCircle(position.x + offset, position.z, PLAYER_RADIUS, world.collision),
  ).find((point) => peers.every((other) => Math.hypot(other.x - point.x, other.z - point.z) >= .85));
  p.x = round4(clear?.x ?? position.x);
  p.z = round4(clear?.z ?? position.z);
  p.ry = position.ry;
  p.revision++;
  p.vx = p.vz = 0;
  p.inputs = [];
  p.lastMoveTick = -100;
  p.jumpStart = null;
  p.emote = null;
  p.crouched = false;
  p.anim = Anim.Idle;
  p.animStart = tick;
  send(dispatcher, Op.ZoneChanged, { zone: p.zone, revision: p.revision }, [p]);
  send(dispatcher, Op.Roster, zonePlayers(state, p.zone).map(meta), [p]);
}

function lifeKey(userId: string) {
  return { collection: COLLECTION_STATE, key: 'life', userId };
}

function readLife(nk: nkruntime.Nakama, userId: string): { life: PlayerLife; version: string } {
  const record = nk.storageRead([lifeKey(userId)])[0];
  const { health, cash } = record?.value ?? {};
  return {
    life: {
      health: Number.isInteger(health) && health > 0 ? Math.min(MAX_HEALTH, health) : MAX_HEALTH,
      cash: Number.isSafeInteger(cash) && cash >= 0 ? cash : STARTING_CASH,
    },
    version: record?.version || '*',
  };
}

/** Smoking costs life. Running out sends the player back to the entrance with a full bar. */
function smoke(nk: nkruntime.Nakama, state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, p: Player): boolean {
  if (tick - p.lastLifeTick < TICK_RATE / 2) return false;
  p.lastLifeTick = tick;
  try {
    const { life, version } = readLife(nk, p.userId);
    const health = life.health - SMOKING_DAMAGE;
    const next = { ...life, health: health > 0 ? health : MAX_HEALTH };
    nk.storageWrite([{ ...lifeKey(p.userId), value: next, version, permissionRead: 1, permissionWrite: 0 }]);
    p.life = next;
    send(dispatcher, Op.LifeChanged, next, [p]);
    if (health > 0) return true;
    returnToEntrance(state, dispatcher, tick, p);
    notice(dispatcher, p, 'You felt faint and were taken back to the entrance.');
    return false;
  } catch (_e) {
    notice(dispatcher, p, 'Could not update your life. Try again.', 'warn');
    return false;
  }
}

function onEmote(
  nk: nkruntime.Nakama, state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, p: Player, msg: any,
): void {
  const name = msg?.emote as SoloEmote;
  if (!SOLO_EMOTES.includes(name) || p.seat || busy(state, p)) return;
  if (name === 'point') {
    p.crouched = false;
    p.emote = p.emote?.anim === 'point' ? null : { anim: 'point', until: 0 };
    return;
  }
  if (name === 'blowKiss' && p.emote?.anim === Anim.BlowKiss) return;
  if (name === 'smoke') {
    if (p.emote?.anim === Anim.Smoke || tick - p.lastMoveTick <= 2 || p.inputs.some(({ x, z }) => x * x + z * z >= 1e-6)) return;
    if (!smoke(nk, state, dispatcher, tick, p)) return;
  }
  const spec = SOLO_SPECS[name];
  if (p.emote?.anim === spec.anim && !spec.duration) { p.emote = null; return; }
  p.crouched = false;
  p.emote = { anim: spec.anim, until: spec.duration ? tick + Math.round(spec.duration * TICK_RATE) : 0 };
}

function onJump(state: ResortState, p: Player, tick: number): void {
  if (p.seat || busy(state, p)) return;
  p.jumpStart = tick;
  p.crouched = false;
  p.emote = null;
}

function onCrouch(state: ResortState, p: Player): void {
  if (p.seat || busy(state, p)) return;
  p.crouched = !p.crouched;
  p.emote = null;
}

function onSeat(state: ResortState, dispatcher: nkruntime.MatchDispatcher, p: Player, msg: any): void {
  if (!msg) return;
  if (msg.seat === null) return standUp(state, p);
  if (typeof msg.seat !== 'string' || msg.seat === p.seat || p.pair || p.jumpStart !== null || inResortPool(p.zone, p.x, p.z)) return;
  const seat = zoneGeometry(p.zone).seats.find((entry) => entry.id === msg.seat);
  if (!seat) return;
  const dx = seat.x - p.x;
  const dz = seat.z - p.z;
  if (dx * dx + dz * dz > SEAT_RADIUS * SEAT_RADIUS) return notice(dispatcher, p, 'Get a little closer to sit.', 'warn');
  const slot = p.zone + '/' + seat.id;
  const taken = state.seats[slot];
  if (taken !== undefined && taken !== p.id) return notice(dispatcher, p, 'Someone is already sitting there.', 'warn');
  standUp(state, p);
  unlink(state, dispatcher, p, 'let go of your hand.');
  state.seats[slot] = p.id;
  p.seat = seat.id;
  p.crouched = false;
  p.x = seat.x;
  p.z = seat.z;
  p.ry = seat.ry;
  p.emote = null;
  p.inputs = [];
  p.vx = p.vz = 0;
}

function onInvite(state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, p: Player, msg: any): void {
  if (!msg) return;
  const kind = msg.kind as PairKind;
  if (!PAIR_KINDS.includes(kind)) return;
  const target = byId(state, msg.target);
  if (!target || target.id === p.id || target.zone !== p.zone) return;
  if (restricted(p, target)) return notice(dispatcher, p, 'Interaction unavailable.', 'warn');
  if (kind === 'cuddle' && (!p.canCuddle || !target.canCuddle)) return notice(dispatcher,p,'Both players need to reload the game to use cuddling.','warn');
  if (busy(state, p)) return notice(dispatcher, p, 'Finish what you are doing first.', 'warn');
  if (distance(p, target) > INTERACT_RADIUS) return notice(dispatcher, p, `Move closer to ${target.name}.`, 'warn');
  // One outstanding request per sender.
  for (const k in state.invites) {
    const inv = state.invites[k];
    if (inv.from === p.id) {
      delete state.invites[k];
      const old = byId(state, inv.to);
      if (old) send(dispatcher, Op.InviteClosed, { inviteId: inv.id }, [old]);
    }
  }
  const invite: Invite = { id: state.nextInvite++, from: p.id, to: target.id, kind, expires: tick + INVITE_TIMEOUT_TICKS };
  state.invites[invite.id] = invite;
  const out: InviteMsg = { inviteId: invite.id, from: p.id, kind, expires: invite.expires };
  send(dispatcher, Op.Invite, out, [target]);
  notice(dispatcher, p, `Asked ${target.name}: ${PAIR_SPECS[kind].label.toLowerCase()}?`);
}

function startPair(state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, a: Player, b: Player, kind: PairKind): void {
  const spec = PAIR_SPECS[kind];
  const world = zoneGeometry(a.zone).collision;
  const pose = kind === 'holdhands' ? null : findPairPose(standingPosition(a), standingPosition(b), a.ry, spec.distance, world);
  const handhold = kind === 'holdhands' ? handholdFollower({ ...standingPosition(a), ry: a.ry }, standingPosition(b), 4, world) : undefined;
  if (!pose && !handhold) {
    notice(dispatcher, a, 'Move to open space and try again.', 'warn');
    notice(dispatcher, b, 'Move to open space and try again.', 'warn');
    return;
  }
  standUp(state, a);
  standUp(state, b);
  a.emote = b.emote = null;
  a.crouched = b.crouched = false;
  a.inputs = [];
  b.inputs = [];
  a.vx = a.vz = b.vx = b.vz = 0;
  if (handhold) {
    a.link = { partner: b.id, role: 'leader' };
    b.link = { partner: a.id, role: 'follower' };
    Object.assign(b, handhold, { ry: a.ry });
    a.lastMoveTick = b.lastMoveTick = -100;
    notice(dispatcher, a, `You are holding hands with ${b.name}. Press X to let go.`);
    notice(dispatcher, b, `${a.name} is leading. Press X to let go.`);
    return;
  }
  if (!pose) return;
  a.x = pose.first.x;
  a.z = pose.first.z;
  b.x = pose.second.x;
  b.z = pose.second.z;
  if (kind === 'cuddle') a.ry = b.ry = yawFromDir(pose.dx,pose.dz) + Math.PI/2;
  else { a.ry = yawFromDir(pose.dx, pose.dz); b.ry = yawFromDir(-pose.dx, -pose.dz); }
  const until = spec.duration ? tick + Math.round(spec.duration * TICK_RATE) : 0;
  a.pair = { partner: b.id, until, anim: spec.anim, initiator: true };
  b.pair = { partner: a.id, until, anim: spec.anim, initiator: false };
  if (kind === 'dance' || kind === 'cuddle') {
    // Reset the shared clock even when someone was already dancing solo.
    a.anim = b.anim = spec.anim;
    a.animStart = b.animStart = tick;
  }
}

function onInviteReply(state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, p: Player, msg: any): void {
  if (!msg || typeof msg.inviteId !== 'number' || typeof msg.accept !== 'boolean') return;
  const inv = state.invites[msg.inviteId];
  if (!inv || inv.to !== p.id || tick >= inv.expires) return;
  delete state.invites[msg.inviteId];
  const from = byId(state, inv.from);
  if (!from || from.zone !== p.zone) return notice(dispatcher, p, 'They left.', 'warn');
  if (restricted(from, p)) return notice(dispatcher, p, 'Interaction unavailable.', 'warn');
  if (!msg.accept) return notice(dispatcher, from, `${p.name} declined.`);
  if (distance(p, from) > INTERACT_RADIUS + 1) {
    notice(dispatcher, p, `You are too far from ${from.name}.`, 'warn');
    return notice(dispatcher, from, `${p.name} accepted, but you are too far apart.`, 'warn');
  }
  if (busy(state, p) || busy(state, from)) return notice(dispatcher, p, 'One of you is busy right now.', 'warn');
  startPair(state, dispatcher, tick, from, p, inv.kind);
}

function onRelease(state: ResortState, dispatcher: nkruntime.MatchDispatcher, p: Player): void {
  if(state.resortStaff)releaseStaff(state.resortStaff,{world:zoneGeometry('sol-resort').collision,players:Object.values(state.players)},p.id);
  if(state.characterGrab?.owner===p.id)releaseGrab(state,dispatcher);
  const solo = p.emote?.anim;
  if (solo === Anim.Dance || solo === Anim.Twerk || solo === Anim.BarDance || solo === Anim.PoleDance) p.emote = null;
  if (p.link) unlink(state, dispatcher, p, 'let go.');
  if (p.pair?.anim === Anim.Dance || p.pair?.anim === Anim.Cuddle) {
    const peer = byId(state, p.pair.partner);
    if (peer?.pair?.partner === p.id) peer.pair = null;
    p.pair = null;
  }
  for (const k in state.invites) {
    const inv = state.invites[k];
    if (inv.from !== p.id) continue;
    delete state.invites[k];
    const target = byId(state, inv.to);
    if (target) send(dispatcher, Op.InviteClosed, { inviteId: inv.id }, [target]);
  }
}

function resortStaffContext(state:ResortState,dispatcher:nkruntime.MatchDispatcher,tick:number) {
 return {tick,world:zoneGeometry('sol-resort').collision,players:Object.values(state.players),servingUntil:state.resortServingUntil??0,
  unavailable:(p:import('./resortStaff').StaffCustomer)=>{const q=p as Player;return busy(state,q)||!!q.seat||!!q.jumpStart||!!q.link||!!q.emote||!!q.refreshment||grabbed(state,q);},
  lotus:(p:import('./resortStaff').StaffCustomer)=>{const q=p as Player;if(!q.canImportedAnimations||Object.values(state.players).some(other=>other.zone==='sol-resort'&&!other.canImportedAnimations))return;return verifiedImportedPair(IMPORTED_ANIMATIONS,'standing-lotus-lagoon',importedAvatarTarget(q.appearance),'bartender-woman')?.pair;},
  displaced:!!state.characterPlacements?.['sol-resort:'+RESORT_BAR.bartenderId]||state.characterGrab?.target===RESORT_BAR.bartenderId,
  notice:(p:import('./resortStaff').StaffCustomer,text:string)=>notice(dispatcher,p as Player,text)};
}

// ---------------------------------------------------------------- simulation

function movePlayer(p: Player, dx: number, dz: number, run: boolean, tick: number, obstacles: readonly Box[], follower?: Player | null): void {
  const slow = p.crouched || inResortPool(p.zone, p.x, p.z);
  const world = zoneGeometry(p.zone).collision;
  const pair = follower ? stepHandhold(p, dx, dz, world, obstacles, follower) : null;
  const next = pair?.leader ?? stepLocomotion(p, dx, dz, run, world, obstacles, slow);
  p.x = next.x;
  p.z = next.z;
  p.ry = next.ry;
  p.vx = next.vx;
  p.vz = next.vz;
  if (inResortPool(p.zone, p.x, p.z)) {
    p.crouched = false;
    p.jumpStart = null;
  }
  p.run = !slow && p.vx * p.vx + p.vz * p.vz > (WALK_SPEED + 0.6) ** 2;
  if (p.vx * p.vx + p.vz * p.vz > 0.04) p.lastMoveTick = tick;
  if (follower && pair) {
    if (dist2(follower, pair.follower) > (.2 * TICK_DT) ** 2) follower.lastMoveTick = tick;
    Object.assign(follower, pair.follower, { ry: p.ry, run: false });
  }
}

function simulate(state: ResortState, dispatcher: nkruntime.MatchDispatcher, tick: number, list: Player[]): void {
  for (const p of list) {
    const obstacles = placedCharacterBoxes(p.zone, Object.values(state.characterPlacements ?? {}));
    const follower = p.link?.role === 'leader' ? byId(state, p.link.partner) : null;
    p.allowance = Math.min(p.allowance + 1, INPUT_ALLOWANCE_MAX);
    while (p.inputs.length && p.allowance >= 1) {
      const inp = p.inputs.shift() as InputMsg;
      p.allowance -= 1;
      p.seq = inp.s;
      p.lastInputTick = tick;
      if (grabbed(state,p) || p.pair || p.link?.role === 'follower') continue;
      const wantsMove = inp.x * inp.x + inp.z * inp.z >= 1e-6;
      if (p.seat) {
        if (wantsMove) standUp(state, p);
        continue;
      }
      if (wantsMove && p.emote?.anim !== 'point') p.emote = null;
      const run = inp.r === 1 && p.link?.role !== 'leader';
      movePlayer(p, inp.x, inp.z, run, tick, obstacles, follower);
    }
    if (tick - p.lastInputTick > 3 && (p.vx || p.vz)) movePlayer(p, 0, 0, false, tick, obstacles, follower);
    if (follower && (inResortPool(p.zone, p.x, p.z) || inResortPool(follower.zone, follower.x, follower.z))) {
      unlink(state, dispatcher, p, 'let go to swim.');
    }
  }

  for (const p of list) {
    stepRefreshment(p,tick);
    if (p.jumpStart !== null && tick - p.jumpStart >= JUMP_TICKS) p.jumpStart = null;
    if (p.pair?.until && tick >= p.pair.until) p.pair = null;
    if (p.emote && p.emote.until && tick >= p.emote.until) p.emote = null;
    let anim: AnimId = Anim.Idle;
    if (p.seat) anim = Anim.Sit;
    else if (p.pair) anim = p.pair.anim;
    else if (tick - p.lastMoveTick <= 2) anim = p.run ? Anim.Run : Anim.Walk;
    else if (p.emote && p.emote.anim !== 'point') anim = p.emote.anim;
    if (anim !== p.anim) {
      p.anim = anim;
      p.animStart = tick;
    }
  }

  for (const k in state.invites) {
    const inv = state.invites[k];
    if (tick < inv.expires) continue;
    delete state.invites[k];
    const to = byId(state, inv.to);
    const from = byId(state, inv.from);
    if (to) send(dispatcher, Op.InviteClosed, { inviteId: inv.id }, [to]);
    if (from && to) notice(dispatcher, from, `No answer from ${to.name}.`);
  }
}

function snapshot(state: ResortState, tick: number, zone: ZoneId, players: Player[], onlinePlayers: number): SnapshotMsg {
  const p: SnapPlayer[] = [];
  const v: NonNullable<SnapshotMsg['v']> = {};
  for (const pl of players) {
    let flags = 0;
    if (grabbed(state,pl) || pl.seat || pl.pair || pl.link?.role === 'follower') flags |= Flag.Locked;
    if(pl.pair?.partner===RESORT_BAR.bartenderId&&state.resortStaff?.task?.kind==='holdhands')flags|=Flag.HoldLeader;
    if (pl.link) flags |= pl.link.role === 'leader' ? Flag.HoldLeader : Flag.HoldFollower;
    if (pl.emote?.anim === 'point') flags |= Flag.Pointing;
    if (pl.anim === Anim.BlowKiss) flags |= Flag.BlowKiss;
    if (pl.pair?.anim === Anim.Dance) flags |= Flag.PartnerDance;
    if (pl.pair?.anim === Anim.Cuddle) flags |= Flag.Cuddling | (pl.pair.initiator ? Flag.CuddleInitiator : 0);
    if (pl.crouched) flags |= Flag.Crouched;
    if (inResortPool(pl.zone, pl.x, pl.z)) flags |= Flag.Swimming;
    if (pl.anim === Anim.Twerk) flags |= Flag.Twerk;
    if (pl.anim === Anim.BarDance) flags |= Flag.BarDance;
    if (pl.anim === Anim.PoleDance) flags |= Flag.PoleDance;
    const partner = pl.pair ? pl.pair.partner : pl.link ? pl.link.partner : -1;
    const anim = pl.anim === Anim.Cuddle ? Anim.Hug : pl.anim === Anim.BlowKiss ? Anim.Idle
      : pl.anim === Anim.Twerk || pl.anim === Anim.BarDance || pl.anim === Anim.PoleDance ? Anim.Dance : pl.anim;
    const entry: SnapPlayer = [pl.id, pl.x, pl.z, Math.round(pl.ry * 1000) / 1000, anim, flags, pl.seq, partner, pl.animStart];
    if (pl.jumpStart !== null) entry[9] = pl.jumpStart;
    p.push(entry);
    if (pl.vx || pl.vz) v[pl.id] = [pl.vx, pl.vz];
  }
  return { t: tick, p, onlinePlayers,
    resortTV: state.resortTV,
    resortBar: { held: Object.fromEntries(players.filter(pl => pl.refreshment).map(pl => [pl.id, pl.refreshment!])), servingUntil: state.resortServingUntil ?? 0, staff: staffSnapshot(state.resortStaff) },
    adminGrab: { placements: Object.values(state.characterPlacements ?? {}).filter(n => n.zone === zone), grab: state.characterGrab?.zone === zone ? state.characterGrab : null },
    v };
}

// ---------------------------------------------------------------- match handlers

function refreshWorldConditions(state: ResortState, logger: nkruntime.Logger, nk: nkruntime.Nakama, dispatcher?: nkruntime.MatchDispatcher) {
  try {
    const conditions = readWorldConditions(nk);
    if (conditions.revision <= state.conditions.revision) return;
    state.conditions = conditions;
    if (dispatcher) send(dispatcher, Op.WorldConditions, conditions, null);
  } catch (_e) {
    logger.warn('Could not load world conditions.');
  }
}

function resortInit(_ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, _params: { [key: string]: string }) {
  const state: ResortState = {
    resortTV: emptyVillaTV(),
    conditions: DEFAULT_WORLD_CONDITIONS,
    players: {},
    ids: {},
    pending: {},
    invites: {},
    nearbyChat: [],
    seats: {},
    nextId: 1,
    nextInvite: 1,
    emptyTicks: 0,
    voiceEpochs: {},
    stats: { windowStart: 0, ticks: 0, sumMs: 0, maxMs: 0, msgMs: 0, simMs: 0, sendMs: 0, lastStarted: 0, maxGapMs: 0, maxCheckpointMs: 0, checkpointWrites: 0, checkpointSkips: 0, last: null },
  };
  refreshWorldConditions(state, logger, nk);
  logger.info('resort instance created');
  return { state, tickRate: TICK_RATE, label: label(state) };
}

function resortJoinAttempt(
  _ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _dispatcher: nkruntime.MatchDispatcher,
  _tick: number,
  state: ResortState,
  presence: nkruntime.Presence,
  metadata: { [key: string]: any },
) {
  if (metadata?.resortLayout !== RESORT_LAYOUT_VERSION) {
    return { state, accept: false, rejectMessage: 'The resort layout changed. Reload the game.' };
  }
  let occupied = 0;
  for (const sid in state.players) if (state.players[sid].userId !== presence.userId) occupied++;
  for (const _sid in state.pending) occupied++;
  if (occupied >= MAX_PLAYERS_PER_INSTANCE) return { state, accept: false, rejectMessage: 'This instance is full.' };

  let name = presence.username;
  let appearance: Appearance | null = null;
  let needsCreator = false;
  let pos: { x: number; z: number } = SOL_RESORT.inside;
  let ry: number = SOL_RESORT.inside.ry;
  try {
    const users = nk.usersGetId([presence.userId]);
    if (users.length && users[0].displayName) name = users[0].displayName;
    const objs = nk.storageRead([
      { collection: COLLECTION_PROFILE, key: 'appearance', userId: presence.userId },
      { collection: COLLECTION_STATE, key: 'position', userId: presence.userId },
    ]);
    for (const o of objs) {
      if (o.collection === COLLECTION_PROFILE) appearance = validateAppearance(o.value, true);
      if (o.collection === COLLECTION_STATE && o.value.zone === SOL_RESORT.zone && Number.isFinite(o.value.x) && Number.isFinite(o.value.z)) {
        const r = resolveCircle(o.value.x, o.value.z, PLAYER_RADIUS, zoneGeometry(SOL_RESORT.zone).collision);
        pos = { x: round4(r.x), z: round4(r.z) };
        ry = Number.isFinite(o.value.ry) ? o.value.ry : ry;
      }
    }
    if (!appearance) {
      needsCreator = true;
      appearance = randomAppearance();
      nk.storageWrite([
        {
          collection: COLLECTION_PROFILE,
          key: 'appearance',
          userId: presence.userId,
          value: appearance as unknown as { [key: string]: any },
          permissionRead: 2 as nkruntime.ReadPermissionValues,
          permissionWrite: 0 as nkruntime.WritePermissionValues,
        },
      ]);
    }
  } catch (e) {
    logger.warn('profile load failed for %s: %v', presence.userId, e);
    appearance = appearance || randomAppearance();
  }
  state.pending[presence.sessionId] = { name, needsCreator, canCuddle: metadata?.pairedActions === 'cuddle-v1', canImportedAnimations: metadata?.importedAnimations === IMPORTED_ANIMATION_CAPABILITY, appearance: appearance as Appearance, x: pos.x, z: pos.z, ry };
  return { state, accept: true };
}

function resortJoin(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: ResortState,
  presences: nkruntime.Presence[],
) {
  refreshWorldConditions(state, logger, nk, dispatcher);
  for (const presence of presences) {
    const pending = state.pending[presence.sessionId];
    delete state.pending[presence.sessionId];
    if (!pending) continue;
    let blocks: string[];
    try { blocks = loadBlockIds(nk, presence.userId); }
    catch (_e) {
      logger.warn('Could not load player blocks on join.');
      dispatcher.matchKick([presence]);
      continue;
    }
    // The same account joining again (another tab) replaces the old session.
    for (const sid in state.players) {
      const old = state.players[sid];
      if (old.userId !== presence.userId) continue;
      if (old.seat) standUp(state, old);
      pending.x = old.x;
      pending.z = old.z;
      pending.ry = old.ry;
      removePlayer(state, dispatcher, old);
      dispatcher.matchKick([old.presence]);
    }
    const p: Player = {
      id: state.nextId++,
      zone: SOL_RESORT.zone,
      revision: 0,
      lastLifeTick: -100,
      nextCheckpointTick: tick + SAVE_EVERY_TICKS + state.nextId % TICK_RATE,
      userId: presence.userId,
      sessionId: presence.sessionId,
      name: pending.name,
      presence,
      appearance: pending.appearance,
      canCuddle: pending.canCuddle === true,
      canImportedAnimations: pending.canImportedAnimations === true,
      x: pending.x,
      z: pending.z,
      ry: pending.ry,
      anim: Anim.Idle,
      animStart: tick,
      lastMoveTick: -100,
      lastInputTick: -100,
      vx: 0,
      vz: 0,
      run: false,
      crouched: false,
      seq: 0,
      inputs: [],
      allowance: INPUT_ALLOWANCE_MAX,
      seat: null,
      jumpStart: null,
      emote: null,
      pair: null,
      link: null,
      lastChatTick: -100,
      blocks,
    };
    let life: PlayerLife | null = null;
    try { life = readLife(nk, p.userId).life; }
    catch (_e) { logger.warn('Could not load life and cash on join.'); }
    if (life) p.life = life;
    // Nakama exports values assigned into its reflected state maps. Complete the
    // local object before insertion so later local writes cannot be lost.
    state.players[presence.sessionId] = p;
    state.ids[p.id] = presence.sessionId;
    publishSocialPresence(nk, p.userId, ctx.matchId || '', {zone:p.zone});
    send(dispatcher, Op.Welcome, { id: p.id, needsCreator: pending.needsCreator, residents: true, zone: p.zone, life,
      canManageWorld: managesWorld(ctx, p.userId), conditions: state.conditions }, [p]);
    const present = zonePlayers(state, p.zone);
    send(dispatcher, Op.Roster, present.map(meta), [p]);
    const others = present.filter((peer) => peer !== p);
    if (others.length) send(dispatcher, Op.Join, meta(p), others);
    logger.info('%s joined (%d players)', p.name, count(state));
  }
  sendBlocks(state, dispatcher);
  state.emptyTicks = 0;
  dispatcher.matchLabelUpdate(label(state));
  return { state };
}

function removePlayer(state: ResortState, dispatcher: nkruntime.MatchDispatcher, p: Player): void {
  if(state.characterGrab?.owner===p.id||state.characterGrab?.target===p.id)releaseGrab(state,dispatcher);
  if (p.seat) delete state.seats[p.zone + '/' + p.seat];
  unlink(state, dispatcher, p, 'left.');
  if (p.pair) {
    const other = byId(state, p.pair.partner);
    if (other) other.pair = null;
  }
  closeInvitesOf(state, dispatcher, p);
  delete state.players[p.sessionId];
  delete state.ids[p.id];
  const rest = zonePlayers(state, p.zone);
  if (rest.length) send(dispatcher, Op.Leave, { id: p.id }, rest);
  rotateVoice(state, dispatcher, p.zone);
}

function resortLeave(
  _ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  _tick: number,
  state: ResortState,
  presences: nkruntime.Presence[],
) {
  for (const presence of presences) {
    delete state.pending[presence.sessionId];
    const p = state.players[presence.sessionId];
    if (!p) continue;
    if (p.seat) standUp(state, p);
    savePositions(nk, logger, [p]);
    removeSocialPresence(nk, p.userId, _ctx.matchId || '');
    removePlayer(state, dispatcher, p);
    logger.info('%s left (%d players)', p.name, count(state));
  }
  dispatcher.matchLabelUpdate(label(state));
  return { state };
}

function resortLoop(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: ResortState,
  messages: nkruntime.MatchMessage[],
) {
  const started = Date.now();
  if (ctx.matchId && tick % TICK_RATE === 0) for (const p of Object.values(state.players)) publishSocialPresence(nk, p.userId, ctx.matchId || '', {zone:p.zone});
  if (tick % (15 * TICK_RATE) === 0) refreshWorldConditions(state, logger, nk, dispatcher);

  for (const m of messages) {
    const p = state.players[m.sender.sessionId];
    if (!p) continue;
    const msg = parse(nk, m.data);
    // One player's malformed message must never stop the match for everyone: a throw here ends the instance.
    try {
    switch (m.opCode) {
      case Op.Input:
        onInput(p, msg);
        if ((p.pair?.anim === Anim.Cuddle || p.pair?.partner===RESORT_BAR.bartenderId) && p.inputs.some(input=>input.x*input.x+input.z*input.z>1e-6)) onRelease(state,dispatcher,p);
        break;
      case Op.Chat:
        onChat(state, dispatcher, tick, p, msg);
        break;
      case Op.Emote:
        onEmote(nk, state, dispatcher, tick, p, msg);
        break;
      case Op.ResortTV: {
        const control = parseTVControl(msg);
        if (!control || !atResortTV(p.zone,p.x,p.z)) { notice(dispatcher,p,'Walk into the Members lounge to use its TV remote.','warn'); break; }
        if (tick - (p.lastResortTVTick ?? -100) < TICK_RATE / 2) break;
        const next = changeVillaTV(state.resortTV,control,tick);
        if (!next) { notice(dispatcher,p,'TV changed. Try the control again.','warn'); break; }
        p.lastResortTVTick = tick;
        state.resortTV = next;
        break;
      }
      case Op.ResortBar:
        if(msg?.action==='interact'){
          const staff=state.resortStaff??=createResortStaff();
          if(requestStaffInteraction(staff,resortStaffContext(state,dispatcher,tick),p,msg.kind))send(dispatcher,Op.ResidentTalk,{id:RESORT_BAR.bartenderId,voice:'meet',text:BAR_VOICES.meet},[p]);
          break;
        }
        handleResortBar({tick,customer:p,players:Object.values(state.players),
          blocked:(a,b)=>restricted(a as Player,b as Player),
          unavailable:a=>{const q=a as Player;return busy(state,q)||!!q.jumpStart||inResortPool(q.zone,q.x,q.z)||!!q.link||!!q.emote;},
          purchase:price=>{try{const {life,version}=readLife(nk,p.userId);if(life.cash<price){notice(dispatcher,p,'You need $'+price+' in game cash.','warn');return false;}
            const next={...life,cash:life.cash-price};nk.storageWrite([{...lifeKey(p.userId),value:next,version,permissionRead:1,permissionWrite:0}]);p.life=next;send(dispatcher,Op.LifeChanged,next,[p]);return true;
          }catch{notice(dispatcher,p,'Could not complete your order. Your drink has not been served.','warn');return false;}},
          staffBusy:()=>staffAway(state.resortStaff)||!!state.characterPlacements?.['sol-resort:'+RESORT_BAR.bartenderId]||state.characterGrab?.target===RESORT_BAR.bartenderId,
          speak:line=>send(dispatcher,Op.ResidentTalk,{id:RESORT_BAR.bartenderId,voice:line,text:BAR_VOICES[line]},[p]),
          notice:(a,text)=>notice(dispatcher,a as Player,text),serving:()=>{if((state.resortServingUntil??0)<=tick)state.resortServingUntil=tick+3*TICK_RATE;}
        },msg);break;
      case Op.Seat:
        onSeat(state, dispatcher, p, msg);
        break;
      case Op.AdminGrab:
        onAdminGrab(ctx,state,dispatcher,tick,p,msg);
        break;
      case Op.Jump:
        onJump(state, p, tick);
        break;
      case Op.Crouch:
        onCrouch(state, p);
        break;
      case Op.ResidentTalk:
        onResidentTalk(state, dispatcher, p, msg);
        break;
      case Op.Invite:
        onInvite(state, dispatcher, tick, p, msg);
        break;
      case Op.InviteReply:
        onInviteReply(state, dispatcher, tick, p, msg);
        break;
      case Op.Release:
        onRelease(state, dispatcher, p);
        break;
    }
    } catch (error) {
      logger.warn('Ignored a bad message (op %d) from %s: %s', m.opCode, p.userId, String((error as Error)?.message ?? error));
    }
  }

  const afterMessages = Date.now();
  const players = Object.values(state.players);
  if(state.resortStaff)stepResortStaff(state.resortStaff,resortStaffContext(state,dispatcher,tick));
  simulate(state, dispatcher, tick, players);
  stepGrab(state,dispatcher);
  const afterSim = Date.now();

  const n = players.length;
  if (n > 0) {
    const groups: Partial<Record<ZoneId, Player[]>> = {};
    for (const player of players) (groups[player.zone] ??= []).push(player);
    for (const key in groups) {
      const zone = key as ZoneId;
      const players = groups[zone]!;
      send(dispatcher, Op.Snapshot, snapshot(state, tick, zone, players, n), players);
    }
    state.emptyTicks = 0;
  } else if (++state.emptyTicks > EMPTY_INSTANCE_TICKS) {
    logger.info('closing empty resort instance');
    return null;
  }

  const afterSend = Date.now();
  const st = state.stats;
  // A periodic write blocks the match loop, so save at most one player per tick.
  // Explicit saves on leave and shutdown still run immediately.
  for (const player of players) {
    if (tick < player.nextCheckpointTick) continue;
    const saved = player.savedPosition;
    if (saved && saved.x === player.x && saved.z === player.z && saved.ry === player.ry) {
      player.nextCheckpointTick = tick + SAVE_EVERY_TICKS;
      st.checkpointSkips++;
      continue;
    }
    player.nextCheckpointTick = tick + SAVE_EVERY_TICKS;
    st.checkpointWrites++;
    savePositions(nk, logger, [player]);
    break;
  }

  const done = Date.now();
  if (st.lastStarted) st.maxGapMs = Math.max(st.maxGapMs, started - st.lastStarted);
  st.lastStarted = started;
  st.maxCheckpointMs = Math.max(st.maxCheckpointMs, done - afterSend);
  const ms = done - started;
  st.ticks++;
  st.sumMs += ms;
  st.msgMs += afterMessages - started;
  st.simMs += afterSim - afterMessages;
  st.sendMs += afterSend - afterSim;
  if (ms > st.maxMs) st.maxMs = ms;
  if (tick - st.windowStart >= STATS_WINDOW_TICKS) {
    const avg = (v: number) => Math.round((v / st.ticks) * 100) / 100;
    st.last = { avgMs: avg(st.sumMs), maxMs: st.maxMs, msgMs: avg(st.msgMs), simMs: avg(st.simMs), sendMs: avg(st.sendMs), players: n, ticks: st.ticks, maxGapMs: st.maxGapMs, maxCheckpointMs: st.maxCheckpointMs,
      checkpointWrites: st.checkpointWrites, checkpointSkips: st.checkpointSkips };
    if (n > 0) logger.info('tick stats: avg %v ms (messages %v, sim %v, send %v), max %v ms, %d players, start gap %v ms, checkpoint %v ms (writes %d, skipped %d)',
      st.last.avgMs, st.last.msgMs, st.last.simMs, st.last.sendMs, st.last.maxMs, n, st.maxGapMs, st.maxCheckpointMs, st.checkpointWrites, st.checkpointSkips);
    st.windowStart = tick;
    st.ticks = 0;
    st.sumMs = 0;
    st.maxMs = 0;
    st.msgMs = 0;
    st.simMs = 0;
    st.sendMs = 0;
    st.maxGapMs = 0;
    st.maxCheckpointMs = 0;
    st.checkpointWrites = 0;
    st.checkpointSkips = 0;
  }
  return { state };
}

function resortTerminate(
  _ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  _dispatcher: nkruntime.MatchDispatcher,
  _tick: number,
  state: ResortState,
  _graceSeconds: number,
) {
  const all: Player[] = [];
  for (const sid in state.players) all.push(state.players[sid]);
  savePositions(nk, logger, all);
  for (const p of all) removeSocialPresence(nk, p.userId, _ctx.matchId || '');
  return { state };
}

function resortSignal(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: ResortState,
  data: string,
) {
  let req: any = null;
  try {
    req = JSON.parse(data);
  } catch (_e) {
    return { state, data: '{}' };
  }
  if (req?.type === 'world_conditions') {
    refreshWorldConditions(state, logger, nk, dispatcher);
    return { state, data: '{}' };
  }
  if (req?.type === 'social_presence') {
    const player = Object.values(state.players).find(p => p.userId === req.userId);
    return { state, data: JSON.stringify({ member: Boolean(player), zone: player?.zone }) };
  }
  if (req && req.type === 'member') {
    const player = Object.values(state.players).find((p) => p.userId === req.userId);
    const room = player ? voiceRoom(ctx.matchId || '', state, player.zone) : undefined;
    return { state, data: JSON.stringify({ member: Boolean(player), room }) };
  }
  if (req && req.type === 'refresh_blocks') {
    let changed = false;
    for (const sid in state.players) {
      const p = state.players[sid];
      if (p.userId !== req.userId) continue;
      p.blocks = loadBlockIds(nk, p.userId);
      enforceBlocks(state, dispatcher, p);
      changed = true;
    }
    if (changed) sendBlocks(state, dispatcher);
    return { state, data: '{}' };
  }
  if (req && req.type === 'appearance') {
    const appearance = validateAppearance(req.appearance);
    const player = Object.keys(state.players).map((sid) => state.players[sid]).find((p) => p.userId === req.userId);
    if (!player || !appearance) return { state, data: JSON.stringify({ ok: false, error: 'Invalid appearance update.' }) };
    try {
      const key = { collection: COLLECTION_PROFILE, key: 'appearance', userId: player.userId };
      const previous = nk.storageRead([key])[0];
      const now = Date.now();
      if (previous && now - Number(previous.value.updatedAt || 0) < 3000) {
        return { state, data: JSON.stringify({ ok: false, error: 'Wait a moment before saving again.' }) };
      }
      nk.storageWrite([{
        ...key, version: previous?.version || '*', value: { ...appearance, updatedAt: now },
        permissionRead: 2, permissionWrite: 0,
      }]);
      if (state.resortStaff?.task?.customer===player.id) onRelease(state,dispatcher,player);
      player.appearance = appearance;
      send(dispatcher, Op.AppearanceChanged, { id: player.id, appearance }, zonePlayers(state, player.zone));
      return { state, data: JSON.stringify({ ok: true }) };
    } catch (_e) {
      logger.warn('Could not save player appearance.');
      return { state, data: JSON.stringify({ ok: false, error: 'Could not save your appearance. Try again.' }) };
    }
  }
  if (req && req.type === 'report') {
    const report = parseReport(req);
    const all = Object.keys(state.players).map((sid) => state.players[sid]);
    if (!report || req.userId === report.targetId ||
       !all.some((p) => p.userId === req.userId) ||
       !all.some((p) => p.userId === report.targetId)) {
      return { state, data: JSON.stringify({ ok: false, error: 'Player is unavailable.' }) };
    }
    try {
      const ok = saveReport(nk, ctx.matchId || '', req.userId, report.targetId, report.reason, report.note, state.nearbyChat);
      return { state, data: JSON.stringify(ok ? { ok: true } : { ok: false, error: 'Please wait before sending another report.' }) };
    } catch (_e) {
      logger.warn('Could not write moderation report.');
      return { state, data: JSON.stringify({ ok: false, error: 'Could not save the report. Try again shortly.' }) };
    }
  }
  if (req && req.type === 'stats') {
    return { state, data: JSON.stringify({ players: count(state), stats: state.stats.last }) };
  }
  return { state, data: '{}' };
}

export { resortInit, resortJoinAttempt, resortJoin, resortLeave, resortLoop, resortTerminate, resortSignal };
