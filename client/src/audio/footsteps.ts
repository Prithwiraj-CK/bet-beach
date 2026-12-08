export type Foot = 'left' | 'right';
export interface FootContact { phase: number; foot: Foot }
export interface Footstep { foot: Foot; running: boolean; crouched: boolean }

const listeners = new Set<(step: Footstep) => void>();
export function onFootstep(listener: (step: Footstep) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function playFootstep(step: Footstep): void {
  for (const listener of listeners) listener(step);
}

/** Observe the rendered animation phase, rather than guessing cadence from metres travelled. */
export class FootstepClock {
  private previous?: { gait: number; phase: number; revision: number };
  update(gait: number, phase: number, contacts: readonly FootContact[], revision: number, dt: number, moving: boolean): Foot[] {
    const previous = this.previous;
    this.previous = moving ? { gait, phase, revision } : undefined;
    if (!moving || !previous || previous.gait !== gait || previous.revision !== revision || dt <= 0 || dt > .25) return [];
    const advance = (phase - previous.phase + 1) % 1;
    // A reset, correction or background-tab pause must not replay missed footsteps.
    if (advance > .5) return [];
    return contacts.filter(contact => {
      const distance = (contact.phase - previous.phase + 1) % 1;
      return distance > 1e-7 && distance <= advance + 1e-7;
    }).sort((a,b) => (a.phase-previous.phase+1)%1 - (b.phase-previous.phase+1)%1).map(contact => contact.foot);
  }
}

/** Remove each take's leading silence; preserve its tail within the existing sound-bank slot. */
export function footstepSlices(samples: Float32Array, rate: number, slot = .24): { offset: number; duration: number }[] {
  return Array.from({length:8}, (_,take) => {
    const start=Math.round(take*slot*rate), end=Math.min(samples.length,Math.round((take+1)*slot*rate));
    let peak=0;
    for(let i=start;i<end;i++) peak=Math.max(peak,Math.abs(samples[i]));
    let onset=start;
    if(peak>0) while(onset<end && Math.abs(samples[onset])<peak*.08) onset++;
    const offset=Math.max(start,onset-Math.round(.002*rate));
    return {offset:offset/rate,duration:Math.max(0,(end-offset)/rate)};
  });
}
