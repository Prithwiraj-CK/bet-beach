export type VoiceStage = 'audio' | 'microphone' | 'token' | 'library' | 'connection' | 'publish';
export const VOICE_TIMEOUTS: Record<VoiceStage, number> = {
  audio: 8000, microphone: 30000, token: 12000, library: 20000, connection: 30000, publish: 15000,
};
const timeoutMessages: Record<VoiceStage, string> = {
  audio: 'Audio did not start. Tap Join voice again with this tab open.',
  microphone: 'Still waiting for microphone access. Allow the microphone in your browser, then tap Join voice again.',
  token: 'The game server took too long to authorize voice. Tap Join voice to retry.',
  library: 'Voice files took too long to load. Tap Join voice to retry.',
  connection: 'The voice server connection timed out. Tap Join voice to retry.',
  publish: 'The microphone could not finish connecting. Tap Join voice to retry.',
};
export class VoiceSetupTimeout extends Error {
  constructor(readonly stage: VoiceStage) { super(timeoutMessages[stage]); this.name = 'VoiceSetupTimeout'; }
}

/** Bound uncancellable browser prompts too; release a stream that arrives after cancel/timeout. */
export function voiceStep<T>(pending: Promise<T>, stage: VoiceStage, signal: AbortSignal,
  disposeLate?: (value: T) => void, timeout = VOICE_TIMEOUTS[stage]): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (ok: boolean, value: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (ok) resolve(value as T); else reject(value);
    };
    const abort = () => finish(false, new DOMException('Voice setup cancelled', 'AbortError'));
    const timer = setTimeout(() => finish(false, new VoiceSetupTimeout(stage)), timeout);
    signal.addEventListener('abort', abort, { once: true });
    pending.then((value) => {
      if (settled) disposeLate?.(value);
      else finish(true, value);
    }, (error) => finish(false, error));
    if (signal.aborted) abort();
  });
}
export function voiceErrorMessage(error: unknown): string {
  if (error instanceof VoiceSetupTimeout) return error.message;
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Microphone permission was blocked. Allow it in this site’s browser settings, then tap Join voice.';
  if (name === 'NotFoundError') return 'No microphone was found. Connect or enable a microphone, then tap Join voice.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The phone or browser could not open the microphone. Close other apps using it, then tap Join voice.';
  return 'Voice could not connect. Tap Join voice to retry.';
}
