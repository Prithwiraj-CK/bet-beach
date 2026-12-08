import {AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3} from 'three';
import type {Rig} from './rig';
import {gaitSpeed} from './gaitSpeed';

/** Exaggerate each listed joint's motion about its own average pose. */
export function amplifyClip(clip: AnimationClip, factors: Record<string, number>): AnimationClip {
  const tracks = clip.tracks.map(track => {
    const factor = factors[track.name.replace('.quaternion', '')];
    if (!factor || !track.name.endsWith('.quaternion') || track.times.length < 2) return track.clone();
    const values = Array.from(track.values), q = new Quaternion(), mean = new Quaternion(0, 0, 0, 0), first = new Quaternion().fromArray(values, 0);
    for (let i = 0; i < values.length; i += 4) {
      q.fromArray(values, i);
      const sign = q.dot(first) < 0 ? -1 : 1;
      mean.set(mean.x + q.x * sign, mean.y + q.y * sign, mean.z + q.z * sign, mean.w + q.w * sign);
    }
    mean.normalize();
    const inverse = mean.clone().invert(), axis = new Vector3();
    for (let i = 0; i < values.length; i += 4) {
      q.fromArray(values, i);
      const change = inverse.clone().multiply(q);
      if (change.w < 0) change.set(-change.x, -change.y, -change.z, -change.w);
      const angle = 2 * Math.acos(Math.min(1, change.w)), length = Math.hypot(change.x, change.y, change.z);
      if (length > 1e-6) change.setFromAxisAngle(axis.set(change.x, change.y, change.z).divideScalar(length), angle * factor);
      mean.clone().multiply(change).toArray(values, i);
    }
    return new QuaternionKeyframeTrack(track.name, Array.from(track.times), values);
  });
  return new AnimationClip(clip.name + ' (resort)', clip.duration, tracks);
}

/**
 * The captured walk covers about 0.8 m/s, yet players move at 2.4 m/s, so the
 * feet skated. Lengthen the stride, then play it at the speed it really covers
 * on this body. The captured run already matches well and is left alone.
 */
export function resortGait(rig: Rig, walk: AnimationClip) {
  const longer = amplifyClip(walk, {leftUpperLeg: 1.5, rightUpperLeg: 1.5, leftLowerLeg: 1.12, rightLowerLeg: 1.12, leftUpperArm: 1.35, rightUpperArm: 1.35});
  return {walk: longer, walkSpeed: gaitSpeed(rig, longer).speed * rig.root.scale.y};
}
