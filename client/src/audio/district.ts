import stepsUrl from './samples/steps.wav';
import { footstepSlices, onFootstep } from './footsteps';
async function loadAudio(context: AudioContext, url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Audio request failed (${response.status})`);
  return context.decodeAudioData(await response.arrayBuffer());
}

export async function startDistrictAudio(context: AudioContext, signal: AbortSignal) {
  const steps = await loadAudio(context, stepsUrl, signal);
  if (signal.aborted) return;

  const master = context.createGain();
  master.gain.value = 0.62;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -16;
  compressor.knee.value = 6;
  compressor.ratio.value = 8;
  compressor.attack.value = 0.008;
  compressor.release.value = 0.12;
  master.connect(compressor).connect(context.destination);

  let previousStep = -1;

  const slices = footstepSlices(steps.getChannelData(0),steps.sampleRate);
  const unsubscribe = onFootstep(step => {
    if(signal.aborted || context.state!=='running') return;
    const now=context.currentTime;
    const source = context.createBufferSource();
    source.buffer = steps;
    source.playbackRate.value = 0.94 + Math.random() * 0.12;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2550;
    const volume = context.createGain();
    volume.gain.value = (step.running ? 0.29 : step.crouched ? 0.13 : 0.24) * 0.76 * (0.90 + Math.random() * 0.2);
    const first = step.running ? 4 : 0;
    const take = first + Math.floor(Math.random() * 4);
    previousStep = take === previousStep ? first + (take - first + 1) % 4 : take;
    source.connect(filter).connect(volume).connect(master);
    source.onended = () => { source.disconnect(); filter.disconnect(); volume.disconnect(); };
    const slice=slices[previousStep];
    source.start(now, slice.offset, slice.duration);
  });

  signal.addEventListener('abort', () => unsubscribe(), { once: true });
}
