import { residentsIn } from '@afterlife/shared';
import type { CharacterPlacement, ZoneId } from '@afterlife/shared';

/** The resort's staff the owner can pick up and place, nearest first. */
export function nearbyAdminCharacters(zone: ZoneId, origin: {x:number; z:number}, placement: (id:number)=>CharacterPlacement|undefined) {
  return residentsIn(zone).map(person=>{
    const pose = placement(person.id) ?? person;
    return {id:person.id, name:person.name, distance:Math.hypot(pose.x-origin.x,pose.z-origin.z)};
  }).filter(person=>person.distance<=12).sort((a,b)=>a.distance-b.distance);
}
