/**
 * A humanoid skeleton built from THREE.Bone objects with VRM humanoid bone names, with rigid
 * body-part meshes parented to the bones. Animation clips and IK only address bones by name, so an
 * artist-made glTF/VRM avatar with the same bone names can replace this body without code changes.
 *
 * Rest pose: standing, arms hanging straight down, facing +z. Limbs extend along the bone's -Y.
 */
import * as THREE from 'three';
import type { AnimId, Appearance } from '@afterlife/shared';
import type { NativeMotionTarget } from './importedPlayback';

export const BONES = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'leftUpperArm', 'leftLowerArm', 'leftHand',
  'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
] as const;
export type BoneName = (typeof BONES)[number];

export const HIPS_HEIGHT = 0.95;
export const UPPER_ARM = 0.28;
export const LOWER_ARM = 0.25;
export const UPPER_LEG = 0.43;
export const LOWER_LEG = 0.42;

export interface AvatarMotion {
  clips: Record<AnimId, THREE.AnimationClip>;
  hold: Record<'left' | 'right', THREE.AnimationClip>;
}

export interface Rig {
  root: THREE.Group;
  bones: Record<BoneName, THREE.Bone>;
  /** World-space head-top anchor for nameplates and voice. */
  headTop: THREE.Object3D;
  /** Difference between the rendered and animated hip heights in model space. */
  hipOffsetY?: number;
  motion?: AvatarMotion;
  nativeMotion?: NativeMotionTarget;
  update?: (dt: number, level: number, clothForce?: number, clothSway?: number) => void;
  dispose: () => void;
}

const materialCache = new Map<string, THREE.MeshStandardMaterial>();
function mat(color: string, roughness = 0.78): THREE.MeshStandardMaterial {
  const k = `${color}:${roughness}`;
  let m = materialCache.get(k);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness, metalness: 0 });
    materialCache.set(k, m);
  }
  return m;
}

const geo = {
  capsule: new Map<string, THREE.CapsuleGeometry>(),
  sphere: new THREE.SphereGeometry(1, 20, 14),
  hemi: new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 12),
};
function capsule(r: number, len: number): THREE.CapsuleGeometry {
  const k = `${r}:${len}`;
  let g = geo.capsule.get(k);
  if (!g) {
    g = new THREE.CapsuleGeometry(r, len, 6, 12);
    geo.capsule.set(k, g);
  }
  return g;
}

function mesh(g: THREE.BufferGeometry, m: THREE.Material, pos: [number, number, number], scale: [number, number, number] = [1, 1, 1]): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.position.set(...pos);
  o.scale.set(...scale);
  o.castShadow = true;
  o.receiveShadow = false;
  return o;
}

export function buildRig(a: Appearance): Rig {
  const root = new THREE.Group();
  root.name = 'avatar';
  const bones = {} as Record<BoneName, THREE.Bone>;
  const bone = (name: BoneName, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    bones[name] = b;
    return b;
  };

  const female = a.body === 'female';
  const broad = 1 + a.build * 0.22;
  const shoulder = (female ? 0.151 : 0.184) * broad;
  const hip = (female ? 0.111 : 0.092) * (1 + a.build * 0.09);
  const hips = bone('hips', root, 0, HIPS_HEIGHT, 0);
  const spine = bone('spine', hips, 0, 0.1, 0);
  const chest = bone('chest', spine, 0, 0.18, 0);
  const neck = bone('neck', chest, 0, 0.22, 0);
  const head = bone('head', neck, 0, 0.08, 0);
  const lUA = bone('leftUpperArm', chest, shoulder, 0.17, 0);
  const lLA = bone('leftLowerArm', lUA, 0, -UPPER_ARM, 0);
  const lH = bone('leftHand', lLA, 0, -LOWER_ARM, 0);
  const rUA = bone('rightUpperArm', chest, -shoulder, 0.17, 0);
  const rLA = bone('rightLowerArm', rUA, 0, -UPPER_ARM, 0);
  const rH = bone('rightHand', rLA, 0, -LOWER_ARM, 0);
  const lUL = bone('leftUpperLeg', hips, hip, -0.05, 0);
  const lLL = bone('leftLowerLeg', lUL, 0, -UPPER_LEG, 0);
  const lF = bone('leftFoot', lLL, 0, -LOWER_LEG, 0);
  const rUL = bone('rightUpperLeg', hips, -hip, -0.05, 0);
  const rLL = bone('rightLowerLeg', rUL, 0, -UPPER_LEG, 0);
  const rF = bone('rightFoot', rLL, 0, -LOWER_LEG, 0);

  const skin = mat(a.skin, 0.62);
  const top = mat(a.topColor);
  const bottom = mat(a.bottomColor, 0.85);
  const shoe = mat(a.shoeColor, 0.55);
  const hair = mat(a.hairColor, 0.9);
  const dark = mat('#1b1b1d', 0.4);

  // Keep the same animation rest pose with a different silhouette for each body.
  hips.add(mesh(geo.sphere, bottom, [0, 0.01, 0], [(female ? 0.184 : 0.158) * broad, 0.11, female ? 0.129 : 0.113]));
  spine.add(mesh(geo.sphere, top, [0, 0.085, 0], [(female ? 0.107 : 0.135) * broad, 0.16, 0.093]));
  chest.add(mesh(geo.sphere, top, [0, 0.069, female ? 0.012 : 0], [(female ? 0.145 : 0.174) * broad, 0.157, female ? 0.117 : 0.107]));
  for (const direction of [1, -1]) {
    chest.add(mesh(geo.sphere, top, [direction * (shoulder - 0.023), 0.17, 0], [0.068, 0.064, 0.064]));
  }
  if (a.top === 'jacket') {
    // Open jacket: lighter shirt panel at the front and a collar.
    spine.add(mesh(geo.box, mat('#ece8e1'), [0, 0.22, 0.098], [0.1, 0.26, 0.01]));
    chest.add(mesh(capsule(0.03, 0.14), top, [0, 0.2, 0.035], [1, 1, 1]).rotateZ(Math.PI / 2));
  }

  // Neck and head.
  neck.add(mesh(geo.cyl, skin, [0, 0.03, 0], [female ? 0.039 : 0.05, 0.1, female ? 0.039 : 0.05]));
  head.add(mesh(geo.sphere, skin, [0, 0.11, 0.005], [female ? 0.094 : 0.109, female ? 0.122 : 0.127, female ? 0.108 : 0.116]));
  head.add(mesh(geo.sphere, dark, [0.038, 0.125, 0.105], [0.013, 0.016, 0.01]));
  head.add(mesh(geo.sphere, dark, [-0.038, 0.125, 0.105], [0.013, 0.016, 0.01]));
  head.add(mesh(geo.sphere, skin, [0, 0.095, 0.118], [0.016, 0.022, 0.018]));
  addHair(head, a, hair);

  // Arms.
  const sleeve = top;
  const forearm = a.top === 'tee' ? skin : top;
  for (const [ua, la, h] of [[lUA, lLA, lH], [rUA, rLA, rH]] as const) {
    ua.add(mesh(capsule(0.052, UPPER_ARM - 0.1), sleeve, [0, -UPPER_ARM / 2, 0]));
    la.add(mesh(capsule(a.top === 'jacket' ? 0.047 : 0.043, LOWER_ARM - 0.08), forearm, [0, -LOWER_ARM / 2, 0]));
    h.add(mesh(geo.sphere, skin, [0, -0.055, 0.004], [0.04, 0.062, 0.026]));
  }

  // Legs.
  for (const [ul, ll, f] of [[lUL, lLL, lF], [rUL, rLL, rF]] as const) {
    ul.add(mesh(capsule(0.072, UPPER_LEG - 0.12), bottom, [0, -UPPER_LEG / 2, 0]));
    ll.add(mesh(capsule(0.058, LOWER_LEG - 0.1), bottom, [0, -LOWER_LEG / 2, 0]));
    f.add(mesh(geo.box, shoe, [0, -0.035, 0.045], [0.095, 0.07, 0.25]));
  }

  const headTop = new THREE.Object3D();
  headTop.position.set(0, 0.28, 0);
  head.add(headTop);

  root.scale.setScalar(a.height);
  return { root, bones, headTop, dispose: () => root.removeFromParent() };
}

function addHair(head: THREE.Bone, a: Appearance, hair: THREE.Material): void {
  switch (a.hairStyle) {
    case 'buzz':
      head.add(mesh(geo.hemi, hair, [0, 0.125, 0.0], [0.11, 0.11, 0.12]));
      break;
    case 'short':
      head.add(mesh(geo.hemi, hair, [0, 0.12, -0.005], [0.118, 0.13, 0.128]));
      head.add(mesh(geo.sphere, hair, [0, 0.2, 0.06], [0.08, 0.035, 0.06]));
      break;
    case 'long':
      head.add(mesh(geo.hemi, hair, [0, 0.12, -0.005], [0.12, 0.13, 0.13]));
      head.add(mesh(capsule(0.1, 0.16), hair, [0, 0.03, -0.065], [1.12, 1, 0.55]));
      break;
    case 'bun':
      head.add(mesh(geo.hemi, hair, [0, 0.12, -0.005], [0.116, 0.125, 0.126]));
      head.add(mesh(geo.sphere, hair, [0, 0.24, -0.06], [0.055, 0.055, 0.055]));
      break;
    case 'curly':
      head.add(mesh(geo.hemi, hair, [0, 0.12, -0.005], [0.12, 0.13, 0.13]));
      for (let i = 0; i < 9; i++) {
        const ang = (i / 9) * Math.PI * 2;
        head.add(mesh(geo.sphere, hair, [Math.sin(ang) * 0.1, 0.19 + (i % 2) * 0.025, Math.cos(ang) * 0.1 - 0.01], [0.045, 0.045, 0.045]));
      }
      break;
  }
}
