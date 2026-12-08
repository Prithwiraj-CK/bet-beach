/**
 * A headless AFTERLIFE client for tests: authenticates, joins an instance and runs the same
 * client-side prediction as the browser (shared stepLocomotion + replay of unacknowledged inputs).
 */
import { createHmac } from 'node:crypto';
import { Client, type Session, type Socket } from '@heroiclabs/nakama-js';
import { Flag, Op, IMPORTED_ANIMATION_CAPABILITY, RESORT_LAYOUT_VERSION, TICK_RATE, inResortPool, stepLocomotion, zoneGeometry } from '@afterlife/shared';
import type { Appearance, BlockState, PlayerLife, PlayerMeta, FindInstanceResult, InputMsg, InviteMsg, ResidentReply, SnapPlayer, SnapshotMsg, ZoneId } from '@afterlife/shared';

const HOST = process.env.NAKAMA_HOST || '127.0.0.1';
const PORT = process.env.NAKAMA_PORT || '7350';
const SERVER_KEY = process.env.NAKAMA_SERVER_KEY || 'defaultkey';

export const client = new Client(SERVER_KEY, HOST, PORT, false);

export class Bot {
  session!: Session;
  socket!: Socket;
  matchId = '';
  id = -1;
  pos: ReturnType<typeof stepLocomotion> = { x: 0, z: 0, ry: 0, vx: 0, vz: 0 };
  seq = 0;
  pending: InputMsg[] = [];
  last: SnapPlayer | null = null;
  life: PlayerLife | null = null;
  lifeUpdates = 0;
  others = new Map<number, SnapPlayer>();
  invites: InviteMsg[] = [];
  notices: string[] = [];
  chats: { id: number; text: string }[] = [];
  blocks: BlockState | null = null;
  needsCreator = false;
  appearances = new Map<number, Appearance>();
  residents = false;
  zone: ZoneId = 'sol-resort';
  revision = 0;
  residentReplies: ResidentReply[] = [];
  snapshotTick = 0;
  snapshots = 0;
  resortBar:import('@afterlife/shared').ResortBarSnapshot|undefined;
  corrections: number[] = [];
  private ready!: Promise<void>;
  private resolveReady:()=>void=()=>{};

  constructor(readonly name: string, private readonly existingDevice?: string) {}

  async connect(): Promise<void> {
    // A server that requires email sign-in refuses device accounts. When it is given its sign-in secret
    // (EMAIL_SIGN_IN_SECRET, on the server itself), bots sign in with a signed ticket instead.
    const secret = process.env.EMAIL_SIGN_IN_SECRET;
    if (secret && !this.existingDevice) {
      const id = `did:privy:bot-${this.name}`, exp = String(Math.floor(Date.now() / 1000) + 100);
      const proof = createHmac('sha256', secret).update(`afterlife-sign-in|1|${id}|${exp}`).digest('hex');
      this.session = await client.authenticateCustom(id, true, `bot_${this.name}`, { exp, proof });
    } else
    this.session = this.existingDevice
      ? await client.authenticateDevice(this.existingDevice, false)
      : await client.authenticateDevice(`afterlife-bot-${this.name}`, true, `bot_${this.name}`);
    this.socket = client.createSocket(false, false);
    this.ready = new Promise((r) => (this.resolveReady = r));
    this.socket.onmatchdata = (md) => {
      if (md.match_id !== this.matchId) return;
      const data = JSON.parse(new TextDecoder().decode(md.data as Uint8Array));
      switch (md.op_code) {
        case Op.Welcome:
          this.id = data.id;
          this.needsCreator = data.needsCreator === true;
          this.zone = data.zone;
          this.residents = data.residents === true;
          this.life = data.life ?? null;
          break;
        case Op.LifeChanged:
          this.life = data;
          this.lifeUpdates++;
          break;
        case Op.ZoneChanged:
          this.zone = data.zone;
          this.revision = data.revision;
          this.pending = [];
          this.others.clear();
          this.last = null;
          break;
        case Op.Snapshot:
          this.onSnapshot(data as SnapshotMsg);
          this.resolveReady();
          break;
        case Op.Roster:
          for (const player of data as PlayerMeta[]) this.appearances.set(player.id, player.appearance);
          break;
        case Op.AppearanceChanged:
          this.appearances.set(data.id, data.appearance);
          break;
        case Op.Invite:
          this.invites.push(data);
          break;
        case Op.Blocks:
          this.blocks = data;
          break;
        case Op.Notice:
          this.notices.push(data.text);
          break;
        case Op.ResidentTalk:
          this.residentReplies.push(data);
          break;
        case Op.Chat:
          this.chats.push(data);
          break;
      }
    };
    await this.socket.connect(this.session, true);
  }

  async join(matchId?: string): Promise<void> {
    this.ready = new Promise((resolve)=>{this.resolveReady=resolve;});
    if (!matchId) {
      const res = await client.rpc(this.session, 'find_instance', {});
      matchId = (res.payload as FindInstanceResult).matchId;
    }
    this.matchId = matchId;
    await this.socket.joinMatch(matchId, undefined, {entry:'sol-resort',resortLayout:RESORT_LAYOUT_VERSION,pairedActions:'cuddle-v1',importedAnimations:IMPORTED_ANIMATION_CAPABILITY});
    await new Promise<void>((resolve,reject)=>{
      const deadline=setTimeout(()=>reject(Error('No authoritative welcome received after joining '+this.matchId)),10000);
      this.ready.then(()=>{clearTimeout(deadline);resolve();},error=>{clearTimeout(deadline);reject(error);});
    });
  }

  private onSnapshot(s: SnapshotMsg): void {
    this.resortBar=s.resortBar;
    this.snapshotTick = s.t;
    this.snapshots++;
    this.others.clear();
    for (const p of s.p) {
      if (p[0] === this.id) this.last = p;
      else this.others.set(p[0], p);
    }
    const me = this.last;
    if (!me) return;
    const before = { ...this.pos };
    const ack = me[6];
    this.pending = this.pending.filter((i) => i.s > ack);
    if (me[5] & Flag.Locked) {
      this.pending = [];
      this.pos = { x: me[1], z: me[2], ry: me[3], vx: 0, vz: 0 };
      return;
    }
    const [vx, vz] = s.v?.[this.id] ?? [0, 0];
    let pos: ReturnType<typeof stepLocomotion> = { x: me[1], z: me[2], ry: me[3], vx, vz };
    const leader = (me[5] & Flag.HoldLeader) !== 0;
    const crouched = (me[5] & Flag.Crouched) !== 0;
    for (const i of this.pending) {
      pos = stepLocomotion(pos, i.x, i.z, i.r === 1 && !leader, zoneGeometry(this.zone).collision, undefined, crouched || inResortPool(this.zone, pos.x, pos.z));
    }
    this.pos = pos;
    if (this.snapshots > 5) this.corrections.push(Math.hypot(pos.x - before.x, pos.z - before.z));
  }

  /** One prediction tick with a movement direction. */
  move(dx: number, dz: number, run = false): void {
    if (!this.last) return;
    const input: InputMsg = { revision: this.revision, s: ++this.seq, x: dx, z: dz, r: run ? 1 : 0 };
    const locked = (this.last[5] & Flag.Locked) !== 0;
    const leader = (this.last[5] & Flag.HoldLeader) !== 0;
    const crouched = (this.last[5] & Flag.Crouched) !== 0;
    if (!locked) {
      this.pos = stepLocomotion(this.pos, dx, dz, run && !leader, zoneGeometry(this.zone).collision, undefined, crouched || inResortPool(this.zone, this.pos.x, this.pos.z));
      this.pending.push(input);
    }
    this.send(Op.Input, input);
  }

  send(op: number, data: unknown): void {
    this.socket.sendMatchState(this.matchId, op, JSON.stringify(data)).catch(() => undefined);
  }

  /** Walks toward a point for up to `seconds`, ticking at the game rate. */
  async walkTo(x: number, z: number, stopAt = 1.2, seconds = 15): Promise<void> {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      const dx = x - this.pos.x;
      const dz = z - this.pos.z;
      const d = Math.hypot(dx, dz);
      if (d <= stopAt) return;
      this.move(dx / d, dz / d, d > 6);
      await sleep(1000 / TICK_RATE);
    }
  }

  async close(): Promise<void> {
    try {
      await this.socket.leaveMatch(this.matchId);
    } catch {
      /* ignore */
    }
    this.socket.disconnect(false);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

export async function waitFor(check: () => boolean, ms: number, what: string): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(25);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}
