import manifestData from '../../client/public/animations/manifest.json';
import type { Appearance } from './appearance';
/** Imported motion is separate from the game's authored procedural animations. */
export interface ImportedClip {
  id: string;
  name: string;
  duration: number;
  sampleRate: number;
  loop: boolean;
  status: 'blocked' | 'baked-unverified' | 'verified';
  sourceSha256: string;
  blocker?: string;
  targets: Record<string, { url: string; sha256: string; targetSha256: string }>;
}
export interface ImportedPair {
  id: string;
  label: string;
  playerClip: string;
  residentClip: string;
  status: 'unverified' | 'verified';
  /** Target-specific placement must not be reused for a differently proportioned resident. */
  residentTargets?: string[];
  playerTargets?: string[];
  /** Measured placement, in the player's local meter coordinates. */
  placement?: { x: number; z: number; yaw: number };
}
export interface ImportedManifest { schemaVersion: 1; revision: string; clips: ImportedClip[]; pairs: ImportedPair[] }
// JSON inference represents role-specific absent keys as optional undefined;
// the catalog uses sparse target records, validated by source acceptance.
export const IMPORTED_ANIMATIONS = manifestData as unknown as ImportedManifest;
export const IMPORTED_ANIMATION_CAPABILITY='unity-v1:'+IMPORTED_ANIMATIONS.revision;
export function importedAvatarTarget(appearance:Appearance):string {
  return appearance.character ? 'player-'+appearance.character : appearance.body==='female'?'player-woman':'player-base';
}

/** Fail closed on missing assets/placement. Timing equality alone never proves a pair. */
export function verifiedImportedPair(manifest: ImportedManifest, id: unknown, playerTarget: string, residentTarget: string) {
  if (typeof id !== 'string') return;
  const pair=manifest.pairs.find(p=>p.id===id && p.status==='verified');
  if(pair?.playerTargets&&!pair.playerTargets.includes(playerTarget))return;
  if (pair?.residentTargets && !pair.residentTargets.includes(residentTarget)) return;
  if (!pair?.placement || ![pair.placement.x,pair.placement.z,pair.placement.yaw].every(Number.isFinite)) return;
  const player=manifest.clips.find(c=>c.id===pair.playerClip && c.status==='verified');
  const resident=manifest.clips.find(c=>c.id===pair.residentClip && c.status==='verified');
  if (!player || !resident || !player.loop || !resident.loop || player.duration<=0 || player.duration!==resident.duration ||
      player.sampleRate!==resident.sampleRate || !player.targets[playerTarget] || !resident.targets[residentTarget]) return;
  return {pair,player,resident,placement:pair.placement};
}
