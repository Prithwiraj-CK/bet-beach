import { useEffect, useState } from 'react';
import { startDistrictAudio } from '../audio/district';
import { useUI } from '../game/store';
import { saveSoundEnabled, soundEnabled } from '../audio/preferences';

interface AudioSession {
  context: AudioContext;
  abort: AbortController;
}

function stopAudio({ context, abort }: AudioSession) {
  abort.abort();
  if (context.state !== 'closed') void context.close().catch(() => {});
}

export function DistrictAmbience() {
  const [on, setOn] = useState(() => soundEnabled('ambience'));
  useEffect(() => {
    if (!on) return;
    let session: AudioSession | undefined;
    let disposed = false;
    const failed = () => {
      if (disposed || session?.abort.signal.aborted) return;
      if (session) stopAudio(session);
      setOn(false);
      useUI.getState().toast('Could not start resort sound.', 'warn');
    };
    const start = () => {
      if (disposed) return;
      try {
        if (!session) {
          session = { context: new AudioContext({ latencyHint: 'interactive' }), abort: new AbortController() };
          void startDistrictAudio(session.context, session.abort.signal).catch(failed);
        }
        // Resume inside the gesture, including after the browser suspends audio.
        if (session.context.state !== 'running') void session.context.resume().catch(() => {});
      } catch { failed(); }
    };
    window.addEventListener('pointerdown', start, { passive: true });
    window.addEventListener('keydown', start, { passive: true });
    if (navigator.userActivation?.hasBeenActive) start();
    return () => {
      disposed = true;
      window.removeEventListener('pointerdown', start);
      window.removeEventListener('keydown', start);
      if (session) stopAudio(session);
    };
  }, [on]);

  const toggle = () => {
    saveSoundEnabled('ambience', !on);
    setOn(!on);
  };

  return <button className="link avatar-edit" type="button" aria-pressed={on} onClick={toggle}>
    Footstep sounds {on ? 'on' : 'off'}
  </button>;
}
