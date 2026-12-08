import { TICK_RATE } from '@afterlife/shared';
import track from './partner-dance.mp3';

interface Dance {
  start: number;
  tick: number;
  receivedAt: number;
  started: boolean;
  source?: AudioBufferSourceNode;
}

let audio: AudioContext | undefined;
let recordingBytes: Promise<ArrayBuffer> | undefined;
let recording: Promise<AudioBuffer> | undefined;
let active: Dance | undefined;

function fetchRecording(): Promise<ArrayBuffer> {
  return recordingBytes ??= fetch(track).then((response) => {
    if (!response.ok) throw new Error('Could not load the dance track');
    return response.arrayBuffer();
  }).catch((error: unknown) => {
    recordingBytes = undefined;
    throw error;
  });
}

/** Fetch during the invitation so the recipient's Accept can play without waiting on the download. */
export function prefetchPartnerDance(): void {
  if (!recording) void fetchRecording().catch(() => {});
}

function loadRecording(context: AudioContext): Promise<AudioBuffer> {
  return recording ??= fetchRecording().then((data) => {
    recordingBytes = undefined;
    return context.decodeAudioData(data);
  }).catch((error: unknown) => {
    recording = undefined;
    throw error;
  });
}

/** Request or Accept provides the user gesture for audio playback. */
export function preparePartnerDance(): void {
  if (!window.AudioContext) return;
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => {});
  void loadRecording(audio).catch(() => {});
}

export function stopPartnerDance(): void {
  active?.source?.stop();
  active = undefined;
}

export function updatePartnerDance(start: number | undefined, tick: number, receivedAt: number): void {
  if (start === undefined) {
    stopPartnerDance();
    return;
  }
  if (active?.start !== start) {
    stopPartnerDance();
    active = { start, tick, receivedAt, started: false };
  }
  const dance = active;
  dance.tick = tick;
  dance.receivedAt = receivedAt;
  const context = audio;
  if (!context || context.state !== 'running' || dance.started) return;
  dance.started = true;
  void loadRecording(context).then((buffer) => {
    if (active !== dance) return;
    if (context.state !== 'running') {
      dance.started = false;
      return;
    }
    const offset = Math.max(0, (dance.tick - dance.start) / TICK_RATE + (performance.now() - dance.receivedAt) / 1000);
    if (offset >= buffer.duration) return;
    const gain = context.createGain();
    gain.gain.value = 0.65;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(gain).connect(context.destination);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      dance.source = undefined;
    };
    source.start(0, offset);
    dance.source = source;
  }).catch(() => {});
}
