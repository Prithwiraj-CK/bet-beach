import { emptyVillaTV, tvHasTimeline, tvPosition } from '@afterlife/shared';
import type { TVControl, VillaTVState } from '@afterlife/shared';

export function changeVillaTV(tv: VillaTVState, control: TVControl, tick: number): VillaTVState | undefined {
  if (control.revision !== tv.revision || (!tv.source && control.operation !== 'load' && control.operation !== 'stop')) return;
  if (!tvHasTimeline(tv.source) && (control.operation === 'seek' || control.operation === 'loop')) return;
  const next = { ...tv, position: Math.min(86400, tvPosition(tv, tick)), startedTick: tick, revision: tv.revision + 1 };
  switch (control.operation) {
    case 'load': return { ...next, source: control.source, position: 0, playing: true };
    case 'play': return { ...next, playing: true };
    case 'pause': return { ...next, playing: false };
    case 'seek': return { ...next, position: control.position };
    case 'restart': return { ...next, position: 0, playing: true };
    case 'stop': return { ...emptyVillaTV(), revision: next.revision };
    case 'loop': return { ...next, loop: control.loop };
  }
}
