import { useEffect, useMemo, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Appearance, Resident } from '@afterlife/shared';
import { playerColourWeights } from './tintPlayer';
import { warmRig } from './warmRig';
import type { Wardrobe } from './realisticAssets';
import { useUI } from '../store';
import { BONES, HIPS_HEIGHT, buildRig, type AvatarMotion, type BoneName, type Rig } from './rig';
import { resortPresence } from './resortPresence';

export const realisticPreview = new URLSearchParams(window.location.search).get('avatars') !== 'classic';

export function useAvatarRig(appearance: Appearance, low: boolean, playerModel = false, resident?: Resident, enabled = true, localEntry = false) {
  const renderer = useThree((state) => state.gl);
  const scene = useThree((state) => state.scene);
  const camera = useThree((state) => state.camera);
  const character = resident?.rigAsset ?? (playerModel ? (appearance.character ? 'player-' + appearance.character : appearance.body === 'female' ? 'player-woman' : 'player-base') : appearance.body);
  const file = character + (low ? '-low' : '');
  const [asset, setAsset] = useState<{ file: string; model: THREE.Group; motion: AvatarMotion }>();
  const [failedFile, setFailedFile] = useState<string>();
  useEffect(() => {
    if (!enabled || (!playerModel && !realisticPreview)) return;
    let active = true;
    const load = () => {
      if (!active) return;
      const started = performance.now();
      if (localEntry) { renderer.domElement.dataset.avatarFile = file; renderer.domElement.dataset.avatarStage = 'downloading'; useUI.getState().set({avatarStage:'downloading'}); }
      void import('./realisticAssets').then(async ({ loadModel, motion }) => {
        const model = await loadModel(renderer, file);
        if (active) {
          if (localEntry) { renderer.domElement.dataset.avatarLoadMs = String(Math.round(performance.now() - started)); renderer.domElement.dataset.avatarStage = 'fitting'; useUI.getState().set({avatarStage:'fitting'}); }
          setAsset({ file, model, motion });
        }
      }).catch(() => { if (active) { setFailedFile(file); if (localEntry) useUI.getState().set({avatarStage:'error'}); } });
    };
    load();
    return () => { active = false; };
  }, [renderer, file, playerModel, enabled, resident, localEntry]);
  const available = asset && (asset.file === file || asset.file === character || asset.file === character + '-low') ? asset : undefined;
  const proxy = useMemo(() => buildRig(appearance), [appearance]);
  const rig = useMemo(() => {
    if (!available) return proxy;
    const started = performance.now();
    const model = createRig(available.model, available.motion, appearance, undefined, playerModel, available.file);
    if (localEntry) renderer.domElement.dataset.avatarFitMs = String(Math.round(performance.now() - started));
    return model;
  }, [available, appearance, playerModel, proxy, localEntry, renderer]);
  useEffect(() => () => { if (rig.update) rig.dispose(); }, [rig]);
  const [warmed, setWarmed] = useState<Rig>();
  useEffect(() => {
    if (!enabled || !rig.update || warmed === rig) return;
    let active = true;
    const started = performance.now();
    if (localEntry) { renderer.domElement.dataset.avatarStage = 'gpu'; useUI.getState().set({avatarStage:'gpu'}); }
    // Island lighting replaces the materials: apply it first, or they are all built again on first sight.
    const unlight = resortPresence(rig);
    let prepared = false;
    const warming = warmRig(renderer, rig.root, camera, scene, () => active)
      .then(() => { if (active) { prepared = true; if (localEntry) { renderer.domElement.dataset.avatarWarmMs = String(Math.round(performance.now() - started)); renderer.domElement.dataset.avatarStage = 'ready'; useUI.getState().set({avatarStage:'ready'}); } setWarmed(rig); } })
      .catch(() => { if (active) { prepared = true; setWarmed(rig); } });
    // If this is abandoned part-way, restore only once nothing is still being built.
    return () => { active = false; if (!prepared) void warming.finally(() => unlight()); };
  }, [renderer, camera, scene, rig, resident, enabled, warmed, localEntry]);
  const status = available ? (playerModel && !rig.update ? 'error' : rig.update && warmed !== rig ? 'loading' : 'ready')
    : failedFile === file ? 'error' : 'loading';
  return { rig: rig.update && warmed !== rig ? proxy : rig, status } as const;
}

const parents = {
  spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  leftUpperArm: 'chest', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
  rightUpperArm: 'chest', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
  leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg',
  rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg',
} as const satisfies Record<Exclude<BoneName, 'hips'>, BoneName>;

// The source is skinned in an A pose. Bring the limb and its twist into a neutral pose
// before measuring its joints so -Y drives both the control skeleton and the hand solver.
function aim(neutral: THREE.Bone, end: THREE.Bone, direction: THREE.Vector3) {
  const rotation = neutral.getWorldQuaternion(new THREE.Quaternion());
  const parent = neutral.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
  const axis = end.getWorldPosition(new THREE.Vector3())
    .sub(neutral.getWorldPosition(new THREE.Vector3())).normalize();
  const correction = new THREE.Quaternion().setFromUnitVectors(axis, direction);
  neutral.quaternion.copy(parent.multiply(correction.multiply(rotation)));
  neutral.updateWorldMatrix(false, true);
}

interface Joint {
  object: THREE.Object3D;
  parent: Joint | undefined;
  rotation: THREE.Quaternion;
  control: BoneName | undefined;
  neutral: THREE.Quaternion;
}

export function createRig(
  template: THREE.Group, motion: AvatarMotion, appearance: Appearance, wardrobe: Wardrobe | undefined, playerModel: boolean,
  asset: string,
): Rig {
  const model = clone(template);
  const importedRoot = new THREE.Group();
  const importedNodes = new Map<string,THREE.Object3D>();
  model.traverse(node=>{if(node.name)importedNodes.set(node.name,node);});
  const nativeMotion = {asset,root:importedRoot,nodes:importedNodes,active:false};
  const root = new THREE.Group();
  root.name = playerModel ? 'player-base-avatar' : 'realistic-avatar';
  const native = {} as Record<BoneName, THREE.Bone>;
  for (const name of BONES) {
    const bone = model.getObjectByName(name) as THREE.Bone | undefined;
    if (!bone?.isBone) return buildRig(appearance);
    native[name] = bone;
    bone.name = 'source_' + name;
  }

  const down = new THREE.Vector3(0, -1, 0);
  for (const side of ['left', 'right'] as const) {
    aim(native[`${side}UpperArm`], native[`${side}LowerArm`], down);
    aim(native[`${side}LowerArm`], native[`${side}Hand`], down);
    const slightOut = new THREE.Vector3(side === 'left' ? 0.06 : -0.06, -1, 0).normalize();
    aim(native[`${side}UpperLeg`], native[`${side}LowerLeg`], slightOut);
    aim(native[`${side}LowerLeg`], native[`${side}Foot`], down);
  }

  const bones = {} as Record<BoneName, THREE.Bone>;
  const rest = {} as Record<BoneName, THREE.Vector3>;
  for (const name of BONES) {
    const control = new THREE.Bone();
    control.name = name;
    bones[name] = control;
    rest[name] = native[name].getWorldPosition(new THREE.Vector3());
    if (name === 'hips') {
      root.add(control);
      control.position.y = HIPS_HEIGHT;
    } else {
      const parent = parents[name];
      bones[parent].add(control);
      control.position.copy(rest[name]).sub(rest[parent]);
    }
  }
  // Animation tracks address this canonical hip height. Align the control joints
  // with the skinned body by translating the control rig's enclosing object.
  const controls = new THREE.Group();
  controls.position.copy(rest.hips);
  controls.position.y -= HIPS_HEIGHT;
  root.add(controls);
  controls.add(bones.hips);
  root.add(importedRoot);
  importedRoot.add(model);
  const headTop = new THREE.Object3D();
  headTop.position.set(0, 0.24, 0);
  bones.head.add(headTop);

  const materials: THREE.Material[] = [];
  const tintedMeshes: THREE.BufferGeometry[] = [];
  const skeletons = new Map<THREE.Matrix4[], THREE.Skeleton>();
  const unused: THREE.Object3D[] = [];
  const face: { weights: number[]; blink: number; mouth: number }[] = [];
  let jacketHem: { weights: number[]; lift: number; sway: number } | undefined;
  model.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    if (playerModel) {
      const tinted = paintPlayer(mesh, appearance);
      if (tinted) {
        tintedMeshes.push(tinted.geometry);
        materials.push(tinted.material);
      }
    }
    const name = mesh.name;
    let color = '';
    if (appearance.character === 'riya' && name === 'Riya_Long_Wavy_Hair') {
      color = appearance.hairColor;
    } else if (name.startsWith('Skin_')) {
      mesh.visible = name === 'Skin_' + appearance.top;
      color = appearance.skin;
    } else if (name.startsWith('Hair_')) {
      mesh.visible = name === 'Hair_' + appearance.hairStyle;
      color = appearance.hairColor;
    } else if (name.startsWith('Top_')) {
      mesh.visible = name === 'Top_' + appearance.top;
      color = appearance.topColor;
    } else if (name === 'Brows' || name === 'HairCap') color = appearance.hairColor;
    else if (name === 'Trousers') color = appearance.bottomColor;
    else if (name === 'Shoes') color = appearance.shoeColor;
    if (!mesh.visible) {
      unused.push(mesh);
      return;
    }
    const key = mesh.skeleton.boneInverses;
    const skeleton = skeletons.get(key);
    if (skeleton) mesh.skeleton = skeleton;
    else skeletons.set(key, mesh.skeleton);
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    if (color || name === 'Eyes') {
      const material = (mesh.material as THREE.MeshStandardMaterial).clone();
      materials.push(material);
      mesh.material = material;
      if (color) material.color.set(color);
      if (appearance.character === 'riya' && name === 'Riya_Long_Wavy_Hair') {
        material.roughness = .53;
      } else if (name.startsWith('Skin_')) {
        material.color.multiply(skinTint);
        material.roughness = 0.57;
      } else if (name === 'HairCap') {
        material.roughness = 0.68;
      } else if (name.startsWith('Hair_') || name === 'Brows') {
        if (material.map) {
          if (name === 'Brows') material.color.lerp(white, 0.14);
          material.transparent = false;
          material.alphaTest = 0.19;
          material.roughness = name === 'Brows' ? 0.83 : 0.56;
        }
      } else if (name === 'Eyes') {
        material.roughness = 0.24;
      } else {
        const fabric = name.startsWith('Top_') ? wardrobe?.[appearance.top] :
          name === 'Trousers' ? wardrobe?.tee : name === 'Shoes' ? wardrobe?.shoes : undefined;
        if (fabric) {
          material.map = fabric.albedo;
          material.normalMap = fabric.normal ?? null;
          material.normalScale.setScalar(name === 'Shoes' ? 0.61 : 0.72);
        }
      }
    }
    const dictionary = mesh.morphTargetDictionary;
    const weights = mesh.morphTargetInfluences;
    if (dictionary && weights) {
      if (dictionary.hem !== undefined && dictionary.hemSway !== undefined) {
        jacketHem = { weights, lift: dictionary.hem, sway: dictionary.hemSway };
      }
      if (dictionary.build !== undefined) weights[dictionary.build] = appearance.build;
      if (dictionary.blink !== undefined && dictionary.talk !== undefined) {
        face.push({ weights, blink: dictionary.blink, mouth: dictionary.talk });
      }
    }
  });

  for (const object of unused) object.removeFromParent();

  // Keep each source bone's imported axis orientation and twist. Apply the control
  // pose in model space, then convert back to the corresponding glTF parent space.
  const pose = {} as Record<BoneName, THREE.Quaternion>;
  for (const name of BONES) pose[name] = new THREE.Quaternion();
  const rotations: Joint[] = [];
  const joints = new Map<THREE.Object3D, Joint>();
  const marked = new Map<THREE.Object3D, BoneName>(BONES.map((name) => [native[name], name]));
  const transforms = new Set<THREE.Object3D>();
  for (const bone of Object.values(native)) {
    for (let node: THREE.Object3D | null = bone; node && node !== model; node = node.parent) transforms.add(node);
  }
  model.traverse((object) => {
    if (!transforms.has(object)) return;
    const parent = object.parent ? joints.get(object.parent) : undefined;
    const rotation = parent ? parent.rotation.clone().multiply(object.quaternion) : object.quaternion.clone();
    const joint = { object, parent, rotation, control: marked.get(object), neutral: rotation.clone() };
    joints.set(object, joint);
    rotations.push(joint);
  });
  const hipsPosition = native.hips.position.clone();
  // Some imported armatures store their bone distances in centimeters. Convert the
  // control rig's hip displacement in meters through the source parent's full transform.
  native.hips.parent!.updateWorldMatrix(true, false);
  const hipsParentInverse = new THREE.Matrix3().setFromMatrix4(native.hips.parent!.matrixWorld).invert();
  const hipsUp = new THREE.Vector3(0, 1, 0).applyMatrix3(hipsParentInverse);
  const inverse = new THREE.Quaternion();
  const blinkOffset = Math.random() * 4;
  let clock = 0;
  let mouth = 0;

  const width = playerModel ? THREE.MathUtils.lerp(0.92, 1.08, appearance.build) : 1;
  const depth = playerModel ? THREE.MathUtils.lerp(0.96, 1.06, appearance.build) : 1;
  root.scale.set(width, 1, depth).multiplyScalar(appearance.height);
  let hem = 0, hemVelocity = 0;
  let sway = 0, swayVelocity = 0;
  const update = (dt: number, level: number, clothForce = 0, clothSway = 0) => {
    if (jacketHem) {
      const time = Math.min(dt, 1 / 30);
      hemVelocity += (44 * (clothForce - hem) - 8 * hemVelocity) * time;
      hem = THREE.MathUtils.clamp(hem + hemVelocity * time, -0.35, 1);
      swayVelocity += (52 * (clothSway - sway) - 8.6 * swayVelocity) * time;
      sway = THREE.MathUtils.clamp(sway + swayVelocity * time, -1, 1);
      jacketHem.weights[jacketHem.lift] = hem;
      jacketHem.weights[jacketHem.sway] = sway;
    }
    if (!nativeMotion.active) {
      for (const name of BONES) {
        const rotation = pose[name].copy(bones[name].quaternion);
        if (name !== 'hips') rotation.premultiply(pose[parents[name]]);
      }
      native.hips.position.copy(hipsPosition).addScaledVector(hipsUp, bones.hips.position.y - HIPS_HEIGHT);
      for (const joint of rotations) {
        if (joint.control) {
          joint.rotation.copy(pose[joint.control]).multiply(joint.neutral);
          joint.object.quaternion.copy(joint.rotation);
          if (joint.parent) joint.object.quaternion.premultiply(inverse.copy(joint.parent.rotation).invert());
        } else {
          joint.rotation.copy(joint.object.quaternion);
          if (joint.parent) joint.rotation.premultiply(joint.parent.rotation);
        }
      }
    }
    clock += dt;
    const sinceBlink = (clock + blinkOffset) % 4.3;
    const blink = sinceBlink < 0.18 ? Math.sin(Math.PI * sinceBlink / 0.18) ** 2 : 0;
    mouth = THREE.MathUtils.damp(mouth, THREE.MathUtils.clamp((level - 0.012) * 12, 0, 0.8), 16, dt);
    for (const target of face) {
      target.weights[target.blink] = blink;
      target.weights[target.mouth] = mouth;
    }
  };
  update(0, 0);
  return {
    root, bones, headTop, hipOffsetY: controls.position.y, motion, nativeMotion, update,
    dispose: () => {
      for (const material of materials) material.dispose();
      for (const geometry of tintedMeshes) geometry.dispose();
      for (const skeleton of skeletons.values()) skeleton.dispose();
    },
  };
}

const baseSkin = new THREE.Color('#eac0a1');
const skinTint = new THREE.Color(1 / baseSkin.r, 1 / baseSkin.g, 1 / baseSkin.b);
const white = new THREE.Color('#ffffff');

// COLOR_0 on the Grab3D exports stores skin, hair, top and shorts weights.
// Share the geometry buffers between avatars. Each appearance only adds its own color stream.
function paintPlayer(mesh: THREE.SkinnedMesh, appearance: Appearance) {
  const source = mesh.geometry;
  const mask = source.getAttribute('color');
  if (!mask || (mask.itemSize !== 3 && mask.itemSize !== 4)) return;
  const colors = playerColourWeights(mask, appearance);
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(source.index);
  for (const [name, attribute] of Object.entries(source.attributes)) {
    if (name !== 'color') geometry.setAttribute(name, attribute);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.boundingBox = source.boundingBox;
  geometry.boundingSphere = source.boundingSphere;
  const material = (mesh.material as THREE.MeshStandardMaterial).clone();
  material.vertexColors = true;
  mesh.geometry = geometry;
  mesh.material = material;
  return { geometry, material };
}
