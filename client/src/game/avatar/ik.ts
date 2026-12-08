/**
 * Analytic two-bone IK (shoulder–elbow–hand), blended over the animated pose.
 * Used so hands actually meet in handshakes, high-fives, hugs and hand-holding regardless of
 * the two avatars' heights.
 */
import * as THREE from 'three';

const S = new THREE.Vector3();
const E = new THREE.Vector3();
const H = new THREE.Vector3();
const T = new THREE.Vector3();
const dir = new THREE.Vector3();
const bend = new THREE.Vector3();
const elbow = new THREE.Vector3();
const tmp = new THREE.Vector3();
const parentQ = new THREE.Quaternion();
const want = new THREE.Quaternion();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Rotates `bone` so its child (along local -Y) points along `worldDir`, blended by `weight`. */
function aim(bone: THREE.Object3D, worldDir: THREE.Vector3, weight: number): void {
  bone.parent!.getWorldQuaternion(parentQ);
  tmp.copy(worldDir).normalize().applyQuaternion(parentQ.invert());
  want.setFromUnitVectors(DOWN, tmp);
  bone.quaternion.slerp(want, weight);
  bone.updateMatrixWorld(true);
}

/**
 * @param upper shoulder bone, @param lower elbow bone, @param end hand bone
 * @param target world-space point for the hand, @param pole world-space point the elbow bends toward
 */
export function solveTwoBone(
  upper: THREE.Object3D,
  lower: THREE.Object3D,
  end: THREE.Object3D,
  target: THREE.Vector3,
  pole: THREE.Vector3,
  weight: number,
): void {
  if (weight <= 0.001) return;
  upper.getWorldPosition(S);
  lower.getWorldPosition(E);
  end.getWorldPosition(H);
  const a = S.distanceTo(E);
  const b = E.distanceTo(H);
  dir.subVectors(target, S);
  const d = THREE.MathUtils.clamp(dir.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
  dir.normalize();
  T.copy(S).addScaledVector(dir, d);

  bend.subVectors(pole, S);
  bend.addScaledVector(dir, -bend.dot(dir));
  if (bend.lengthSq() < 1e-8) bend.set(0, -1, 0).addScaledVector(dir, -dir.y);
  bend.normalize();

  const cosA = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  elbow.copy(S).addScaledVector(dir, cosA * a).addScaledVector(bend, sinA * a);

  aim(upper, tmp.subVectors(elbow, S), weight);
  lower.getWorldPosition(E);
  aim(lower, tmp.subVectors(T, E), weight);
}
