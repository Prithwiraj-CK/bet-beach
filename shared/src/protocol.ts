import type { ZoneId } from './zones';
import type { Appearance } from './appearance';

/** Match data op-codes. Payloads are JSON strings. Numbers are fixed: gaps are retired codes. */
export const Op = {
  /** C→S `InputMsg` (only sent on ticks with movement input). */
  Input: 1,
  /** S→C `SnapshotMsg`, every tick. */
  Snapshot: 2,
  /** S→C `PlayerMeta[]` — the full roster, sent to a player when they join. */
  Roster: 3,
  /** S→C `PlayerMeta` — someone joined. */
  Join: 4,
  /** S→C `{ id }` — someone left. */
  Leave: 5,
  /** C→S `{ text }`; S→C `{ id, text }`. */
  Chat: 6,
  /** C→S `{ emote }`. */
  Emote: 7,
  /** C→S `{ seat: string | null }` (null = stand up). */
  Seat: 8,
  /** C→S `{ target, kind }`; S→C (to target) `InviteMsg`. */
  Invite: 9,
  /** C→S `{ inviteId, accept }`. */
  InviteReply: 10,
  /** S→C `{ text, tone }` — feedback such as "Maya declined". */
  Notice: 11,
  /** C→S `{}` — let go of hands / cancel your pending request. */
  Release: 12,
  /** S→C `{ id }` — tells a client its own player id. */
  Welcome: 13,
  /** S→C `{ inviteId }` — an invite you received was withdrawn or expired. */
  InviteClosed: 14,
  /** S→C own block IDs and effective restrictions for players in this match. */
  Blocks: 15,
  /** S→C a live appearance change for a player. */
  AppearanceChanged: 16,
  /** C→S `{}` — request a jump. */
  Jump: 17,
  /** C→S ResidentRequest; S→C ResidentReply, delivered only to the requester. */
  ResidentTalk: 18,
  /** S→C `ZoneChanged` — the server placed you back at the entrance; reset prediction. */
  ZoneChanged: 22,
  VoiceRoomChanged: 23,
  /** S→C updated life and cash, sent to their owner only. */
  LifeChanged: 26,
  /** C→S `{}` — toggle crouch on foot. */
  Crouch: 30,
  /** S→C the owner’s published time and weather. */
  WorldConditions: 31,
  /** S→C `{ revision }` — the server moved you (admin placement); reset prediction. */
  AdminTeleport: 34,
  /** Owner-only grab/release of a nearby character. Server validates identity and placement. */
  AdminGrab: 37,
  /** C→S ResortBarRequest; carried refreshments are visible in resort snapshots. */
  ResortBar: 39,
  /** C→S TVControl for the public lounge. */
  ResortTV: 40,
} as const;

/** Animation states carried in snapshots. */
export const Anim = {
  Idle: 0,
  Walk: 1,
  Run: 2,
  Sit: 3,
  Wave: 4,
  Dance: 5,
  Clap: 6,
  Handshake: 7,
  HighFive: 8,
  Hug: 9,
  /** Rendered from the optional jump start tick in a snapshot. */
  Jump: 10,
  Smoke: 13,
  /** Selected from the snapshot flag so older clients still receive a valid animation. */
  BlowKiss: 14,
  /** Client poses selected from the crouch flag. */
  Crouch: 15,
  CrouchWalk: 16,
  Swim: 17,
  TreadWater: 18,
  Drink: 19,
  Twerk: 20,
  BarDance: 21,
  PoleDance: 22,
  ServeDrink: 23,
  Cuddle: 24,
  CuddlePeer: 25,
} as const;
export type AnimId = (typeof Anim)[keyof typeof Anim];

/** Snapshot flag bits. */
export const Flag = {
  /** Server controls this player's position (seated, paired animation, being led). Clients must not predict. */
  Locked: 1,
  /** Holding hands as the leader (right hand out). */
  HoldLeader: 2,
  /** Holding hands as the follower (left hand out). */
  HoldFollower: 4,
  /** Pointing with the right arm over the current movement animation. */
  Pointing: 8,
  BlowKiss: 16,
  PartnerDance: 32,
  Crouched: 64,
  Swimming: 128,
  Drinking: 256,
  Twerk: 512,
  BarDance: 1024,
  PoleDance: 2048,
  Cuddling: 4096,
  CuddleInitiator: 8192,
} as const;

export const SOLO_EMOTES = ['wave', 'dance', 'clap', 'smoke', 'point', 'blowKiss', 'twerk', 'barDance'] as const;
export type SoloEmote = (typeof SOLO_EMOTES)[number];

export const PAIR_KINDS = ['handshake', 'highfive', 'hug', 'cuddle', 'holdhands', 'dance'] as const;
export type PairKind = (typeof PAIR_KINDS)[number];

export interface PairSpec {
  label: string;
  /** Distance between the two players' centres while it plays. */
  distance: number;
  /** Seconds the paired animation lasts (0 = until released). */
  duration: number;
  anim: AnimId;
}

export const PAIR_SPECS: Record<PairKind, PairSpec> = {
  handshake: { label: 'Shake hands', distance: 0.66, duration: 2.6, anim: Anim.Handshake },
  highfive: { label: 'High-five', distance: 0.70, duration: 1.6, anim: Anim.HighFive },
  hug: { label: 'Hug', distance: 0.44, duration: 3.4, anim: Anim.Hug },
  cuddle: { label: 'Cuddle', distance: 0.44, duration: 0, anim: Anim.Cuddle },
  holdhands: { label: 'Hold hands', distance: 0.68, duration: 0, anim: Anim.Walk },
  dance: { label: 'Dance together', distance: 1.7, duration: 18.6, anim: Anim.Dance },
};

export const SOLO_SPECS: Record<Exclude<SoloEmote, 'point'>, { anim: AnimId; duration: number }> = {
  twerk: { anim: Anim.Twerk, duration: 0 },
  barDance: { anim: Anim.BarDance, duration: 0 },
  wave: { anim: Anim.Wave, duration: 2.4 },
  clap: { anim: Anim.Clap, duration: 3 },
  dance: { anim: Anim.Dance, duration: 0 }, // until you move
  smoke: { anim: Anim.Smoke, duration: 10 },
  blowKiss: { anim: Anim.BlowKiss, duration: 3 },
};

export interface InputMsg {
  /** Sequence number, increasing by one per input. */
  s: number;
  /** Desired world-space direction (length ≤ 1). */
  x: number;
  z: number;
  /** 1 = run. */
  r: 0 | 1;
  /** Invalidates queued movement from the previous zone. */
  revision?: number;
}

/**
 * One player in a snapshot:
 * [id, x, z, ry, anim, flags, lastSeq, partnerId (-1 if none), animStartTick, jumpStartTick?]
 */
export type SnapPlayer = [number, number, number, number, AnimId, number, number, number, number, number?];

export interface SnapshotMsg {
  resortBar?: import('./resortBar').ResortBarSnapshot;
  resortTV?: import('./villaTV').VillaTVState;
  /** Connected human players in this server instance; NPCs excluded. */
  onlinePlayers?: number;
  adminGrab?: import('./adminGrab').AdminGrabState;
  t: number;
  p: SnapPlayer[];
  /** Planar velocities keyed by moving player id. Stationary players are omitted. */
  v?: Record<number, [vx: number, vz: number]>;
}

export interface PlayerMeta {
  /** True only after the joining client advertises the labelled cuddle request. */
  canCuddle?: boolean;
  /** Account username, distinct from the optional display name. */
  username?: string;
  id: number;
  userId: string;
  name: string;
  appearance: Appearance;
}

export interface InviteMsg {
  inviteId: number;
  from: number;
  kind: PairKind;
  /** Server tick after which the invite expires. */
  expires: number;
}

export interface NoticeMsg {
  text: string;
  tone: 'info' | 'warn';
}

/** Payload of the `find_instance` RPC response. */
export interface FindInstanceResult {
  matchId: string;
  worldVersion?: string;
}

/** Payload of the `voice_token` RPC response. */
export interface VoiceTokenResult {
  url: string;
  token: string;
  room: string;
}

export interface BlockState {
  own: string[];
  restricted: string[];
}

export const REPORT_REASONS = ['harassment', 'spam', 'inappropriate_name', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface ResidentRequest {
  id: number;
  action?: 'animation-failed';
  pairId?: string;
}

export interface ResidentReply {
  voice?: import('./resortBar').BarVoice;
  id: number;
  text: string;
}

export interface ZoneChanged {
  zone: ZoneId;
  revision: number;
}


