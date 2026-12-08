import { characterPosition } from '../game/characterPlacement';
import type { Resident, BarVoice } from '@afterlife/shared';
import { Vector3, type Camera } from 'three';
import { setSpatialListener } from './spatialListener';

import lagoonWelcome from './residents/lagoon/welcome.mp3';
import lagoonToday from './residents/lagoon/today.mp3';
import lagoonReady from './residents/lagoon/ready.mp3';
import lagoonSnack from './residents/lagoon/snack.mp3';
import lagoonMeet from './residents/lagoon/meet.mp3';
import lagoonCheers from './residents/lagoon/cheers.mp3';
import lagoonRecommend from './residents/lagoon/recommend.mp3';
import lagoonResort from './residents/lagoon/resort.mp3';
type GreetingClip=`lagoon-${BarVoice}`;
const recordings: Record<GreetingClip, string> = {
 'lagoon-welcome':lagoonWelcome,'lagoon-today':lagoonToday,'lagoon-ready':lagoonReady,'lagoon-snack':lagoonSnack,
 'lagoon-meet':lagoonMeet,'lagoon-cheers':lagoonCheers,'lagoon-recommend':lagoonRecommend,'lagoon-resort':lagoonResort };
export function prepareBartenderAudio(line:BarVoice='welcome'){prepareResidentAudio(`lagoon-${line}`);}
export function playBartenderVoice(person:Resident,line:BarVoice){return playResidentGreeting(person,`lagoon-${line}`);}
const clips = new Map<GreetingClip, Promise<AudioBuffer>>();

let audio: AudioContext | undefined;
let playing: { id: number; source: AudioBufferSourceNode; analyser: AnalyserNode; panner:PannerNode; height:number;person:Resident } | undefined;
let generation = 0;
const waveform = new Uint8Array(256);
const listenerPosition = new Vector3();
let listenerCamera: Camera | undefined;

export function updateResidentListener(camera: Camera, playerPosition: Vector3): void {
  listenerCamera = camera;
  listenerPosition.copy(playerPosition);
  if (audio && playing) {setSpatialListener(audio, camera, listenerPosition);const pose=characterPosition(playing.person);if(pose){playing.panner.positionX.value=pose.x;playing.panner.positionZ.value=pose.z;playing.panner.positionY.value=playing.height;}}
}

function loadClip(context: AudioContext, greeting: GreetingClip): Promise<AudioBuffer> {
  const cached = clips.get(greeting);
  if (cached) return cached;
  const clip = fetch(recordings[greeting]).then((response) => {
    if (!response.ok) throw new Error('Could not load the NPC greeting');
    return response.arrayBuffer();
  }).then((data) => context.decodeAudioData(data)).catch((error: unknown) => {
    clips.delete(greeting);
    throw error;
  });
  clips.set(greeting, clip);
  return clip;
}

/** Call during the key press or tap so browsers allow playback after the server replies. */
export function prepareResidentAudio(greeting: GreetingClip): void {
  if (!window.AudioContext) return;
  audio ??= new AudioContext();
  if (audio.state !== 'running') void audio.resume().catch(() => {});
  void loadClip(audio, greeting).catch(() => {});
}

export function stopResidentGreeting(): void {
  generation++;
  if(playing){try{playing.source.stop();}catch{/* already ended */}}
  playing = undefined;
}

async function playResidentGreeting(person: Resident, greeting:GreetingClip): Promise<void> {
  const context = audio;
  if (!context || document.hidden) return;
  stopResidentGreeting();
  const current = generation;
  try {
    const buffer = await loadClip(context, greeting);
    if (current !== generation || context.state !== 'running' || document.hidden) return;
    const source = context.createBufferSource();
    const analyser = context.createAnalyser();
    analyser.fftSize = waveform.length;
    const panner = new PannerNode(context, {
      panningModel: 'HRTF',
      distanceModel: 'linear',
      refDistance: 3,
      maxDistance: 12,
      rolloffFactor: 1,
      positionX: person.x,
      positionY: 1.6 * person.appearance.height,
      positionZ: person.z,
    });
    if (listenerCamera) setSpatialListener(context, listenerCamera, listenerPosition, true);
    source.buffer = buffer;
    source.loop = false;
    source.connect(analyser);
    source.connect(panner).connect(context.destination);
    source.onended = () => {
      source.disconnect();
      analyser.disconnect();
      panner.disconnect();
      if (playing?.source === source) playing = undefined;
    };
    source.start();
    playing = { id: person.id, source, analyser, panner, height:1.6*person.appearance.height,person };
  } catch {
    // Text greetings still appear when audio is unavailable.
  }
}

/** The recording drives the addressed NPC’s mouth pose. */
export function residentSpeechLevel(id: number): number | null {
  if (playing?.id !== id) return null;
  playing.analyser.getByteTimeDomainData(waveform);
  let energy = 0;
  for (const sample of waveform) energy += ((sample - 128) / 128) ** 2;
  return Math.sqrt(energy / waveform.length);
}

// Do not let a late decode speak after switching away from the game.
if(typeof document!=='undefined')document.addEventListener('visibilitychange',()=>{if(document.hidden)stopResidentGreeting();});
