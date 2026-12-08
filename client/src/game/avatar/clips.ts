/**
 * Animation clips generated in code as ordinary THREE.AnimationClips (quaternion tracks on bones by
 * name, plus hips height). They play through THREE.AnimationMixer exactly like clips loaded from a
 * glTF, so authored Blender clips can replace any of them one by one.
 *
 * Conventions (avatar faces +z, limbs hang along -y):
 *   limb swing forward = negative x · knee bend = positive x · elbow bend = negative x
 *   spine lean forward = positive x · left arm out to the side = +z, right arm out = -z
 */
import * as THREE from 'three';
import { Anim, CROUCH_SPEED, JUMP_TICKS, PAIR_SPECS, SOLO_SPECS, TICK_DT } from '@afterlife/shared';
import type { AnimId } from '@afterlife/shared';
import { HIPS_HEIGHT, LOWER_LEG, UPPER_LEG, type BoneName } from './rig';

type Euler3 = [number, number, number];
type Pose = Partial<Record<BoneName, Euler3>> & { hipsY?: number };

const TAU = Math.PI * 2;

function sampleClip(name: string, duration: number, fps: number, pose: (t: number) => Pose): THREE.AnimationClip {
  const frames = Math.max(2, Math.round(duration * fps) + 1);
  const times: number[] = [];
  const rot = new Map<BoneName, number[]>();
  const hips: number[] = [];
  const e = new THREE.Euler();
  const q = new THREE.Quaternion();
  const poses: Pose[] = [];
  for (let i = 0; i < frames; i++) {
    const t = (i / (frames - 1)) * duration;
    times.push(t);
    poses.push(pose(t));
  }
  const bones = new Set<BoneName>();
  for (const p of poses) for (const k of Object.keys(p)) if (k !== 'hipsY') bones.add(k as BoneName);
  for (const b of bones) rot.set(b, []);
  for (const p of poses) {
    for (const b of bones) {
      const v = p[b] ?? [0, 0, 0];
      e.set(v[0], v[1], v[2], 'XYZ');
      q.setFromEuler(e);
      rot.get(b)!.push(q.x, q.y, q.z, q.w);
    }
    hips.push(0, p.hipsY ?? HIPS_HEIGHT, 0);
  }
  const tracks: THREE.KeyframeTrack[] = [];
  for (const [b, values] of rot) tracks.push(new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, times, values));
  tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, hips));
  return new THREE.AnimationClip(name, duration, tracks);
}

/** Match the rig's standing hip height and keep both feet planted throughout a gesture. */
const standingJoints = [
  'hips', 'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
] as const;
const standingTracks = new Set(['hips.position', ...standingJoints.map((joint) => joint + '.quaternion')]);

export function withPlantedStance(gesture: THREE.AnimationClip, idle: THREE.AnimationClip): THREE.AnimationClip {
  const tracks = gesture.tracks.filter((track) => !standingTracks.has(track.name));
  for (const name of standingTracks) {
    const standing = idle.tracks.find((track) => track.name === name);
    if (name === 'hips.position') {
      tracks.push(new THREE.VectorKeyframeTrack(name, [0], standing?.values.slice(0, 3) ?? [0, HIPS_HEIGHT, 0]));
    } else {
      tracks.push(new THREE.QuaternionKeyframeTrack(name, [0], standing?.values.slice(0, 4) ?? [0, 0, 0, 1]));
    }
  }
  return new THREE.AnimationClip(gesture.name, gesture.duration, tracks);
}

const relaxedArms = (): Pose => ({
  leftUpperArm: [0.04, 0, 0.08],
  rightUpperArm: [0.04, 0, -0.08],
  leftLowerArm: [-0.12, 0, 0],
  rightLowerArm: [-0.12, 0, 0],
});

function idle(t: number): Pose {
  const b = Math.sin((t / 4) * TAU);
  return {
    ...relaxedArms(),
    spine: [0.015 + b * 0.008, 0, 0],
    chest: [0.01 + b * 0.012, 0, 0],
    head: [-0.02 + b * 0.01, Math.sin((t / 4) * TAU * 0.5) * 0.04, 0],
    leftUpperArm: [0.04, 0, 0.08 + b * 0.01],
    rightUpperArm: [0.04, 0, -0.08 - b * 0.01],
    hipsY: HIPS_HEIGHT - 0.005 + b * 0.003,
  };
}

function locomotion(run: boolean) {
  const A = run ? { thigh: 0.78, knee: 1.55, arm: 0.65, elbow: -1.25, lean: 0.2, bob: 0.045, base: -0.06 } : { thigh: 0.44, knee: 0.85, arm: 0.34, elbow: -0.28, lean: 0.04, bob: 0.025, base: -0.015 };
  const period = run ? 0.66 : 0.84;
  return (t: number): Pose => {
    const ph = (t / period) * TAU;
    const legL = -A.thigh * Math.cos(ph);
    const legR = -A.thigh * Math.cos(ph + Math.PI);
    const kneeL = 0.08 + A.knee * Math.max(0, -Math.sin(ph));
    const kneeR = 0.08 + A.knee * Math.max(0, -Math.sin(ph + Math.PI));
    return {
      hipsY: HIPS_HEIGHT + A.base - A.bob * 0.5 + A.bob * Math.abs(Math.cos(ph)),
      hips: [0, 0.08 * Math.sin(ph) * (run ? 1.4 : 1), 0],
      spine: [A.lean, -0.06 * Math.sin(ph), 0],
      chest: [0.02, -0.05 * Math.sin(ph), 0],
      head: [-A.lean * 0.6, 0.04 * Math.sin(ph), 0],
      leftUpperLeg: [legL, 0, 0],
      rightUpperLeg: [legR, 0, 0],
      leftLowerLeg: [kneeL, 0, 0],
      rightLowerLeg: [kneeR, 0, 0],
      leftFoot: [-0.25 * Math.max(0, Math.sin(ph)), 0, 0],
      rightFoot: [-0.25 * Math.max(0, Math.sin(ph + Math.PI)), 0, 0],
      leftUpperArm: [A.arm * Math.cos(ph), 0, 0.1],
      rightUpperArm: [A.arm * Math.cos(ph + Math.PI), 0, -0.1],
      leftLowerArm: [A.elbow - 0.15 * Math.max(0, -Math.cos(ph)), 0, 0],
      rightLowerArm: [A.elbow - 0.15 * Math.max(0, Math.cos(ph)), 0, 0],
    };
  };
}

/** Compact looping choreography; foot contacts are corrected against fixed stage anchors in Avatar. */
function clubDance(t: number, kind: 'twerk' | 'bar' | 'pole'): Pose {
  const beat = t / .6 * TAU;
  const phrase = t / 4.8 * TAU;
  const sway = Math.sin(phrase);
  if (kind === 'twerk') return {
    hipsY: HIPS_HEIGHT - .19 + .025 * Math.cos(beat * 2),
    hips: [.18 + .13 * Math.sin(beat * 2), .09 * Math.sin(beat), .04 * Math.sin(beat)],
    spine: [.35 - .11 * Math.sin(beat * 2), -.05 * Math.sin(beat), 0],
    chest: [.12, .03 * Math.sin(beat), 0], head: [-.45, .08 * sway, 0],
    leftUpperArm: [-.63, -.12, .14], rightUpperArm: [-.63, .12, -.14],
    leftLowerArm: [-.38, 0, 0], rightLowerArm: [-.38, 0, 0],
    leftHand: [.12, 0, 0], rightHand: [.12, 0, 0],
  };
  if (kind === 'pole') return {
    hipsY: HIPS_HEIGHT - .10 - .08 * (.5 + .5 * Math.sin(phrase)),
    hips: [0, .18 * sway, .08 * Math.sin(beat / 2)],
    spine: [-.08, -.12 * sway, -.05 * Math.sin(beat / 2)],
    chest: [.06, -.12 * sway, .04 * Math.sin(phrase)],
    head: [.06, .16 * sway, -.02],
    leftUpperArm: [-1.8, -.3, .28], leftLowerArm: [-.4, 0, 0],
    rightUpperArm: [-1.1, .25, -.25], rightLowerArm: [-.6, 0, 0],
  };
  const raised = .5 + .5 * Math.sin(phrase);
  return {
    hipsY: HIPS_HEIGHT - .07 + .025 * Math.cos(beat),
    hips: [0, .25 * sway, .08 * Math.sin(beat / 2)],
    spine: [.05, -.12 * sway, -.09 * Math.sin(beat / 2)],
    chest: [-.03, .13 * sway, .05 * Math.sin(beat / 2)],
    head: [.02, -.15 * sway, .04 * Math.cos(phrase)],
    leftUpperArm: [-.3 - 1.7 * raised, -.25 * sway, .45],
    rightUpperArm: [-.3 - 1.7 * (1 - raised), .25 * sway, -.45],
    leftLowerArm: [-.6 - .5 * raised, 0, 0], rightLowerArm: [-.6 - .5 * (1 - raised), 0, 0],
    leftHand: [0, .18 * Math.sin(beat / 2), .15], rightHand: [0, -.18 * Math.sin(beat / 2), -.15],
  };
}

const crouchPeriod = .96;

function crouch(t: number, walking: boolean): Pose {
  const hipsY = HIPS_HEIGHT - .23;
  const stride = CROUCH_SPEED * crouchPeriod * .25;
  const phase = t / crouchPeriod;
  const pose: Pose = {
    hipsY,
    spine: [.36, 0, 0],
    chest: [.06, 0, 0],
    head: [-.34, 0, 0],
  };
  for (const [side, offset, sign] of [['left', 0, 1], ['right', .5, -1]] as const) {
    const cycle = (phase + offset) % 1;
    const swing = cycle >= .5;
    const travel = (cycle % .5) * 2;
    // The stance phase moves the ankle backward at the matching ground speed.
    const z = walking ? stride * (swing ? -Math.cos(Math.PI * travel) : 1 - 2 * travel) : sign * .09;
    const lift = walking && swing ? .11 * Math.sin(Math.PI * travel) : 0;
    const y = UPPER_LEG + LOWER_LEG - (HIPS_HEIGHT - hipsY) - lift;
    const bend = Math.acos(THREE.MathUtils.clamp((y * y + z * z - UPPER_LEG ** 2 - LOWER_LEG ** 2) / (2 * UPPER_LEG * LOWER_LEG), -1, 1));
    const thigh = -Math.atan2(z, y) - Math.atan2(LOWER_LEG * Math.sin(bend), UPPER_LEG + LOWER_LEG * Math.cos(bend));
    pose[`${side}UpperLeg`] = [thigh, 0, 0];
    pose[`${side}LowerLeg`] = [bend, 0, 0];
    pose[`${side}Foot`] = [-thigh - bend, 0, 0];
    pose[`${side}UpperArm`] = [walking ? -.21 + z * .83 : -.25, 0, .12 * sign];
    pose[`${side}LowerArm`] = [-.80, 0, 0];
  }
  return pose;
}

function sit(t: number): Pose {
  const b = Math.sin((t / 4) * TAU);
  return {
    hipsY: 0.52,
    spine: [-0.06 + b * 0.008, 0, 0],
    chest: [0.04, 0, 0],
    head: [0.04, Math.sin((t / 8) * TAU) * 0.15, 0],
    leftUpperLeg: [-1.5, 0, 0.06],
    rightUpperLeg: [-1.5, 0, -0.06],
    leftLowerLeg: [1.42, 0, 0],
    rightLowerLeg: [1.42, 0, 0],
    leftFoot: [0.08, 0, 0],
    rightFoot: [0.08, 0, 0],
    leftUpperArm: [-0.42, 0, 0.12],
    rightUpperArm: [-0.42, 0, -0.12],
    leftLowerArm: [-0.95, 0, 0],
    rightLowerArm: [-0.95, 0, 0],
  };
}

function swim(t: number, moving: boolean): Pose {
  const phase = t / 1.18 * TAU;
  const kick = Math.sin(phase);
  const sweep = Math.cos(phase);
  return {
    hipsY: HIPS_HEIGHT - .08 + Math.sin(phase * 2) * .025,
    hips: [moving ? .92 : .12, 0, 0],
    spine: [moving ? .14 : .08, 0, 0],
    head: [moving ? -.67 : -.12, 0, 0],
    leftUpperArm: [-.48 - .55 * sweep, -.22, .49 + kick * .27],
    rightUpperArm: [-.48 - .55 * sweep, .22, -.49 - kick * .27],
    leftLowerArm: [-.42 + .23 * sweep, 0, 0],
    rightLowerArm: [-.42 + .23 * sweep, 0, 0],
    leftUpperLeg: [-.14 + .24 * kick, 0, 0],
    rightUpperLeg: [-.14 - .24 * kick, 0, 0],
    leftLowerLeg: [.30 + .18 * kick, 0, 0],
    rightLowerLeg: [.30 - .18 * kick, 0, 0],
  };
}

export function drinkSipWeight(t: number): number {
  return THREE.MathUtils.smoothstep(t, .10, .74) * (1 - THREE.MathUtils.smoothstep(t, 1.62, 2.20));
}

function drink(t: number): Pose {
  const weight = drinkSipWeight(t);
  return {
    ...relaxedArms(),
    rightUpperArm: [-.04 - weight * .94, -.16 * weight, -.09],
    rightLowerArm: [-.3 - weight * 1.58, 0, 0],
    rightHand: [-.17 * weight, .32 * weight, 0],
    head: [-.19 * weight, .08 * weight, 0],
  };
}

function serveDrink(t:number):Pose {
  const engage=THREE.MathUtils.smoothstep(t,0,.3)*(1-THREE.MathUtils.smoothstep(t,2.65,3));
  const pour=THREE.MathUtils.smoothstep(t,1.25,1.7)*(1-THREE.MathUtils.smoothstep(t,2.05,2.4));
  return {...relaxedArms(),rightUpperArm:[-.8*engage,0,-.12],rightLowerArm:[-.3-.8*engage,0,0],
    leftUpperArm:[-.9*engage,0,.15],leftLowerArm:[-.3-1.0*engage,0,0],leftHand:[0,0,-.5*pour],
    head:[-.07*engage,.07*pour,0]};
}

function wave(t: number): Pose {
  const { duration } = SOLO_SPECS.wave;
  const raise = THREE.MathUtils.smootherstep(t, .04, .52) *
    (1 - THREE.MathUtils.smootherstep(t, duration - .62, duration));
  const sweepTime = THREE.MathUtils.clamp((t - .42) / 1.39, 0, 1);
  const sweep = Math.sin(sweepTime * TAU * 2) * Math.sin(sweepTime * Math.PI);
  return {
    ...idle(0),
    hipsY: HIPS_HEIGHT - .005,
    hips: [0, 0, 0],
    // Key the stance so gait or jump poses fade out instead of carrying into the wave.
    leftUpperLeg: [0, 0, 0],
    leftLowerLeg: [0, 0, 0],
    leftFoot: [0, 0, 0],
    rightUpperLeg: [0, 0, 0],
    rightLowerLeg: [0, 0, 0],
    rightFoot: [0, 0, 0],
    rightUpperArm: [.04 - .28 * raise, -.1 * raise, -.08 - 1.82 * raise - .09 * sweep],
    rightLowerArm: [-.12 - .39 * raise, .06 * raise, -1.23 * raise + .55 * sweep],
    rightHand: [-.10 * raise + .065 * sweep, .31 * raise - .13 * sweep, .20 * sweep],
    leftUpperArm: [.04 + .11 * raise, 0, .08 + .055 * raise],
    leftHand: [0, 0, 0],
    spine: [.015, .025 * raise, .018 * raise],
    chest: [.01, -.085 * raise, .048 * raise + .02 * sweep],
    neck: [0, 0, 0],
    head: [-.02 - .06 * raise, -.055 * raise, .035 * raise],
  };
}

function dance(t: number): Pose {
  const ph = (t / 1) * TAU;
  const bounce = Math.abs(Math.sin(ph));
  return {
    hipsY: HIPS_HEIGHT - 0.04 - bounce * 0.035,
    hips: [0, 0.25 * Math.sin(ph / 2), 0.06 * Math.sin(ph)],
    spine: [0.05, 0.15 * Math.sin(ph / 2), -0.08 * Math.sin(ph)],
    chest: [0, 0.1 * Math.sin(ph / 2 + 0.5), 0],
    head: [0.08 * Math.sin(ph), 0, 0.1 * Math.sin(ph / 2)],
    leftUpperLeg: [-0.2 - 0.15 * bounce, 0, 0.05],
    rightUpperLeg: [-0.2 - 0.15 * bounce, 0, -0.05],
    leftLowerLeg: [0.35 + 0.25 * bounce, 0, 0],
    rightLowerLeg: [0.35 + 0.25 * bounce, 0, 0],
    leftUpperArm: [-1.0 - 0.45 * Math.sin(ph), 0, 0.35],
    rightUpperArm: [-1.0 + 0.45 * Math.sin(ph), 0, -0.35],
    leftLowerArm: [-1.4, 0, 0],
    rightLowerArm: [-1.4, 0, 0],
  };
}

function clap(t: number): Pose {
  const c = Math.sin(t * 13);
  return {
    ...idle(t),
    leftUpperArm: [-1.0, 0, -0.32 + 0.1 * c],
    rightUpperArm: [-1.0, 0, 0.32 - 0.1 * c],
    leftLowerArm: [-0.85, 0, 0],
    rightLowerArm: [-0.85, 0, 0],
    head: [0.05, 0, 0],
  };
}

function handshake(t: number): Pose {
  const d = PAIR_SPECS.handshake.duration;
  const reach = Math.min(1, t / 0.45) * Math.min(1, Math.max(0, (d - t) / 0.45));
  const pump = t > 0.6 && t < d - 0.6 ? Math.sin((t - 0.6) * 14) * 0.12 : 0;
  return {
    ...idle(t),
    rightUpperArm: [(-0.75 + pump) * reach, 0, -0.08 + 0.22 * reach],
    rightLowerArm: [-0.12 - 0.45 * reach, 0, 0],
    head: [0.06, 0, 0],
  };
}

// Two draws share their timing with the hand IK and the visible smoke.
export function smokingTiming(elapsed: number) {
  const cycle = SOLO_SPECS.smoke.duration / 2;
  const t = (Math.max(0, elapsed) % cycle) / cycle;
  const draw = THREE.MathUtils.smoothstep(t, .07, .21) * (1 - THREE.MathUtils.smoothstep(t, .39, .51));
  const exhale = THREE.MathUtils.smoothstep(t, .52, .62) * (1 - THREE.MathUtils.smoothstep(t, .80, .96));
  return { draw, exhale, puffAge: (t - .53) / .36 };
}

function smoke(t: number): Pose {
  const { draw, exhale } = smokingTiming(t);
  const { duration } = SOLO_SPECS.smoke;
  const carry = THREE.MathUtils.smoothstep(t, 0, .34) * (1 - THREE.MathUtils.smoothstep(t, duration - .58, duration));
  return {
    ...idle(t),
    spine: [0.02, 0, 0.025 * draw],
    chest: [0.01 - 0.045 * exhale, 0.05 * draw, 0],
    head: [-0.02 + 0.09 * draw - 0.16 * exhale, -0.08 * draw, 0],
    rightUpperArm: [0.04 - 0.26 * carry - 0.22 * draw, 0, -0.08 - 0.06 * carry],
    rightLowerArm: [-0.12 - 0.36 * carry - 0.50 * draw, 0, 0],
    rightHand: [0, 0.30 * carry, 0.18 * draw],
  };
}

export function kissContactWeight(t: number): number {
  return THREE.MathUtils.smoothstep(t, 0.14, 0.7) * (1 - THREE.MathUtils.smoothstep(t, 1.07, 1.58));
}

function blowKiss(t: number): Pose {
  const soften = 1 - THREE.MathUtils.smoothstep(t, 1.75, 2.78);
  const reach = THREE.MathUtils.smoothstep(t, 1.04, 1.63) * soften;
  const handToLips = kissContactWeight(t);
  const prepare = THREE.MathUtils.smoothstep(t, 0.10, 0.65) * soften;
  return {
    ...idle(t),
    spine: [0.015 + 0.04 * reach, 0, 0],
    chest: [0.01 + 0.055 * reach, 0.10 * prepare, 0],
    head: [-0.02 + 0.15 * handToLips - 0.09 * reach, -0.07 * prepare, -0.07 * prepare],
    rightUpperArm: [0.04 - 0.66 * handToLips - 1.36 * reach, 0.16 * reach, -0.08 - 0.18 * reach],
    rightLowerArm: [-0.12 - 1.48 * handToLips - 0.15 * reach, 0, 0],
    rightHand: [-0.10 * handToLips + 0.30 * reach, -0.90 * reach, -0.12 * prepare],
  };
}

function highfive(t: number): Pose {
  const d = PAIR_SPECS.highfive.duration;
  const up = Math.min(1, t / 0.45) * Math.min(1, Math.max(0, (d - t) / 0.5));
  return {
    ...idle(t),
    spine: [-0.06 * up, 0, 0],
    rightUpperArm: [-2.55 * up, 0, -0.08 + 0.2 * up],
    rightLowerArm: [-0.3 * up, 0, 0],
    head: [-0.15 * up, 0, 0],
  };
}

function hug(t: number): Pose {
  const d = PAIR_SPECS.hug.duration;
  const w = Math.min(1, t / 0.5) * Math.min(1, Math.max(0, (d - t) / 0.5));
  const sway = Math.sin(t * 2.2) * 0.04 * w;
  return {
    ...idle(t),
    spine: [0.1 * w, sway, 0],
    chest: [0.05 * w, 0, sway],
    head: [0.05 * w, 0.35 * w, 0.1 * w],
    leftUpperArm: [-1.3 * w + 0.04, 0, 0.08 - 0.6 * w],
    rightUpperArm: [-1.15 * w + 0.04, 0, -0.08 + 0.55 * w],
    leftLowerArm: [-0.12 - 1.05 * w, 0, 0],
    rightLowerArm: [-0.12 - 1.15 * w, 0, 0],
  };
}

/** A relaxed standing embrace. Both people keep their feet planted and can leave at any time. */
function cuddle(t:number,initiator:boolean):Pose {
  const breath=Math.sin(t*Math.PI/2),lean=initiator?1:-1;
  return {
    ...relaxedArms(),
    spine:[.01+.006*breath,0,.025*lean], chest:[.015,0,.035*lean],
    neck:[-.015,0,.055*lean], head:[.02,-.08*lean,.14*lean],
    ...(initiator ? {
      rightUpperArm:[.03,0,-1.15] as Euler3,rightLowerArm:[-.70,0,0] as Euler3,rightHand:[0,.08,-.06] as Euler3,
    } : {
      leftUpperArm:[.05,0,.78] as Euler3,leftLowerArm:[-1.05,0,0] as Euler3,leftHand:[0,-.08,.06] as Euler3,
    }),
  };
}

export const jumpClip = sampleClip('jump', JUMP_TICKS * TICK_DT, 30, (t) => {
  const bend = Math.sin(Math.PI * t / (JUMP_TICKS * TICK_DT));
  return {
    ...relaxedArms(),
    leftUpperArm: [-0.32 * bend, 0, 0.12],
    rightUpperArm: [-0.32 * bend, 0, -0.12],
    leftLowerArm: [-0.45 * bend, 0, 0],
    rightLowerArm: [-0.45 * bend, 0, 0],
    leftUpperLeg: [-0.40 * bend, 0, 0.04],
    rightUpperLeg: [-0.35 * bend, 0, -0.04],
    leftLowerLeg: [0.8 * bend, 0, 0],
    rightLowerLeg: [0.72 * bend, 0, 0],
  };
});

export const ANIM_LOOPS: Record<AnimId, boolean> = {
  [Anim.Idle]: true,
  [Anim.Walk]: true,
  [Anim.Run]: true,
  [Anim.Crouch]: true,
  [Anim.CrouchWalk]: true,
  [Anim.Swim]: true,
  [Anim.TreadWater]: true,
  [Anim.Drink]: false,
  [Anim.ServeDrink]: false,
  [Anim.Sit]: true,
  [Anim.Wave]: false,
  [Anim.Dance]: true,
  [Anim.Twerk]: true,
  [Anim.BarDance]: true,
  [Anim.PoleDance]: true,
  [Anim.Clap]: true,
  [Anim.Handshake]: false,
  [Anim.Smoke]: false,
  [Anim.BlowKiss]: false,
  [Anim.HighFive]: false,
  [Anim.Hug]: false,
  [Anim.Cuddle]: true,
  [Anim.CuddlePeer]: true,
  [Anim.Jump]: false,
};

let cache: Record<AnimId, THREE.AnimationClip> | null = null;

export function clips(): Record<AnimId, THREE.AnimationClip> {
  if (cache) return cache;
  const standing = sampleClip('idle', 4, 15, idle);
  cache = {
    [Anim.Idle]: standing,
    [Anim.Walk]: sampleClip('walk', 0.84, 30, locomotion(false)),
    [Anim.Run]: sampleClip('run', 0.66, 30, locomotion(true)),
    [Anim.Crouch]: sampleClip('crouch', 1, 1, () => crouch(0, false)),
    [Anim.CrouchWalk]: sampleClip('crouch-walk', crouchPeriod, 30, (t) => crouch(t, true)),
    [Anim.Swim]: sampleClip('swim', 1.18, 30, (t) => swim(t, true)),
    [Anim.TreadWater]: sampleClip('tread-water', 1.18, 30, (t) => swim(t, false)),
    [Anim.Drink]: withPlantedStance(sampleClip('drink', 2.4, 30, drink), standing),
    [Anim.ServeDrink]: withPlantedStance(sampleClip('serve-drink', 3, 30, serveDrink), standing),
    [Anim.Sit]: sampleClip('sit', 8, 10, sit),
    [Anim.Wave]: sampleClip('wave', SOLO_SPECS.wave.duration, 30, wave),
    [Anim.Dance]: sampleClip('dance', 2, 30, dance),
    [Anim.Twerk]: sampleClip('twerk', 4.8, 30, (t) => clubDance(t, 'twerk')),
    [Anim.BarDance]: sampleClip('bar-dance', 4.8, 30, (t) => clubDance(t, 'bar')),
    [Anim.PoleDance]: sampleClip('pole-dance', 4.8, 30, (t) => clubDance(t, 'pole')),
    [Anim.Clap]: sampleClip('clap', 1.45, 30, clap),
    [Anim.Handshake]: sampleClip('handshake', PAIR_SPECS.handshake.duration, 30, handshake),
    [Anim.Smoke]: withPlantedStance(sampleClip('smoke', SOLO_SPECS.smoke.duration, 30, smoke), standing),
    [Anim.BlowKiss]: withPlantedStance(sampleClip('blow-kiss', SOLO_SPECS.blowKiss.duration, 30, blowKiss), standing),
    [Anim.HighFive]: sampleClip('highfive', PAIR_SPECS.highfive.duration, 30, highfive),
    [Anim.Jump]: jumpClip,
    [Anim.Cuddle]: withPlantedStance(sampleClip('cuddle',4,30,t=>cuddle(t,true)),standing),
    [Anim.CuddlePeer]: withPlantedStance(sampleClip('cuddle-peer',4,30,t=>cuddle(t,false)),standing),
    [Anim.Hug]: sampleClip('hug', PAIR_SPECS.hug.duration, 30, hug),
  } as Record<AnimId, THREE.AnimationClip>;
  return cache;
}
