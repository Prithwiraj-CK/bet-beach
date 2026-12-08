import * as THREE from 'three';
import { Anim } from '@afterlife/shared';
import type { AnimId } from '@afterlife/shared';
import type { Rig } from './rig';
import { solveTwoBone } from './ik';

const target = new THREE.Vector3();
const bend = new THREE.Vector3();
const rotation = new THREE.Quaternion();
const neutral = new THREE.Quaternion();
const sides = [['left', 1], ['right', -1]] as const;

export const isClubDance = (anim: AnimId) => anim === Anim.Twerk || anim === Anim.BarDance || anim === Anim.PoleDance;

/** Fix contacts in world space after sampling the clip. Shared temporaries avoid frame allocations. */
export function applyDanceContacts(rig: Rig, anim: AnimId, x: number, y: number, z: number, yaw: number, elapsed: number) {
  if (!isClubDance(anim)) return;
  rig.root.updateWorldMatrix(true, true);
  const scale = rig.root.scale.y;
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  const stance = anim === Anim.Twerk ? .18 : .13;
  for (const [side, sign] of sides) {
    const lateral = sign * stance * scale;
    target.set(x + lateral * cos, y + .095 * scale, z - lateral * sin);
    bend.set(target.x + sin * .8, y + .6 * scale, target.z + cos * .8);
    const upper = rig.bones[`${side}UpperLeg`];
    const lower = rig.bones[`${side}LowerLeg`];
    const foot = rig.bones[`${side}Foot`];
    solveTwoBone(upper, lower, foot, target, bend, 1);
    foot.parent!.getWorldQuaternion(rotation).invert();
    neutral.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    foot.quaternion.copy(rotation.multiply(neutral));
  }
  if (anim === Anim.Twerk) {
    // Rest hands on thighs while the pelvis and knees pulse.
    for (const [side, sign] of sides) {
      const lateral = sign * .17 * scale, ahead = .23 * scale;
      target.set(x + lateral * cos + ahead * sin, y + (.65 + .012 * Math.cos(elapsed / .6 * Math.PI * 4)) * scale, z - lateral * sin + ahead * cos);
      bend.set(x + sign * .48 * cos, y + 1.0 * scale, z - sign * .48 * sin + .16 * cos);
      solveTwoBone(rig.bones[`${side}UpperArm`], rig.bones[`${side}LowerArm`], rig.bones[`${side}Hand`], target, bend, 1);
    }
  }
}
