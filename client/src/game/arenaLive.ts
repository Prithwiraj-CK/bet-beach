import { create } from 'zustand';
import { arenaPadAt, type ArenaSide } from '@afterlife/shared';
import { local, remotes } from './state';
import { useUI } from './store';

/** Who is standing on YES and NO right now, counted from everyone's positions in the scene. */
interface ArenaLive {
  crowd: { yes: number; no: number };
  /** The pad this player stands on. */
  pad: ArenaSide | null;
  set: (patch: Partial<Omit<ArenaLive, 'set'>>) => void;
}

export const useArenaLive = create<ArenaLive>((set) => ({ crowd: { yes: 0, no: 0 }, pad: null, set: (patch) => set(patch) }));

export function countCrowd() {
  if (useUI.getState().zone !== 'sol-resort') return;
  const crowd = { yes: 0, no: 0 };
  const pad = arenaPadAt(local.rx, local.rz);
  if (pad) crowd[pad]++;
  for (const r of remotes.values()) {
    const side = arenaPadAt(r.rx, r.rz);
    if (side) crowd[side]++;
  }
  const s = useArenaLive.getState();
  if (s.crowd.yes !== crowd.yes || s.crowd.no !== crowd.no || s.pad !== pad) s.set({ crowd, pad });
}

/** Where a player is drawn, by name; this player when it is them. */
export function playerPosition(name: string, mine: boolean): { x: number; z: number } | null {
  if (mine) return { x: local.rx, z: local.rz };
  const ui = useUI.getState();
  const id = Object.entries(ui.players).find(([, p]) => p.name === name)?.[0];
  const r = id != null ? remotes.get(Number(id)) : undefined;
  return r ? { x: r.rx, z: r.rz } : null;
}
