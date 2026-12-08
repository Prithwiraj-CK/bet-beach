import {BAR_VOICES,RESORT_BAR} from '@afterlife/shared';
import {sameVillaTV} from '@afterlife/shared';
import {RESORT_LAYOUT_VERSION} from '@afterlife/shared';
import {receiveResortBar} from '../game/resortBarState';
import type {ResortBarRequest} from '@afterlife/shared';
import { receiveCharacterPlacements, characterBoxes, characterPosition } from '../game/characterPlacement';
import { IMPORTED_ANIMATION_CAPABILITY, IMPORTED_ANIMATIONS } from '@afterlife/shared';
import { social } from './social';
/**
 * The realtime connection to a resort instance: joins via the find_instance RPC, applies snapshots
 * (prediction reconciliation for the local player, interpolation buffers for everyone else) and
 * exposes typed senders.
 */
import type { MatchData, Session, Socket } from '@heroiclabs/nakama-js';
import { DEFAULT_WORLD_CONDITIONS, Flag, Op, TICK_RATE, findResident, inResortPool, stepHandhold, stepLocomotion, zoneGeometry } from '@afterlife/shared';
import type { AnimId, BlockState, FindInstanceResult, InputMsg, InviteMsg, PairKind, PlayerLife, PlayerMeta, ResidentReply, ResidentRequest, SnapshotMsg, SoloEmote, WorldConditions, WorldConditionsState } from '@afterlife/shared';
import { entryNakama, nakama, useSSL, errorText } from './nakama';
import { prepareJoin } from './prepareJoin';
import { snapshotClock } from '../game/snapshotClock';
import { avatarRigs, local, remotes, resetWorldState, serverClock } from '../game/state';
import { PLAYER_CUSTOMIZATION_ENABLED, useUI } from '../game/store';
import { voice } from '../voice/voice';
import { clearKeys, touchInputBlocked } from '../game/input';
import { stopResidentGreeting, prepareBartenderAudio, playBartenderVoice } from '../audio/residentGreeting';
import { prefetchPartnerDance, preparePartnerDance, stopPartnerDance, updatePartnerDance } from '../audio/partnerDance';

const decoder = new TextDecoder();

class GameConnection {
  private socket: Socket | null = null;
  private snapshotClock = snapshotClock();
  private session: Session | null = null;
  matchId = '';


  private generation = 0;

  async connect(session: Session): Promise<void> {
    const gen = ++this.generation;
    this.session = session;
    this.closeSocket();
    const ui = useUI.getState();
    ui.set({ onlinePlayers: null, status: 'connecting', statusText: 'Finding the resort…', myId: -1, life: null, canManageWorld: false, adminGrab:null, worldConditions: DEFAULT_WORLD_CONDITIONS, players: {}, zone: 'sol-resort', revision: 0, zoneFade: 0, showVillaTV: false, resortTV:null, showResortBar:false, refreshment:null, bartenderReply:'', residents: false, bubbles: {}, landmark: null, invites: [], menuTarget: null, blocks: null, moderation: null, showCreator: false, showMap: false, showPhone: false, showGameMenu: false });
    ui.set({ sceneReady: false, avatarReady: false, avatarStage: 'waiting' });
    receiveResortBar();
    resetWorldState();
    receiveCharacterPlacements();
    const socket = nakama.createSocket(useSSL, false);
    // A newer connect() or a disconnect() supersedes this one.
    const stale = () => gen !== this.generation;
    const started = performance.now();
    const network = { socket: 0, locate: 0, join: 0, total: 0 };
    delete document.documentElement.dataset.entryNetworkMs;
    const friend = new URLSearchParams(window.location.search).get('friend');
    try {
      socket.onmatchdata = (md) => {
        if (this.socket === socket) this.onData(md);
      };
      socket.ondisconnect = () => {
        if (this.socket !== socket) return;
        this.socket = null;
        social.stop();
        useUI.getState().set({ onlinePlayers: null, status: 'disconnected', statusText: 'Connection lost.', bubbles: {}, resortTV:null });
        stopResidentGreeting();
        stopPartnerDance();
        void voice.disable();
      };
      const res = await prepareJoin(
        async () => { await socket.connect(session, true); network.socket = Math.round(performance.now() - started); },
        async () => {
          const result = friend ? await entryNakama.rpc(session, 'join_friend', {target: friend})
            : await entryNakama.rpc(session, 'find_instance', {});
          network.locate = Math.round(performance.now() - started);
          return result;
        }, () => socket.disconnect(false), stale);
      if (!res) return;
      if (stale()) return socket.disconnect(false);
      this.socket = socket;
      if (friend) { const url = new URL(window.location.href); url.searchParams.delete('friend'); history.replaceState(null,'',url.href); }

      if (stale()) return;
      const { matchId, zone } = res.payload as FindInstanceResult & { zone?: string };
      if (zone !== undefined && zone !== 'sol-resort') throw Error('Your friend is not at the resort right now.');
      useUI.getState().set({ statusText: 'Entering the resort…' });
      this.matchId = matchId;
      const joinStarted = performance.now();
      await socket.joinMatch(matchId, undefined, { entry: 'sol-resort', resortLayout:RESORT_LAYOUT_VERSION, pairedActions: 'cuddle-v1', importedAnimations:IMPORTED_ANIMATION_CAPABILITY });
      if (stale()) return;
      network.join = Math.round(performance.now() - joinStarted);
      network.total = Math.round(performance.now() - started);
      document.documentElement.dataset.entryNetworkMs = JSON.stringify(network);
      useUI.getState().set({ status: 'online', statusText: '', matchId });
      social.attach(session, socket);
    } catch (e) {
      if (stale()) return;
      this.closeSocket();
      network.total = Math.round(performance.now() - started);
      document.documentElement.dataset.entryNetworkMs = JSON.stringify({ ...network, failed: true });
      console.error(e);
      const timedOut = /timed out|timeout/i.test(typeof e === 'string' ? e : e instanceof Error ? e.message : '');
      useUI.getState().set({ status: 'error', statusText: timedOut ? 'The connection took too long. Retry to continue; your account is still saved.'
        : friend ? 'Could not join your friend. '+await errorText(e)
        : 'Could not join the resort. Is the backend running?' });
    }
  }

  private closeSocket(): void {
    stopResidentGreeting();
    stopPartnerDance();
    const s = this.socket;
    this.socket = null;
    this.matchId = '';
    social.stop();
    if (s) s.disconnect(false);
  }

  disconnect(): void {
    this.generation++;
    this.closeSocket();
    void voice.disable();
    useUI.getState().set({ onlinePlayers: null, status: 'idle', avatarReady: false, sceneReady: false, myId: -1, life: null, canManageWorld: false, adminGrab:null, worldConditions: DEFAULT_WORLD_CONDITIONS, players: {}, zone: 'sol-resort', revision: 0, zoneFade: 0, showVillaTV: false, resortTV:null, showResortBar:false, refreshment:null, bartenderReply:'', residents: false, bubbles: {}, landmark: null, invites: [], menuTarget: null, blocks: null, moderation: null, showCreator: false, showMap: false, showPhone: false, showGameMenu: false });
  }

  get currentSession(): Session | null {
    return this.session;
  }

  private send(op: number, data: unknown): void {
    if (!this.socket || !this.matchId) return;
    this.socket.sendMatchState(this.matchId, op, JSON.stringify(data)).catch(() => {
      /* socket closing; ondisconnect handles it */
    });
  }

  input(input: InputMsg): void {
    this.send(Op.Input, { ...input, revision: useUI.getState().revision });
  }
  chat(text: string): void {
    this.send(Op.Chat, { text });
  }
  emote(emote: SoloEmote): void {
    this.send(Op.Emote, { emote });
  }
  resortBar(request:ResortBarRequest):void { if(request.action==='talk')prepareBartenderAudio(request.topic);else if(request.action==='order')prepareBartenderAudio(request.item==='samosa'?'snack':'ready');else if(request.action==='interact')prepareBartenderAudio('meet');this.send(Op.ResortBar,request); }
  async animateResident(id:number,pairId:string):Promise<void> {
    const ui=useUI.getState(),generation=this.generation;
    const player=avatarRigs.get(ui.myId)?.nativeMotion,resident=avatarRigs.get(id)?.nativeMotion;
    const pair=IMPORTED_ANIMATIONS.pairs.find(p=>p.id===pairId && p.status==='verified');
    if(!pair || !player || !resident){ui.toast('Wait for both characters to finish loading.');return;}
    const playerClip=IMPORTED_ANIMATIONS.clips.find(c=>c.id===pair.playerClip),residentClip=IMPORTED_ANIMATIONS.clips.find(c=>c.id===pair.residentClip);
    if(!playerClip || !residentClip)return;
    try{
      const {loadImportedClip}=await import('../game/avatar/importedPlayback');
      await Promise.all([loadImportedClip(playerClip,player,import.meta.env.BASE_URL),loadImportedClip(residentClip,resident,import.meta.env.BASE_URL)]);
      if(this.generation!==generation || useUI.getState().zone!==ui.zone || avatarRigs.get(ui.myId)?.nativeMotion!==player || avatarRigs.get(id)?.nativeMotion!==resident)return;
      if(id===RESORT_BAR.bartenderId)this.resortBar({action:'interact',kind:'standingLotus'});
    }catch(error){
      const reason=error instanceof Error?error.message:String(error);
      console.warn('Imported animation preload failed',{pairId,playerAsset:player.asset,residentAsset:resident.asset,reason});
      ui.toast(reason==='Animation or target model hash mismatch'
        ? 'Game files changed. Reload the game and try again.'
        : reason==='Open the HTTPS game link and try this animation again.' ? reason
        : 'Animation could not load for these characters. Please retry.');
    }
  }
  importedAnimationFailed(id:number,pairId:string):void {this.send(Op.ResidentTalk,{id,action:'animation-failed',pairId});}
  grabCharacter(target:number):void {
    if(useUI.getState().canManageWorld)this.send(Op.AdminGrab,{action:'grab',target,revision:useUI.getState().revision});
  }
  ungrabCharacter():void {this.send(Op.AdminGrab,{action:'release'});}
  resortTV(control: import('@afterlife/shared').TVControl): void { this.send(Op.ResortTV,control); }
  /** The bartender is the only resident: opening the bar also says hello. */
  talkToResident(request: ResidentRequest, regular=false): void {
    const ui = useUI.getState();
    const person = findResident(ui.zone, request.id);
    if (!ui.residents || !person || touchInputBlocked(ui)) return;
    if(ui.canManageWorld&&!regular){clearKeys();ui.set({menuTarget:person.id});return;}
    clearKeys();ui.set({showResortBar:true,menuTarget:null});this.resortBar({action:'talk',topic:'welcome'});
  }

  jump(): void {
    this.send(Op.Jump, {});
  }

  toggleCrouch(): void {
    this.send(Op.Crouch, {});
  }

  sit(seat: string | null): void {
    this.send(Op.Seat, { seat });
  }
  invite(target: number, kind: PairKind): void {
    if (kind === 'dance') preparePartnerDance();
    this.send(Op.Invite, { target, kind });
  }
  reply(inviteId: number, accept: boolean): void {
    if (accept && useUI.getState().invites.some((invite) => invite.inviteId === inviteId && invite.kind === 'dance')) preparePartnerDance();
    this.send(Op.InviteReply, { inviteId, accept });
    useUI.setState((s) => ({ invites: s.invites.filter((i) => i.inviteId !== inviteId) }));
  }
  release(): void {
    this.send(Op.Release, {});
  }

  async setWorldConditions(settings: WorldConditions) {
    const session = this.session;
    if (!session || !useUI.getState().canManageWorld) throw Error('Only the game owner can change time and weather.');
    const result = await nakama.rpc(session, 'set_world_conditions', settings);
    if (this.session === session) this.applyWorldConditions(result.payload as WorldConditionsState);
  }

  private applyWorldConditions(conditions: WorldConditionsState) {
    const ui = useUI.getState();
    if (conditions.revision >= ui.worldConditions.revision) ui.set({ worldConditions: conditions });
  }

  private onData(md: MatchData): void {
    let data: any;
    try {
      data = JSON.parse(decoder.decode(md.data as Uint8Array));
    } catch {
      return;
    }
    if(md.match_id!==this.matchId)return;
    const ui = useUI.getState();
    switch (md.op_code) {
      case Op.Welcome:
        ui.set({ myId: data.id, life: data.life ?? null, zone: 'sol-resort', showCreator: PLAYER_CUSTOMIZATION_ENABLED && data.needsCreator === true, residents: data.residents === true, canManageWorld: data.canManageWorld === true,
          worldConditions: data.conditions ?? DEFAULT_WORLD_CONDITIONS });
        break;
      case Op.WorldConditions:
        this.applyWorldConditions(data as WorldConditionsState);
        break;
      case Op.LifeChanged:
        ui.set({ life: data as PlayerLife });
        break;
      case Op.AdminTeleport:
        ui.set({ revision: data.revision });
        stopResidentGreeting();
        clearKeys();
        local.spawned = false;
        local.pending = [];
        local.last = null;
        ui.set({ showMap: false, landmark: null, menuTarget: null, zoneFade: Date.now(), sceneReady: false });
        break;
      case Op.ZoneChanged:
        // The server placed us back at the entrance; start prediction again from there.
        receiveResortBar();
        receiveCharacterPlacements();
        stopResidentGreeting();
        stopPartnerDance();
        clearKeys();
        local.spawned = false;
        local.pending = [];
        local.last = null;
        remotes.clear();
        ui.set({ revision: data.revision, zoneFade: Date.now(), players: {}, landmark: null,
          showMap: false, showVillaTV: false, resortTV:null, showResortBar:false, refreshment:null, bartenderReply:'', menuTarget: null, moderation: null, invites: [], chat: [], bubbles: {} });
        voice.refreshRoom();
        break;
      case Op.VoiceRoomChanged:
        voice.refreshRoom();
        break;
      case Op.ResidentTalk: {
        const reply = data as ResidentReply;
        const person = findResident(ui.zone, reply.id);
        if(ui.residents&&person?.id===RESORT_BAR.bartenderId&&reply.voice&&Object.prototype.hasOwnProperty.call(BAR_VOICES,reply.voice)&&reply.text===BAR_VOICES[reply.voice]){
          ui.set({bartenderReply:'Bartender: '+reply.text});
          void playBartenderVoice({...person,...characterPosition(person)},reply.voice);
        }
        break;
      }
      case Op.Roster: {
        const players: Record<number, PlayerMeta> = {};
        for (const m of data as PlayerMeta[]) players[m.id] = m;
        ui.set({ players });
        voice.updateAccess();
        break;
      }
      case Op.Join:
        useUI.setState((s) => ({ players: { ...s.players, [data.id]: data as PlayerMeta } }));
        voice.updateAccess();
        break;
      case Op.Leave:
        remotes.delete(data.id);
        useUI.setState((s) => {
          const players = { ...s.players };
          delete players[data.id];
          return { players, menuTarget: s.menuTarget === data.id ? null : s.menuTarget, invites: s.invites.filter((i) => i.from !== data.id) };
        });
        voice.updateAccess();
        break;
      case Op.Snapshot:
        this.onSnapshot(data as SnapshotMsg);
        break;
      case Op.AppearanceChanged: {
        const player = ui.players[data.id];
        if (player) ui.set({ players: { ...ui.players, [player.id]: { ...player, appearance: data.appearance } } });
        break;
      }
      case Op.Blocks: {
        const blocks = data as BlockState;
        const allowed = (id: number) => !ui.players[id] || !blocks.restricted.includes(ui.players[id].userId);
        const bubbles = { ...ui.bubbles };
        for (const id of Object.keys(bubbles)) if (!allowed(Number(id))) delete bubbles[Number(id)];
        ui.set({ blocks, bubbles, chat: ui.chat.filter((line) => allowed(line.id)), invites: ui.invites.filter((invite) => allowed(invite.from)) });
        voice.updateAccess();
        break;
      }
      case Op.Chat:
        if (!ui.players[data.id] || !ui.blocks?.restricted.includes(ui.players[data.id].userId)) ui.addChat(data.id, data.text);
        break;
      case Op.Notice:
        if(typeof data.text==='string'&&(data.text.startsWith('Bartender:')||ui.showResortBar))ui.set({bartenderReply:data.text});
        ui.toast(data.text, data.tone);
        break;
      case Op.Invite: {
        const inv = data as InviteMsg;
        if (inv.kind === 'dance' && inv.expires > serverClock.tick) prefetchPartnerDance();
        const ticksLeft = inv.expires - serverClock.tick;
        const expiresAt = Date.now() + Math.max(1, ticksLeft) * (1000 / TICK_RATE);
        useUI.setState((s) => ({ invites: [...s.invites.filter((i) => i.from !== inv.from), { inviteId: inv.inviteId, from: inv.from, kind: inv.kind, expiresAt }] }));
        break;
      }
      case Op.InviteClosed:
        useUI.setState((s) => ({ invites: s.invites.filter((i) => i.inviteId !== data.inviteId) }));
        break;
    }
  }

  private onSnapshot(s: SnapshotMsg): void {
    receiveResortBar(s.resortBar);
    const now = performance.now();
    const drawnAt = this.snapshotClock(s.t, now);
    receiveCharacterPlacements(s.adminGrab);
    serverClock.tick = s.t;
    serverClock.receivedAt = now;
    const myId = useUI.getState().myId;
    const current = useUI.getState();
    if (s.resortTV ? !sameVillaTV(current.resortTV ?? undefined,s.resortTV) : current.resortTV !== null) useUI.setState({resortTV:s.resortTV ?? null});
    if (Number.isSafeInteger(s.onlinePlayers) && s.onlinePlayers! >= 0 && current.onlinePlayers !== s.onlinePlayers) useUI.setState({onlinePlayers:s.onlinePlayers});
    const seen = new Set<number>();
    let partnerDanceStart: number | undefined;
    for (const p of s.p) {
      const [id, x, z, ry, anim, flags, , partner, animStart, jumpStart] = p;
      seen.add(id);
      if (id === myId) {
        this.reconcile(p, s.v?.[id]);
        if (flags & Flag.PartnerDance) partnerDanceStart = animStart;
        continue;
      }
      let r = remotes.get(id);
      if (!r) {
        r = { id, buffer: [], anim: anim as AnimId, animStart, flags, partner, rx: x, rz: z, rry: ry, rlevel: 0 };
        remotes.set(id, r);
      }
      r.buffer.push({ t: drawnAt, x, z, ry, level: 0 });
      if (r.buffer.length > 30) r.buffer.splice(0, r.buffer.length - 30);
      r.anim = anim as AnimId;
      r.animStart = animStart;
      r.jumpStart = jumpStart;
      r.flags = flags;
      r.partner = partner;
    }
    for (const id of remotes.keys()) if (!seen.has(id)) remotes.delete(id);
    updatePartnerDance(partnerDanceStart, s.t, now);
  }

  /** Server-authoritative position + replay of inputs the server has not processed yet. */
  private reconcile(p: SnapshotMsg['p'][number], [vx, vz] = [0, 0]): void {
    const [, x, z, ry, , flags, ack] = p;
    local.last = p;
    if (!local.spawned) {
      local.x = local.px = local.rx = x;
      local.z = local.pz = local.rz = z;
      local.ry = local.pry = local.rry = ry;
      local.level = local.plevel = local.rlevel = 0;
      local.spawned = true;
    }
    local.pending = local.pending.filter((i) => i.s > ack);
    if (flags & Flag.Locked) {
      local.pending = [];
      local.vx = local.vz = 0;
      local.x = x;
      local.z = z;
      local.ry = ry;
      return;
    }
    const leader = (flags & Flag.HoldLeader) !== 0;
    const crouched = (flags & Flag.Crouched) !== 0;
    let pos: ReturnType<typeof stepLocomotion> = { x, z, ry, vx, vz };
    const zone = useUI.getState().zone;
    const world = zoneGeometry(zone).collision;
    const obstacles = characterBoxes(zone);
    for (const i of local.pending) {
      pos = leader ? stepHandhold(pos, i.x, i.z, world, obstacles).leader
        : stepLocomotion(pos, i.x, i.z, i.r === 1, world, obstacles, crouched || inResortPool(zone, pos.x, pos.z));
    }
    // Move both interpolation ends together and let the renderer ease the difference.
    const cx = pos.x - local.x, cz = pos.z - local.z;
    local.px += cx; local.pz += cz;
    local.cx += cx; local.cz += cz;
    Object.assign(local, pos);
  }
}

export const game = new GameConnection();
