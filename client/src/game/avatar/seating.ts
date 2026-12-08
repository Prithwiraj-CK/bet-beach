import type { Seat } from '@afterlife/shared';
import * as T from 'three';
import type {Rig} from './rig';
import {solveTwoBone} from './ik';
const hip=new T.Vector3(),target=new T.Vector3(),pole=new T.Vector3(),forward=new T.Vector3(),rotation=new T.Quaternion(),parent=new T.Quaternion();

/** Network coordinates remain the seat anchor; the render pose can sit at its front edge. */
export function seatAt(seats: readonly Seat[], x: number, z: number): Seat | undefined {
  return seats.find(seat => Math.abs(seat.x - x) < .06 && Math.abs(seat.z - z) < .06);
}
export function seatedOffset(seat: Seat, defaultHeight: number) {
  const forward = seat.forward ?? 0;
  return { x: Math.sin(seat.ry) * forward, y: (seat.height ?? defaultHeight) - defaultHeight, z: Math.cos(seat.ry) * forward };
}

/** Feet land in front of low chairs; high stools retain a natural hanging leg. */
export function seatedFeet(rig:Rig,seat:Seat,yaw:number,floor:number){
  if((seat.height??.48)>.65)return;
  const b=rig.bones,scale=rig.root.scale.y;forward.set(Math.sin(yaw),0,Math.cos(yaw));
  for(const side of ['left','right'] as const){
    b[`${side}UpperLeg`].getWorldPosition(hip);
    target.copy(hip).addScaledVector(forward,(seat.feetForward??.50)*scale);target.y=floor+.065*scale;
    pole.copy(hip).addScaledVector(forward,.70*scale);
    solveTwoBone(b[`${side}UpperLeg`],b[`${side}LowerLeg`],b[`${side}Foot`],target,pole,1);
    rig.root.getWorldQuaternion(rotation);b[`${side}LowerLeg`].getWorldQuaternion(parent).invert();
    b[`${side}Foot`].quaternion.copy(parent.multiply(rotation));b[`${side}Foot`].updateMatrixWorld(true);
  }
}
