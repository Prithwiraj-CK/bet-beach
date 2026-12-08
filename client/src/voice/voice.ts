import { voiceStep, voiceErrorMessage, type VoiceStage } from './setup';
/**
 * Proximity voice over LiveKit.
 *
 * - The Nakama `voice_token` RPC scopes each token to the caller’s current zone and room generation.
 * - Selective subscription: only players within VOICE_CONNECT_RADIUS are subscribed (and dropped
 *   beyond VOICE_DISCONNECT_RADIUS), so bandwidth scales with who is near you, not the instance size.
 * - Each remote track is routed through its own Web Audio graph: source → HRTF panner → gain.
 *   The panner sits at the speaker's head and the listener follows the camera, so voices come
 *   from the right direction and fade to silence by VOICE_MAX_DISTANCE.
 * - The microphone is opt-in. `?fakeMic=1` publishes a quiet test tone instead (for testing
 *   without a microphone).
 */
import type { LocalAudioTrack, Room, RemoteParticipant, RemoteTrack, RemoteTrackPublication } from 'livekit-client';
import type { Camera } from 'three';
import type { Session } from '@heroiclabs/nakama-js';
import { VOICE_CONNECT_RADIUS, VOICE_DISCONNECT_RADIUS, VOICE_MAX_DISTANCE } from '@afterlife/shared';
import type { VoiceTokenResult } from '@afterlife/shared';
import { nakama } from '../net/nakama';
import { useUI } from '../game/store';
import { local, remotes } from '../game/state';
import { setSpatialListener } from '../audio/spatialListener';

interface Peer {
  identity: string;
  publication: RemoteTrackPublication | null;
  source: MediaStreamAudioSourceNode | null;
  panner: PannerNode | null;
  gain: GainNode | null;
  analyser: AnalyserNode | null;
  element: HTMLAudioElement | null;
}

const levels = new Float32Array(256);

class VoiceManager {
  private room: Room | null = null;
  private ctx: AudioContext | null = null;
  private peers = new Map<string, Peer>();
  private evalTimer: number | null = null;
  private fakeTone: OscillatorNode | null = null;
  private localTrack: LocalAudioTrack | null = null;
  private generation = 0;
  private requested: { session: Session; matchId: string } | null = null;
  private starting = false;
  private setup: AbortController | null = null;
  private capture: MediaStream | null = null;
  private reconnectTimer: number | null = null;
  private setupDeadline: number | null = null;
  private switching: Promise<void> | null = null;

  private privateHold = false;
  private restoreMuted = true;
  private callMix = 1;

  /** Silence nearby transmission before a private microphone can open. */
  async holdForCall(active: boolean, mix = 1): Promise<void> {
    this.callMix = active ? mix : 1;
    for (const peer of this.peers.values()) if (peer.gain) peer.gain.gain.value = useUI.getState().mutedUsers[peer.identity] ? 0 : this.callMix;
    if (active === this.privateHold) return;
    this.privateHold = active;
    useUI.getState().set({ privateCallActive: active });
    if (active) {
      this.restoreMuted = !this.requested || useUI.getState().micMuted;
      if (this.localTrack) { this.localTrack.mediaStreamTrack.enabled = false; await this.localTrack.mute(); }
      useUI.getState().set({ micMuted: true });
    } else if (this.room && !this.starting) await this.setMuted(this.restoreMuted);
  }

  get active(): boolean {
    return !!this.room;
  }

  async enable(session: Session, matchId: string, muted = false): Promise<void> {
    this.requested = { session, matchId };
    if (this.room || this.starting) return;
    await this.join(session, matchId, muted);
  }

  private async join(session: Session, matchId: string, muted: boolean): Promise<void> {
    const generation = ++this.generation;
    const wasCancelled = () => generation !== this.generation;
    this.starting = true;
    const setup = new AbortController();
    this.setup = setup;
    let stage: VoiceStage = 'audio';
    const ui = useUI.getState();
    if (!matchId) { this.starting = false; this.setup = null; this.requested = null; return; }
    // Room rotations must not restart the overall deadline while permission is pending.
    if (this.setupDeadline === null) this.setupDeadline = window.setTimeout(() => {
      void this.disable('Voice setup timed out. Tap Join voice to try again.');
    }, 45000);
    ui.set({ voice: 'connecting', voiceText: 'Starting audio…' });
    try {
      const audio = new AudioContext();
      this.ctx = audio;
      await voiceStep(audio.resume(), stage, setup.signal);
      if (wasCancelled()) return;
      stage = 'token';
      ui.set({ voiceText: 'Authorizing voice…' });
      const res = await voiceStep(nakama.rpc(session, 'voice_token', { matchId }), stage, setup.signal);
      if (wasCancelled()) return;
      const { url, token } = res.payload as VoiceTokenResult;
      if (isLocalAddress(url) && !isLocalAddress(window.location.href)) {
        await this.disable('Voice needs a public voice server (see README → Share with friends).');
        return;
      }
      stage = 'library';
      ui.set({ voiceText: 'Loading voice…' });
      const { Room, RoomEvent } = await voiceStep(import('livekit-client'), stage, setup.signal);
      if (wasCancelled()) return;
      const room = new Room({ adaptiveStream: false, dynacast: false });
      room
        .on(RoomEvent.TrackPublished, (pub, participant) => { if (this.room === room) this.onPublished(pub, participant); })
        .on(RoomEvent.TrackSubscribed, (track, pub, participant) => { if (this.room === room) this.onSubscribed(track, pub, participant); })
        .on(RoomEvent.TrackUnsubscribed, (_track, _pub, participant) => { if (this.room === room) this.detach(participant.identity); })
        .on(RoomEvent.ParticipantDisconnected, (participant) => { if (this.room === room) this.removePeer(participant.identity); })
        .on(RoomEvent.Reconnecting, () => {
          if (this.room !== room || this.starting) return;
          useUI.getState().set({ voice: 'connecting', voiceText: 'Reconnecting voice…' });
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = window.setTimeout(() => {
            if (this.room === room) void this.disable('Voice reconnection timed out. Tap Join voice to retry.');
          }, 30000);
        })
        .on(RoomEvent.Reconnected, () => {
          if (this.room !== room) return;
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
          useUI.getState().set({ voice: 'on', voiceText: '' });
        })
        .on(RoomEvent.Disconnected, (reason?: number) => {
          if (this.room !== room) return;
          // LiveKit's disconnect reason: 2 = same account joined elsewhere, 3 = voice server restarted, 4 = removed, 5 = room closed.
          console.warn('Voice disconnected', { reason, starting: this.starting });
          // While joining, the join code reports the real cause (blocked, timed out, microphone) in its own message.
          if (this.starting) return;
          void this.disable(`Voice disconnected${reason ? ` (code ${reason})` : ''}.`);
        });
      // Retain an in-flight room so Cancel can abort its socket and peer connection.
      this.room = room;
      stage = 'connection';
      ui.set({ voiceText: 'Connecting to voice server…' });
      await voiceStep(room.connect(url, token, { autoSubscribe: false, websocketTimeout: 12000, peerConnectionTimeout: 15000, maxRetries: 1 }),
        stage, setup.signal, () => { void room.disconnect().catch(() => undefined); });
      if (wasCancelled()) { await room.disconnect(); return; }
      this.room = room;
      for (const p of room.remoteParticipants.values()) for (const pub of p.trackPublications.values()) this.onPublished(pub, p);
      this.updateAccess();
      muted ||= this.privateHold;
      if (!muted) { stage = 'microphone'; await this.publishMic(setup.signal); }
      if (wasCancelled()) return;
      this.evalTimer = window.setInterval(() => this.evaluate(), 400);
      if (this.setupDeadline) clearTimeout(this.setupDeadline);
      this.setupDeadline = null;
      useUI.getState().set({ voice: 'on', micMuted: muted || this.privateHold, voiceText: '' });
    } catch (e) {
      if (wasCancelled()) return;
      // Do not log SDK error objects: some contain signalling URLs and access tokens.
      console.warn('Voice setup failed', { stage, code: e instanceof Error ? e.name : 'unknown' });
      await this.disable(voiceErrorMessage(e));
    } finally {
      if (!wasCancelled()) { this.starting = false; this.setup = null; }
    }
  }

  private async publishMic(signal: AbortSignal = new AbortController().signal): Promise<void> {
    const room = this.room, ctx = this.ctx;
    if (!room || !ctx) return;
    const current = () => this.room === room && this.ctx === ctx && !signal.aborted;
    const stop = (stream: MediaStream) => { for (const track of stream.getTracks()) track.stop(); };
    const { LocalAudioTrack, Track } = await voiceStep(import('livekit-client'), 'library', signal);
    if (!current()) return;
    let stream: MediaStream;
    if (new URLSearchParams(location.search).get('fakeMic') === '1') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.05;
      osc.frequency.value = 220 + Math.random() * 220;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      this.fakeTone = osc;
      stream = dest.stream;
    } else {
      useUI.getState().set({ voiceText: 'Allow microphone access in your browser…' });
      stream = await voiceStep(navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
      }), 'microphone', signal, stop);
    }
    if (!current()) { stop(stream); return; }
    this.capture = stream;
    if (this.privateHold) { stop(stream); return; }
    const track = new LocalAudioTrack(stream.getAudioTracks()[0]);
    this.localTrack = track;
    useUI.getState().set({ voiceText: 'Connecting microphone…' });
    await voiceStep(room.localParticipant.publishTrack(track, { source: Track.Source.Microphone }), 'publish', signal);
  }

  async setMuted(muted: boolean): Promise<void> {
    if (!muted && this.privateHold) { useUI.getState().toast('Your microphone is reserved for the private call.'); return; }
    if (!this.room || this.starting) return;
    const generation = this.generation;
    const setup = new AbortController();
    this.setup = setup;
    this.starting = true;
    useUI.getState().set({ voice: 'connecting', voiceText: muted ? 'Muting microphone…' : 'Starting microphone…' });
    try {
      if (this.localTrack) {
        await voiceStep(muted ? this.localTrack.mute() : this.localTrack.unmute(), 'microphone', setup.signal);
      } else if (!muted) await this.publishMic(setup.signal);
      if (this.privateHold && this.localTrack) { this.localTrack.mediaStreamTrack.enabled = false; await this.localTrack.mute(); }
      if (generation !== this.generation) return;
      if (this.setupDeadline) clearTimeout(this.setupDeadline);
      this.setupDeadline = null;
      useUI.getState().set({ voice: 'on', micMuted: muted || this.privateHold, voiceText: '' });
    } catch (error) {
      if (generation === this.generation) await this.disable(voiceErrorMessage(error));
    } finally {
      if (generation === this.generation) { this.starting = false; this.setup = null; }
    }
  }

  private wantTalk = false;
  private tempTalk = false;

  /**
   * Push-to-talk (hold Z, or the Hold to talk button): opens the microphone while held and closes it on release.
   * Does nothing when the microphone is already open (V). startTalking() in ActionBar joins voice first when needed.
   */
  async talk(down: boolean): Promise<void> {
    const ui = useUI.getState();
    this.wantTalk = down;
    if (this.privateHold) return;
    if (!down) {
      if (!this.tempTalk) return;
      this.tempTalk = false;
      ui.set({ talking: false, micMuted: true });
      if (this.localTrack) { this.localTrack.mediaStreamTrack.enabled = false; void this.localTrack.mute().catch(() => undefined); }
      return;
    }
    if (!this.room || this.starting) { this.tempTalk = false; useUI.getState().set({ talking: false }); return; }
    if (!this.wantTalk) { this.tempTalk = false; useUI.getState().set({ talking: false }); return; }
    if (!useUI.getState().micMuted && !this.tempTalk) return; // microphone already open the normal way
    this.tempTalk = true;
    useUI.getState().set({ talking: true, micMuted: false });
    try {
      if (this.localTrack) { this.localTrack.mediaStreamTrack.enabled = true; await this.localTrack.unmute(); }
      else await this.publishMic();
    } catch (error) {
      this.tempTalk = false;
      useUI.getState().set({ talking: false, micMuted: true });
      useUI.getState().toast(voiceErrorMessage(error));
      return;
    }
    // Released while the microphone was still opening (the first press asks for permission).
    if (!this.wantTalk) void this.talk(false);
  }

  refreshRoom(): void {
    if (!this.requested) return;
    const muted = useUI.getState().micMuted;
    const previous = this.switching;
    const disconnect = this.disconnectRoom();
    const generation = this.generation;
    const pending = Promise.all([previous, disconnect]).then(async () => {
      if (!this.requested || generation !== this.generation) return;
      const { session, matchId } = this.requested;
      await this.join(session, matchId, muted);
    });
    this.switching = pending;
    void pending.finally(() => { if (this.switching === pending) this.switching = null; });
  }

  async disable(reason?: string): Promise<void> {
    if (this.setupDeadline) clearTimeout(this.setupDeadline);
    this.setupDeadline = null;
    this.requested = null;
    await this.disconnectRoom(reason);
  }

  private async disconnectRoom(reason?: string): Promise<void> {
    this.generation++;
    this.setup?.abort();
    this.setup = null;
    this.starting = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.evalTimer) clearInterval(this.evalTimer);
    this.evalTimer = null;
    const room = this.room;
    this.room = null;
    for (const id of [...this.peers.keys()]) this.removePeer(id);
    this.fakeTone?.stop();
    this.fakeTone = null;
    this.localTrack?.stop();
    this.localTrack = null;
    this.capture?.getTracks().forEach((track) => track.stop());
    this.capture = null;
    const audio = this.ctx;
    this.ctx = null;
    useUI.getState().set({ voice: reason ? 'error' : this.requested ? 'connecting' : 'off', voiceText: reason ?? '', speaking: {} });
    await Promise.all([room?.disconnect().catch(() => undefined), audio?.close().catch(() => undefined)]);
  }

  /** Per-player mute (local only). */
  setUserMuted(userId: string, muted: boolean): void {
    const p = this.peers.get(userId);
    if (p?.gain) p.gain.gain.value = muted ? 0 : this.callMix;
    useUI.setState((s) => ({ mutedUsers: { ...s.mutedUsers, [userId]: muted } }));
  }

  updateAccess(): void {
    const room = this.room;
    if (!room) return;
    const { blocks, players } = useUI.getState();
    const allowed = blocks ? Object.values(players).filter((player) =>
      player.userId !== room.localParticipant.identity && !blocks.restricted.includes(player.userId),
    ) : [];
    room.localParticipant.setTrackSubscriptionPermissions(false, allowed.map(({ userId }) => ({
      participantIdentity: userId, allowAll: true,
    })));
    this.evaluate();
  }

  private onPublished(pub: RemoteTrackPublication, participant: RemoteParticipant): void {
    if (pub.kind !== 'audio') return;
    const peer = this.peer(participant.identity);
    peer.publication = pub;
  }

  private peer(identity: string): Peer {
    let p = this.peers.get(identity);
    if (!p) {
      p = { identity, publication: null, source: null, panner: null, gain: null, analyser: null, element: null };
      this.peers.set(identity, p);
    }
    return p;
  }

  private onSubscribed(track: RemoteTrack, pub: RemoteTrackPublication, participant: RemoteParticipant): void {
    if (track.kind !== 'audio' || !this.ctx) return;
    const ui = useUI.getState();
    if (!ui.blocks || ui.blocks.restricted.includes(participant.identity) ||
        !Object.values(ui.players).some((p) => p.userId === participant.identity)) {
      pub.setSubscribed(false);
      return;
    }
    const ctx = this.ctx;
    const peer = this.peer(participant.identity);
    peer.publication = pub;
    this.detach(participant.identity);
    const stream = new MediaStream([track.mediaStreamTrack]);
    // Chrome only feeds remote WebRTC audio into Web Audio while the stream is attached to a media
    // element; the element itself stays muted so the sound is only heard through the panner.
    const el = new Audio();
    el.srcObject = stream;
    el.muted = true;
    void el.play().catch(() => undefined);
    const source = ctx.createMediaStreamSource(stream);
    const panner = new PannerNode(ctx, {
      panningModel: 'HRTF',
      distanceModel: 'linear',
      refDistance: 1.5,
      maxDistance: VOICE_MAX_DISTANCE,
      rolloffFactor: 1,
    });
    const gain = ctx.createGain();
    gain.gain.value = useUI.getState().mutedUsers[participant.identity] ? 0 : this.callMix;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    source.connect(panner).connect(gain).connect(ctx.destination);
    Object.assign(peer, { source, panner, gain, analyser, element: el });
  }

  private detach(identity: string): void {
    this.levels.delete(identity);
    const p = this.peers.get(identity);
    if (!p) return;
    p.source?.disconnect();
    p.panner?.disconnect();
    p.gain?.disconnect();
    if (p.element) p.element.srcObject = null;
    Object.assign(p, { source: null, panner: null, gain: null, analyser: null, element: null });
  }

  private removePeer(identity: string): void {
    this.detach(identity);
    this.peers.delete(identity);
  }

  /** Subscribe to nearby speakers only; refresh speaking indicators. */
  private levels = new Map<string, number>();

  level(userId: string): number {
    if (this.room?.localParticipant.identity === userId) {
      return this.room.localParticipant.isMicrophoneEnabled ? this.room.localParticipant.audioLevel : 0;
    }
    return this.levels.get(userId) ?? 0;
  }

  private evaluate(): void {
    const ui = useUI.getState();
    const byUser = new Map<string, number>();
    for (const m of Object.values(ui.players)) byUser.set(m.userId, m.id);
    const speaking: Record<string, boolean> = {};
    this.levels.clear();
    for (const peer of this.peers.values()) {
      const id = byUser.get(peer.identity);
      const r = id !== undefined ? remotes.get(id) : undefined;
      const d = r ? Math.hypot(r.rx - local.rx, r.rz - local.rz) : Infinity;
      const pub = peer.publication;
      if (!ui.blocks || id === undefined || ui.blocks.restricted.includes(peer.identity)) {
        if (pub?.isDesired || pub?.isSubscribed) pub.setSubscribed(false);
        this.detach(peer.identity);
        continue;
      }
      if (pub) {
        if (!pub.isSubscribed && d <= VOICE_CONNECT_RADIUS) pub.setSubscribed(true);
        else if (pub.isSubscribed && d > VOICE_DISCONNECT_RADIUS) pub.setSubscribed(false);
      }
      if (peer.analyser && d <= VOICE_MAX_DISTANCE) {
        peer.analyser.getFloatTimeDomainData(levels);
        let sum = 0;
        for (let i = 0; i < levels.length; i++) sum += levels[i] * levels[i];
        const rms = Math.sqrt(sum / levels.length);
        if (!ui.mutedUsers[peer.identity]) this.levels.set(peer.identity, rms);
        if (rms > 0.015) speaking[peer.identity] = true;
      }
    }
    const prev = ui.speaking;
    const changed = Object.keys(prev).length !== Object.keys(speaking).length || Object.keys(speaking).some((k) => !prev[k]);
    if (changed) ui.set({ speaking });
  }

  /** Called every frame: listener follows the camera, panners follow the speakers' heads. */
  updateListener(camera: Camera): void {
    const ctx = this.ctx;
    if (!ctx || !this.room) return;
    setSpatialListener(ctx, camera, camera.position);
    const t = ctx.currentTime;
    const ui = useUI.getState();
    for (const m of Object.values(ui.players)) {
      const peer = this.peers.get(m.userId);
      const r = remotes.get(m.id);
      if (!peer?.panner || !r) continue;
      peer.panner.positionX.setTargetAtTime(r.rx, t, 0.03);
      peer.panner.positionY.setTargetAtTime(1.6 * m.appearance.height, t, 0.03);
      peer.panner.positionZ.setTargetAtTime(r.rz, t, 0.03);
    }
  }
}

export const voice = new VoiceManager();

/** True for addresses only reachable from this computer (a local dev voice server). */
function isLocalAddress(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
  } catch {
    return false;
  }
}
