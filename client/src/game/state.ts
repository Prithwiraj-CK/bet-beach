/**
 * Per-frame game state. Kept outside React so 60 fps updates never cause re-renders;
 * UI-facing state lives in store.ts.
 */
import type { AnimId, CollisionWorld, InputMsg, SnapPlayer } from '@afterlife/shared';
import { Anim, Flag, TICK_RATE, handholdPosition, moveLevel } from '@afterlife/shared';
import type { Rig } from './avatar/rig';

export interface Sample {
  /** Place on the drawing timeline, ms on the performance.now() clock (see snapshotClock). */
  t: number;
  x: number;
  z: number;
  ry: number;
  level: number;
}

export interface RemoteState {
  id: number;
  buffer: Sample[];
  anim: AnimId;
  animStart: number;
  jumpStart?: number;
  flags: number;
  partner: number;
  /** Interpolated render position, written each frame by the renderer. */
  rx: number;
  rz: number;
  rry: number;
  rlevel: number;
}

export const INTERP_DELAY_MS = 100;

export const local = {
  /** Predicted simulation position (fixed 20 Hz). */
  x: 0,
  z: 0,
  vx: 0,
  vz: 0,
  level: 0,
  plevel: 0,
  rlevel: 0,
  /** Previous simulation position, for render interpolation between ticks. */
  px: 0,
  pz: 0,
  ry: 0,
  pry: 0,
  seq: 0,
  pending: [] as InputMsg[],
  last: null as SnapPlayer | null,
  /** True when locally moving this tick (drives the walk/run animation without waiting for the server). */
  moving: false,
  running: false,
  accumulator: 0,
  spawned: false,
  /** Server corrections to the prediction not yet taken up by the renderer. */
  cx: 0,
  cz: 0,
  /** Smoothed render position. */
  rx: 0,
  rz: 0,
  rry: 0,
  viewYaw: Math.PI,
};

export const remotes = new Map<number, RemoteState>();
let heldFollower: RemoteState | undefined;
let releasedFollower: { remote: RemoteState; x: number; z: number; at: number } | undefined;

export function sampleRemotePoses(now: number): void {
  const t = now - INTERP_DELAY_MS;
  const linkedId = (local.last?.[5] ?? 0) & Flag.HoldLeader ? local.last?.[7] : undefined;
  for (const remote of remotes.values()) {
    const samples = remote.buffer;
    if (!samples.length) continue;
    let index = samples.length - 1;
    while (index > 0 && samples[index - 1].t > t) index--;
    const b = samples[index];
    const a = samples[Math.max(0, index - 1)];
    const blend = Math.max(0, Math.min(1, (t - a.t) / Math.max(1, b.t - a.t)));
    const turn = b.ry - a.ry;
    const x = a.x + (b.x - a.x) * blend;
    const z = a.z + (b.z - a.z) * blend;
    if (remote === heldFollower && (linkedId !== remote.id || !(remote.flags & Flag.HoldFollower))) {
      releasedFollower = { remote, x: remote.rx - x, z: remote.rz - z, at: now };
      heldFollower = undefined;
    }
    const release = releasedFollower?.remote === remote ? releasedFollower : undefined;
    const remaining = release ? Math.max(0, 1 - (now - release.at) / 150) : 0;
    remote.rx = x + (release?.x ?? 0) * remaining;
    remote.rz = z + (release?.z ?? 0) * remaining;
    if (release && !remaining) releasedFollower = undefined;
    remote.rlevel = a.level + (b.level - a.level) * blend;
    remote.rry = a.ry + Math.atan2(Math.sin(turn), Math.cos(turn)) * blend;
  }
}

/** Display the connected players on the leader's timeline, including local prediction. */
export function alignLocalHandhold(world: CollisionWorld): void {
  const self = local.last;
  if (!self || !(self[5] & (Flag.HoldLeader | Flag.HoldFollower))) return;
  const partner = remotes.get(self[7]);
  const leading = Boolean(self[5] & Flag.HoldLeader);
  if (!partner || partner.partner !== self[0] || !(partner.flags & (leading ? Flag.HoldFollower : Flag.HoldLeader))) return;
  const leader = leading ? local : partner;
  const follower = leading ? partner : local;
  if (leading) {
    heldFollower = partner;
    releasedFollower = undefined;
  }
  const { x, z } = handholdPosition({ x: leader.rx, z: leader.rz, ry: leader.rry });
  follower.rx = x;
  follower.rz = z;
  follower.rry = leader.rry;
  follower.rlevel = moveLevel(world, x, z, leader.rlevel) ?? follower.rlevel;
}

/** Avatar rigs by player id, so paired interactions can aim hands at the partner's bones. */
export const avatarRigs = new Map<number, Rig>();

export const serverClock = { tick: 0, receivedAt: 0 };

export function estimatedServerTick(): number {
  return serverClock.tick + Math.min(100, performance.now() - serverClock.receivedAt) * TICK_RATE / 1000;
}

/** World-space point above each avatar's head where its nameplate goes (written by Avatar each frame). */
export const labelAnchors = new Map<number, { x: number; y: number; z: number; visible: boolean }>();
/** Nameplate DOM elements by player id (registered by the Nameplates overlay). */
export const labelEls = new Map<number, { element: HTMLDivElement; width: number; height: number }>();

export function resetWorldState(): void {
  local.x = local.z = local.px = local.pz = local.ry = local.pry = 0;
  local.vx = local.vz = 0;
  local.level = local.plevel = local.rlevel = 0;
  local.seq = 0;
  local.pending = [];
  local.last = null;
  local.moving = local.running = false;
  local.accumulator = 0;
  local.spawned = false;
  local.cx = local.cz = 0;
  remotes.clear();
  heldFollower = releasedFollower = undefined;
  avatarRigs.clear();
  labelAnchors.clear();
}

function flaggedAnimation(flags: number, fallback: AnimId): AnimId {
  if (flags & Flag.Cuddling) return flags & Flag.CuddleInitiator ? Anim.Cuddle : Anim.CuddlePeer;
  if (flags & Flag.Twerk) return Anim.Twerk;
  if (flags & Flag.BarDance) return Anim.BarDance;
  if (flags & Flag.PoleDance) return Anim.PoleDance;
  return (flags & Flag.Drinking) && fallback !== Anim.Sit ? Anim.Drink : flags & Flag.BlowKiss ? Anim.BlowKiss : fallback;
}

export function animOf(id: number, myId: number): { anim: AnimId; flags: number; partner: number; animStart: number } {
  if (id === myId) {
    const s = local.last;
    const flags = s?.[5] ?? 0;
    const serverAnim = flaggedAnimation(flags, s?.[4] ?? Anim.Idle);
    if (s?.[9] !== undefined) return { anim: Anim.Jump, flags, partner: -1, animStart: s[9] };
    let anim = serverAnim;
    // Locally predicted locomotion feels instant; anything the server controls (seated, paired,
    // being led) follows the server.
    if (!(flags & Flag.Locked)) {
      const locomotion = serverAnim === Anim.Idle || serverAnim === Anim.Walk || serverAnim === Anim.Run;
      if (local.moving && locomotion) anim = local.running ? Anim.Run : Anim.Walk;
      else if (!local.moving && (serverAnim === Anim.Walk || serverAnim === Anim.Run)) anim = Anim.Idle;
    }
    return { anim, flags, partner: s?.[7] ?? -1, animStart: s?.[8] ?? 0 };
  }
  const r = remotes.get(id);
  if (r?.jumpStart !== undefined) return { anim: Anim.Jump, flags: r.flags, partner: -1, animStart: r.jumpStart };
  const flags = r?.flags ?? 0;
  return { anim: flaggedAnimation(flags, r?.anim ?? Anim.Idle), flags, partner: r?.partner ?? -1, animStart: r?.animStart ?? 0 };
}
