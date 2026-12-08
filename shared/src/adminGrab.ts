import type { ZoneId } from './zones';
import type { Box } from './world';

export interface CharacterPlacement { id: number; zone: ZoneId; x: number; z: number; ry: number; level: number; heldBy?: number }
export interface CharacterGrab { owner: number; target: number; zone: ZoneId; name: string; radius?:number }
export interface AdminGrabState { placements: CharacterPlacement[]; grab: CharacterGrab | null }
export const ADMIN_GRAB_RANGE = 12;
/** The same footprint is used when choosing a landing and after releasing the character. */
export function characterFootprint(p: Pick<CharacterPlacement,'x'|'z'>): Box {
  return {minX:p.x-.32,minZ:p.z-.32,maxX:p.x+.32,maxZ:p.z+.32};
}
export function placedCharacterBoxes(zone: ZoneId, placements: readonly CharacterPlacement[], exclude?:number): Box[] {
  return placements.filter(p => p.zone === zone && p.heldBy === undefined && p.id!==exclude).map(characterFootprint);
}
