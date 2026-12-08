import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { compressedTextures } from '../compressedTextures';
import { Anim, JUMP_TAKEOFF, JUMP_TICKS, JUMP_TOUCHDOWN, TICK_DT } from '@afterlife/shared';
import type { AnimId, Appearance } from '@afterlife/shared';
import locomotion from './motionLibrary.json';
import { clips as proceduralClips, withPlantedStance } from './clips';
import gestures from './motionGestures.json';
import type { AvatarMotion } from './rig';

const assets = import.meta.env.BASE_URL + 'avatars/';
const models = new Map<string, Promise<THREE.Group>>();
const loaders = new Map<string, GLTFLoader>();

// Two fitted morphs approximate the jacket hem lifting in airflow and swaying with lateral motion.
function prepareJacket(model: THREE.Group): THREE.Group {
  const jacket = model.getObjectByName('Top_jacket') as THREE.SkinnedMesh | undefined;
  if (!jacket?.isSkinnedMesh || !jacket.geometry.morphTargetsRelative) return model;
  const geometry = jacket.geometry;
  const targets = geometry.morphAttributes.position;
  if (!targets || !jacket.morphTargetDictionary || !jacket.morphTargetInfluences) return model;
  const position = geometry.getAttribute('position');
  geometry.computeBoundingBox();
  const hem = geometry.boundingBox!.min.y;
  const lift = new Float32Array(position.count * 3);
  const sway = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const weight = (1 - THREE.MathUtils.smoothstep(position.getY(i) - hem, 0, 0.25)) *
      (1 - THREE.MathUtils.smoothstep(Math.abs(x), 0.19, 0.30));
    lift[i * 3] = Math.sign(x) * weight * 0.021;
    lift[i * 3 + 1] = 0.024 * weight;
    lift[i * 3 + 2] = -0.040 * weight;
    sway[i * 3] = weight * 0.033;
    sway[i * 3 + 2] = x * weight * 0.14;
  }
  for (const [name, values] of [['hem', lift], ['hemSway', sway]] as const) {
    const target = new THREE.BufferAttribute(values, 3);
    target.name = name;
    targets.push(target);
    if (geometry.morphAttributes.normal) {
      geometry.morphAttributes.normal.push(new THREE.BufferAttribute(new Float32Array(position.count * 3), 3));
    }
    jacket.morphTargetDictionary[name] = targets.length - 1;
    jacket.morphTargetInfluences.push(0);
  }
  return model;
}

export function loadModel(renderer: THREE.WebGLRenderer, file: string) {
  // The WebGPU renderer updates integer skin attributes for its vertex formats.
  // Keep its geometry and texture transcodes separate from the WebGL creator canvas.
  const backend = 'isWebGPURenderer' in renderer ? 'webgpu' : 'webgl';
  const key = backend + ':' + file;
  const cached = models.get(key);
  if (cached) return cached;
  let loader = loaders.get(backend);
  if (!loader) {
    loader = new GLTFLoader()
      .setDRACOLoader(new DRACOLoader().setDecoderPath(assets + 'draco/'))
      .setKTX2Loader(compressedTextures(renderer));
    loaders.set(backend, loader);
  }
  const suffix = file.startsWith('player-') ? '.glb?v=3' : '.glb?v=2';
  const result = loader.loadAsync(assets + file + suffix).then((gltf) =>
    file.endsWith('-low') ? gltf.scene : prepareJacket(gltf.scene),
  );
  models.set(key, result);
  void result.catch(() => { if (models.get(key) === result) models.delete(key); });
  return result;
}

type Garment = Appearance['top'] | 'shoes';
export type Wardrobe = Partial<Record<Garment, { albedo: THREE.Texture; normal?: THREE.Texture }>>;


interface Poses {
  times: number[];
  rotations: Record<string, number[]>;
  positions?: number[];
}

function makeClip(name: string, poses: Poses, fillIdle: boolean) {
  const tracks: THREE.KeyframeTrack[] = Object.entries(poses.rotations).map(([bone, rotation]) =>
    new THREE.QuaternionKeyframeTrack(bone + '.quaternion', poses.times, rotation),
  );
  if (fillIdle) {
    for (const [bone, values] of Object.entries(locomotion.idle.rotations)) {
      if (!(bone in poses.rotations)) {
        tracks.push(new THREE.QuaternionKeyframeTrack(bone + '.quaternion', [0], values.slice(0, 4)));
      }
    }
  }
  if (poses.positions) tracks.push(new THREE.VectorKeyframeTrack('hips.position', poses.times, poses.positions));
  else if (fillIdle) tracks.push(new THREE.VectorKeyframeTrack('hips.position', [0], locomotion.idle.positions.slice(0, 3)));
  return new THREE.AnimationClip(name, poses.times.at(-1), tracks);
}

function makeJump(): THREE.AnimationClip {
  const duration = JUMP_TICKS * TICK_DT;
  const frames = Math.round(duration * 30);
  const times = Array.from({ length: frames + 1 }, (_, frame) => frame / frames * duration);
  const phaseClips = [
    makeClip('push', locomotion.jumpPush, false),
    makeClip('air', locomotion.jumpAir, false),
    makeClip('land', locomotion.jumpLand, false),
  ];
  const idle = makeClip('jump idle', locomotion.idle, false);
  const tracks = idle.tracks.map((track) => {
    const rotations = track.ValueTypeName === 'quaternion';
    const interpolate = (keys: THREE.KeyframeTrack) => rotations
      ? new THREE.QuaternionLinearInterpolant(keys.times, keys.values, 4)
      : new THREE.LinearInterpolant(keys.times, keys.values, 3);
    const idlePose = interpolate(track).evaluate(0).slice();
    const samples = phaseClips.map((clip) => interpolate(clip.tracks.find((item) => item.name === track.name)!));
    const values: number[] = [];
    const pose = new THREE.Quaternion();
    const nextPose = new THREE.Quaternion();
    const armPose = new THREE.Quaternion();
    const armEuler = new THREE.Euler();
    const upperArm = track.name.endsWith('UpperArm.quaternion');
    const forearm = track.name.endsWith('LowerArm.quaternion');
    const left = track.name.startsWith('left');
    let armWeight = 0;
    const blend = (from: ArrayLike<number>, to: ArrayLike<number>, weight: number) => {
      if (rotations) {
        pose.set(from[0], from[1], from[2], from[3]);
        nextPose.set(to[0], to[1], to[2], to[3]);
        pose.slerp(nextPose, weight);
        if ((upperArm || forearm) && armWeight > 0) pose.slerp(armPose, armWeight);
        values.push(...pose.toArray());
      } else {
        values.push(0, THREE.MathUtils.lerp(from[1], to[1], weight), 0);
      }
    };
    for (const time of times) {
      const t = time / duration;
      const swing = THREE.MathUtils.clamp((t - 0.10) / 0.76, 0, 1);
      armWeight = Math.min(0.94, Math.sin(swing * Math.PI) * 1.15);
      // Keep the arms bent in flight. The source loop spreads them wide for a stationary fall.
      if (upperArm) armEuler.set(-0.43 + swing * 0.20 + (left ? 0.10 : -0.10), 0, left ? 0.22 : -0.22);
      else armEuler.set(-0.98 + swing * 0.29, 0, 0);
      armPose.setFromEuler(armEuler);
      if (t < JUMP_TAKEOFF) {
        const p = t / JUMP_TAKEOFF;
        const push = samples[0].evaluate(p < 0.57 ? 0 : (p - 0.57) / 0.43 * 0.13);
        blend(idlePose, push, Math.min(0.86, p / 0.48));
      } else if (t < JUMP_TOUCHDOWN) {
        const p = (t - JUMP_TAKEOFF) / (JUMP_TOUCHDOWN - JUMP_TAKEOFF);
        if (p < 0.35) blend(samples[0].evaluate(0.13), samples[1].evaluate(0.05), p / 0.35);
        else blend(samples[1].evaluate(0.05), samples[2].evaluate(0), Math.max(0, (p - 0.70) / 0.30));
      } else {
        const p = (t - JUMP_TOUCHDOWN) / (1 - JUMP_TOUCHDOWN);
        blend(samples[2].evaluate(p * 0.76), idlePose, Math.min(1, p * 0.68));
      }
    }
    return rotations
      ? new THREE.QuaternionKeyframeTrack(track.name, times, values)
      : new THREE.VectorKeyframeTrack(track.name, times, values);
  });
  return new THREE.AnimationClip('jump', duration, tracks);
}

const standing = makeClip('idle', locomotion.idle, false);
const clips: Record<AnimId, THREE.AnimationClip> = {
  [Anim.Idle]: standing,
  [Anim.Walk]: makeClip('walk', locomotion.walk, false),
  [Anim.Run]: makeClip('run', locomotion.run, false),
  [Anim.Crouch]: proceduralClips()[Anim.Crouch],
  [Anim.CrouchWalk]: proceduralClips()[Anim.CrouchWalk],
  [Anim.Swim]: proceduralClips()[Anim.Swim],
  [Anim.TreadWater]: proceduralClips()[Anim.TreadWater],
  [Anim.Drink]: withPlantedStance(proceduralClips()[Anim.Drink], standing),
  [Anim.Sit]: makeClip('sit', locomotion.sit, false),
  [Anim.Dance]: makeClip('dance', locomotion.dance, false),
  [Anim.Twerk]: proceduralClips()[Anim.Twerk],
  [Anim.BarDance]: proceduralClips()[Anim.BarDance],
  [Anim.ServeDrink]: withPlantedStance(proceduralClips()[Anim.ServeDrink], standing),
  [Anim.PoleDance]: proceduralClips()[Anim.PoleDance],
  [Anim.Wave]: proceduralClips()[Anim.Wave],
  [Anim.Clap]: makeClip('clap', gestures.clap, true),
  [Anim.Handshake]: makeClip('handshake', gestures.handshake, true),
  [Anim.Smoke]: withPlantedStance(proceduralClips()[Anim.Smoke], standing),
  [Anim.BlowKiss]: withPlantedStance(proceduralClips()[Anim.BlowKiss], standing),
  [Anim.HighFive]: makeClip('highfive', gestures.highfive, true),
  [Anim.Jump]: makeJump(),
  [Anim.Cuddle]: withPlantedStance(proceduralClips()[Anim.Cuddle], standing),
  [Anim.CuddlePeer]: withPlantedStance(proceduralClips()[Anim.CuddlePeer], standing),
  [Anim.Hug]: makeClip('hug', gestures.hug, true),
};

export const motion: AvatarMotion = {
  clips,
  hold: {
    left: THREE.AnimationUtils.makeClipAdditive(makeClip('holdLeft', gestures.holdLeft, false)),
    right: THREE.AnimationUtils.makeClipAdditive(makeClip('holdRight', gestures.holdRight, false)),
  },
};
