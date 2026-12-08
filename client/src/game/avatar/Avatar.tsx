import {applyBartenderPose,bartenderHands} from './bartenderPose';
import {resortBarState} from '../resortBarState';
import {RESORT_MENU,RESORT_BAR,PAIR_KINDS} from '@afterlife/shared';
import { characterPlacement, characterPosition } from '../characterPlacement';
import { seatedClip } from './seatedClip';
import { FootstepClock, playFootstep } from '../../audio/footsteps';
import { footContacts } from './footContacts';
import { seatAt, seatedOffset, seatedFeet } from './seating';
import {loungerClip,reclinedFeet} from './lounging';
import {biteWeight,eatingPose,refreshmentDrinkPose,REFRESHMENT_ANCHOR} from './refreshmentPose';
import { applyDanceContacts, isClubDance } from './danceContacts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, useFrame, type ThreeEvent, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Anim, BENCH_SEAT_HEIGHT, Flag, JUMP_HEIGHT, JUMP_TAKEOFF, JUMP_TICKS, JUMP_TOUCHDOWN, PAIR_SPECS, RUN_SPEED, TICK_DT, TICK_RATE, VIEW_RADIUS, WALK_SPEED, zoneGeometry } from '@afterlife/shared';
import type { AnimId, Appearance, Resident } from '@afterlife/shared';
import type { Rig } from './rig';
import { useAvatarRig } from './realisticRig';
import { voice } from '../../voice/voice';
import { game } from '../../net/game';
import { residentSpeechLevel } from '../../audio/residentGreeting';
import { ANIM_LOOPS, clips, drinkSipWeight, kissContactWeight, smokingTiming } from './clips';
import { solveTwoBone } from './ik';
import { animOf, avatarRigs, estimatedServerTick, labelAnchors, local, remotes, serverClock } from '../state';
import { GroundContact } from '../GroundContact';
import { resortGait } from './resortGait';
import { presenceLight, resortPresence } from './resortPresence';
import { resortDaylight } from '../resortDaylight';
import { useUI } from '../store';
import { avatarOnCamera } from './visibility';
import { useImportedPlayback } from './useImportedPlayback';

interface Props {
  id: number;
  userId: string;
  name: string;
  appearance: Appearance;
  isLocal: boolean;
  avatarDetail: number;
  resident?: Resident;
  loadDetail?: boolean;
}

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const target = new THREE.Vector3();
const pole = new THREE.Vector3();
const fwd = new THREE.Vector3();
const right = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const wristParent = new THREE.Quaternion();
const wristAim = new THREE.Quaternion();
const propParent=new THREE.Quaternion(),propRotation=new THREE.Quaternion(),propEuler=new THREE.Euler();
function uprightProp(object:THREE.Object3D,tilt=0,yaw=0,pitch=0){object.parent!.getWorldQuaternion(propParent);propRotation.setFromEuler(propEuler.set(pitch,yaw,tilt,'YXZ'));object.quaternion.copy(propParent.invert()).multiply(propRotation);}
const pointShoulder = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.43, -0.06, -0.07));
const pointElbow = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.10, 0, 0.02));
const cigaretteShape = new THREE.CylinderGeometry(1, 1, 1, 8);
const smokeShape = new THREE.SphereGeometry(1, 8, 6);
const cigarettePaper = new THREE.MeshStandardMaterial({ color: '#ebe0cd' });
const cigaretteFilter = new THREE.MeshStandardMaterial({ color: '#9c693c' });
const cigaretteEmber = new THREE.MeshBasicMaterial({ color: '#d44c27' });
let localReadinessOwner: object | undefined;

function angleLerp(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function Avatar({ id, userId, appearance, isLocal, avatarDetail, resident, loadDetail = true }: Props) {
  const [distant, setDistant] = useState(() => {
    if (isLocal) return false;
    if (resident) return Math.hypot(characterPosition(resident).x - local.rx, characterPosition(resident).z - local.rz) > avatarDetail;
    const remote = remotes.get(id);
    return !remote || Math.hypot(remote.rx - local.rx, remote.rz - local.rz) > avatarDetail;
  });
  const [nearby, setNearby] = useState(() => {
    if (isLocal) return true;
    const position = resident ? characterPosition(resident) : remotes.get(id);
    return local.spawned && !!position && Math.hypot(
      ('rx' in position ? position.rx : position.x) - local.rx,
      ('rz' in position ? position.rz : position.z) - local.rz,
    ) < 60;
  });
  const checkDistance = useRef(0);
  const { rig, status } = useAvatarRig(appearance, avatarDetail === 0 || distant, !resident, resident, nearby && loadDetail, isLocal);
  const readinessOwner = useRef({}).current;
  useEffect(() => {
    if (!isLocal) return;
    localReadinessOwner = readinessOwner;
    useUI.getState().set({ avatarReady: status !== 'loading' });
    if (status === 'error') useUI.getState().toast('Character detail could not load. Using the basic avatar.');
    return () => {
      if (localReadinessOwner !== readinessOwner) return;
      localReadinessOwner = undefined;
      useUI.getState().set({ avatarReady: false });
    };
  }, [isLocal, status, readinessOwner]);
  const mixer = useMemo(() => new THREE.AnimationMixer(rig.root), [rig]);
  const renderer = useThree(s => s.gl), viewCamera = useThree(s => s.camera), world = useThree(s => s.scene);
  useEffect(() => {
    const undo = resortPresence(rig);
    // Build anything new (aprons, held things) now, not on first sight while walking.
    const built = renderer instanceof THREE.WebGLRenderer ? renderer.compileAsync(rig.root, viewCamera, world).catch(() => {}) : Promise.resolve();
    // Releasing materials that are still being built throws inside three's poll.
    return () => { void built.finally(undo); };
  }, [rig, renderer, viewCamera, world]);
  const leftSole = useRef<THREE.Mesh>(null), rightSole = useRef<THREE.Mesh>(null);
  const imported=useImportedPlayback(rig,id,isLocal);
  // Avatars remount on a zone change, so the island's matched gait is chosen once.
  const gait = useMemo(() => {
    const source = rig.motion?.clips;
    return source && !resident ? resortGait(rig, source[Anim.Walk]) : null;
  }, [rig, resident]);
  const actions = useMemo(() => {
    const all = gait ? { ...rig.motion!.clips, [Anim.Walk]: gait.walk } : rig.motion?.clips ?? clips();
    const out = {} as Record<AnimId, THREE.AnimationAction>;
    for (const k of Object.keys(all)) {
      const id = Number(k) as AnimId;
      // Staff only ever stand, walk, serve and join a guest's paired action.
      if (resident && id !== Anim.Idle && id!==Anim.ServeDrink && id!==Anim.Walk && id!==Anim.CuddlePeer && !PAIR_KINDS.some(kind=>PAIR_SPECS[kind].anim===id)) continue;
      let clip = all[id];
      if (id === Anim.Sit) clip = seatedClip(clip, rig, BENCH_SEAT_HEIGHT / rig.root.scale.y + 0.10);
      const action = mixer.clipAction(clip);
      action.setLoop(ANIM_LOOPS[id] ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      action.clampWhenFinished = true;
      out[id] = action;
    }
    return out;
  }, [mixer, rig, resident, gait]);
  const reclineAction=useMemo(()=>{const a=mixer.clipAction(loungerClip(rig));a.setLoop(THREE.LoopRepeat,Infinity);return a;},[mixer,rig]);
  const holdActions = useMemo(() => {
    if (!rig.motion) return null;
    const left = mixer.clipAction(rig.motion.hold.left);
    const right = mixer.clipAction(rig.motion.hold.right);
    for (const action of [left, right]) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
    }
    return { left, right };
  }, [mixer, rig]);
  const footstepClock = useMemo(() => new FootstepClock(), [rig]);
  const gaitContacts = useMemo(() => isLocal ? new Map([Anim.Walk,Anim.Run,Anim.CrouchWalk].map(anim =>
    [anim,footContacts(rig,actions[anim].getClip())] as const)) : undefined, [rig,actions,isLocal]);
  const holding = useRef<'left' | 'right' | null>(null);
  const group = useRef<THREE.Group>(null);
  const contact = useRef<THREE.Mesh>(null);
  const cigarette = useRef<THREE.Group>(null);
  const puff = useRef<THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>>(null);
  const anchor = useMemo(() => ({ x: 0, y: 0, z: 0, visible: false }), []);
  const current = useRef<{ anim: AnimId; start: number; action:THREE.AnimationAction } | null>(null);
  const waterDepth = useRef(0);
  const cup = useRef<THREE.Mesh>(null);
  const shaker=useRef<THREE.Group>(null);

  const carried=useRef<THREE.Group>(null),clay=useRef<THREE.Group>(null),cooler=useRef<THREE.Group>(null),snack=useRef<THREE.Group>(null),bite=useRef<THREE.Mesh>(null),juice=useRef<THREE.Mesh<THREE.CylinderGeometry,THREE.MeshStandardMaterial>>(null);
  const ik = useRef({ left: 0, right: 0 });
  const pointWeight = useRef(0);
  const lastPos = useRef({ x: 0, z: 0, speed: 0 });
  const holdFrame = useRef<{ state: ReturnType<typeof animOf>; ry: number; clothForce: number; clothSway: number } | null>(null);

  useEffect(() => {
    current.current = null;
    holding.current = null;
    avatarRigs.set(id, rig);
    labelAnchors.set(id, anchor);
    return () => {
      if (labelAnchors.get(id) === anchor) labelAnchors.delete(id);
      if (avatarRigs.get(id) === rig) avatarRigs.delete(id);
      mixer.stopAllAction();
    };
  }, [id, rig, mixer, anchor, resident]);

  useFrame(({ camera }, dt) => {
    holdFrame.current = null;
    const g = group.current;
    if (!g) return;
    const myId = useUI.getState().myId;
    let x: number, z: number, ry: number;
    let y = 0;
    const adminPose=resident?characterPlacement(id):undefined;
    const staff=resident?.id===RESORT_BAR.bartenderId?resortBarState.staff:undefined;
    const staffPair=staff?.interaction?.stage==='active'?staff.interaction:undefined;
    if (resident) {
      if (!local.spawned) return;
      ({ x, z, ry } = adminPose ?? staff ?? resident);
      if((adminPose||staff)&&Math.hypot(g.position.x-x,g.position.z-z)<12){const blend=1-Math.exp(-16*dt);x=g.position.x+(x-g.position.x)*blend;z=g.position.z+(z-g.position.z)*blend;}
    } else if (isLocal) {
      x = local.rx;
      z = local.rz;
      ry = local.rry;
    } else {
      const r = remotes.get(id);
      if (!r) {
        if (contact.current) contact.current.visible = false;
        return;
      }
      x = r.rx;
      z = r.rz;
      ry = r.rry;
    }
    const surface = resident ? adminPose?.level ?? 0 : id === myId ? local.rlevel : remotes.get(id)?.rlevel ?? 0;
    y += surface;
    if (isLocal) {
      // A wall can bring the chase camera inside the avatar. Hide the body until it backs out.
      const distanceSquared = (camera.position.x - x) ** 2 +
        (camera.position.y - (y + 1.48 * appearance.height)) ** 2 + (camera.position.z - z) ** 2;
      g.visible = distanceSquared > (g.visible ? 0.84 : 1.02) ** 2;
    }
    if (!isLocal) {
      const distance = Math.hypot(x - local.rx, z - local.rz);
      const keepPose = Boolean(distance < 5 || (local.last?.[7] === id));
      const visible = distance <= VIEW_RADIUS && (keepPose || avatarOnCamera(x, z));
      const now = performance.now();
      if (now > checkDistance.current) {
        checkDistance.current = now + 300;
        const loadModel = visible && distance < (nearby ? 80 : 60);
        if (loadModel !== nearby) setNearby(loadModel);
        const useLow = !keepPose && distance > avatarDetail - (distant ? 3 : 0);
        if (avatarDetail > 0 && useLow !== distant) setDistant(useLow);
      }
      g.visible = visible;
      anchor.visible = visible;
      if (!visible) {
        if (contact.current) contact.current.visible = false;
        return;
      }
    }
    const speech = resident ? residentSpeechLevel(id) : null;
    if (speech !== null) ry = Math.atan2(local.rx - x, local.rz - z);
    g.rotation.set(0, resident ? angleLerp(g.rotation.y, ry, Math.min(1, dt * 6)) : ry, 0);

    // Speed (for matching footsteps to movement).
    const lp = lastPos.current;
    const inst = dt > 0 ? Math.hypot(x - lp.x, z - lp.z) / dt : 0;
    lp.speed += (Math.min(inst, 10) - lp.speed) * Math.min(1, dt * 8);
    lp.x = x;
    lp.z = z;

    // Animation state.
    const barServing=resident?.uniform==='bartender'&&!staff?.walking&&!staff?.interaction&&resortBarState.servingUntil>estimatedServerTick();
    const st = resident ? { anim: staff?.walking ? Anim.Walk : staffPair ? ((staffPair.kind==='cuddle'||staffPair.kind==='standingLotus')?Anim.CuddlePeer:staffPair.kind==='holdhands'?Anim.Idle:PAIR_SPECS[staffPair.kind].anim) : barServing ? Anim.ServeDrink : Anim.Idle, flags: staffPair ? (staffPair.kind==='holdhands'?Flag.HoldFollower:staffPair.kind==='cuddle'?Flag.Cuddling:staffPair.kind==='dance'?Flag.PartnerDance:0) : 0, partner: staffPair?.customer ?? -1, animStart: staffPair?.startedTick ?? (barServing?resortBarState.servingUntil-3*TICK_RATE:0) } : animOf(id, myId);
    if (st.flags & Flag.Crouched) {
      st.anim = st.anim === Anim.Walk || st.anim === Anim.Run ? Anim.CrouchWalk : Anim.Crouch;
    }
    let furnitureSeat;
    if (st.anim === Anim.Sit) {
      const seat = furnitureSeat = seatAt(zoneGeometry(useUI.getState().zone).seats, x, z);
      if (seat) {
        const offset = seatedOffset(seat, BENCH_SEAT_HEIGHT);
        x += offset.x; y += offset.y; z += offset.z;
      }
    }
    const swimming = (st.flags & Flag.Swimming) !== 0;
    if (swimming) st.anim = st.anim === Anim.Walk || st.anim === Anim.Run ? Anim.Swim : Anim.TreadWater;
    else if ((st.flags & Flag.Drinking) && st.anim !== Anim.Sit) st.anim = Anim.Drink;
    waterDepth.current = THREE.MathUtils.damp(waterDepth.current, swimming ? (st.anim === Anim.Swim ? .96 : 1.19) : 0, 9, dt);
    y -= waterDepth.current;
    const held=!resident?resortBarState.held[id]:undefined;
    const canCarry=!!held&&!swimming&&!(st.flags&(Flag.HoldLeader|Flag.HoldFollower|Flag.Cuddling|Flag.PartnerDance|Flag.Pointing))&&(st.anim===Anim.Idle||st.anim===Anim.Walk||st.anim===Anim.Run||st.anim===Anim.Sit||st.anim===Anim.Crouch||st.anim===Anim.CrouchWalk);
    if(carried.current)carried.current.visible=canCarry&&held?.item!=='samosa';
    if(clay.current)clay.current.visible=held?.item==='chai';
    if(cooler.current)cooler.current.visible=!!held&&RESORT_MENU[held.item].kind==='mocktail';
    if(snack.current)snack.current.visible=canCarry&&held?.item==='samosa';
    if(bite.current)bite.current.visible=canCarry&&held?.item==='samosa'&&held.action==='sip'&&biteWeight((estimatedServerTick()-(held.startedTick??0))/TICK_RATE)>.08;
    if(juice.current&&held)juice.current.material.color.set(RESORT_MENU[held.item].color);
    if (cup.current) cup.current.visible = !canCarry && ( !!(st.flags & Flag.Drinking) || st.anim === Anim.Drink || st.anim === Anim.ServeDrink);
    const elapsed = staffPair ? (estimatedServerTick()-staffPair.startedTick)/TICK_RATE : barServing ? (estimatedServerTick()-(resortBarState.servingUntil-3*TICK_RATE))/TICK_RATE :
      (serverClock.tick - st.animStart) / TICK_RATE + (performance.now() - serverClock.receivedAt) / 1000;
    const jumpProgress = st.anim === Anim.Jump ? THREE.MathUtils.clamp(elapsed / (JUMP_TICKS * TICK_DT), 0, 1) : 0;
    const airborne = THREE.MathUtils.clamp((jumpProgress - JUMP_TAKEOFF) / (JUMP_TOUCHDOWN - JUMP_TAKEOFF), 0, 1);
    y += 4 * JUMP_HEIGHT * airborne * (1 - airborne);
    if (contact.current) {
      contact.current.visible = !swimming && y - surface < 0.18;
      contact.current.position.set(x, surface + .031, z);
    }
    g.position.set(x, y, z);
    const reclined=st.anim===Anim.Sit&&furnitureSeat?.pose==='recline';
    const selectedAction=reclined?reclineAction:actions[st.anim];
    const cur = current.current;
    const partnerDance = (st.flags & Flag.PartnerDance) !== 0;
    const cuddling = st.anim === Anim.Cuddle || st.anim === Anim.CuddlePeer;
    const clubDance = isClubDance(st.anim);
    if (!cur || cur.action !== selectedAction || cur.anim !== st.anim || (cur.start !== st.animStart && (partnerDance || clubDance || cuddling || !ANIM_LOOPS[st.anim]))) {
      const next = selectedAction;
      const prev = cur?.action ?? null;
      next.reset();
      // Paired and one-shot clips start where the server says they started, so both players are in sync.
      if (partnerDance || clubDance || cuddling) {
        next.time = Math.max(0, elapsed - dt) % next.getClip().duration;
      } else if (!ANIM_LOOPS[st.anim]) {
        next.time = THREE.MathUtils.clamp(elapsed - (st.anim === Anim.Jump ? dt : 0), 0, next.getClip().duration);
      }
      next.setEffectiveWeight(1).play();
      if (prev && prev !== next) {
        const jumping = st.anim === Anim.Jump || cur?.anim === Anim.Jump;
        const changingGait = (st.anim === Anim.Walk || st.anim === Anim.Run) &&
          (cur?.anim === Anim.Walk || cur?.anim === Anim.Run);
        if (changingGait) next.time = prev.time / prev.getClip().duration * next.getClip().duration;
        next.crossFadeFrom(prev, st.anim === Anim.Jump ? 0.035 : jumping ? 0.10 : changingGait ? 0.28 : 0.20, false);
      }
      current.current = { anim: st.anim, start: st.animStart, action:next };
    }
    const hold = holdActions && (st.flags & Flag.HoldLeader ? 'right' : st.flags & Flag.HoldFollower ? 'left' : null);
    if (holdActions && holding.current !== hold) {
      if (holding.current) holdActions[holding.current].fadeOut(0.18);
      if (hold) holdActions[hold].reset().fadeIn(0.18).play();
      holding.current = hold;
    }
    if (st.anim === Anim.Walk) actions[Anim.Walk].timeScale = gait && gait.walkSpeed > .1 ? THREE.MathUtils.clamp(lp.speed / gait.walkSpeed, .5, 2.4)
      : THREE.MathUtils.clamp(lp.speed / WALK_SPEED, .6, 1.4);
    if (st.anim === Anim.Run) {
      // The authored sprint covers 5.5 m per 2/3 second at source scale.
      const referenceSpeed = rig.motion ? 8.25 * rig.root.scale.y : RUN_SPEED;
      actions[Anim.Run].timeScale = THREE.MathUtils.clamp(lp.speed / referenceSpeed, 0.55, 1.35);
    }
    if (cuddling) actions[st.anim].time = Math.max(0,elapsed-Math.min(dt,.1)) % actions[st.anim].getClip().duration;
    mixer.update(dt);
    {
      presenceLight.value = 1 - resortDaylight.night * .8;
      // A small shadow under each foot that tightens as the foot lifts.
      const grounded = !!contact.current?.visible;
      for (const [sole, bone] of [[leftSole.current, rig.bones.leftFoot], [rightSole.current, rig.bones.rightFoot]] as const) {
        if (!sole) continue;
        sole.visible = grounded && g.visible;
        if (!sole.visible) continue;
        bone.getWorldPosition(sole.position);
        const lift = THREE.MathUtils.clamp((sole.position.y - surface - .1) / .22, 0, 1);
        sole.position.y = surface + .036;
        sole.rotation.y = ry;
        sole.scale.set(.2 * (1 - lift * .7), 1, .34 * (1 - lift * .7));
      }
    }
    if(furnitureSeat){if(reclined)reclinedFeet(rig,furnitureSeat,ry,surface);else seatedFeet(rig,furnitureSeat,ry,surface);}
    if(isLocal) {
      const gait=actions[st.anim], contacts=gaitContacts?.get(st.anim as typeof Anim.Walk | typeof Anim.Run | typeof Anim.CrouchWalk);
      const moving=!!contacts && local.spawned && !swimming && inst>.05 && inst<12 && document.visibilityState==='visible';
      const feet=footstepClock.update(st.anim,gait.time/gait.getClip().duration,contacts ?? [],useUI.getState().revision,dt,moving);
      for(const foot of feet) playFootstep({foot,running:st.anim===Anim.Run,crouched:st.anim===Anim.CrouchWalk});
    }
    // Both imported roles use the same snapshot clock and pair start. The
    // procedural player's extrapolated elapsed time can run ahead during jitter.
    if(imported.requested && imported.startedTick!==undefined)imported.playback?.sampleServerTick(estimatedServerTick(),imported.startedTick);
    if (!resident) {
      pointWeight.current = THREE.MathUtils.damp(pointWeight.current, st.flags & Flag.Pointing ? 1 : 0, 16, dt);
      if (pointWeight.current > 0.001) {
        rig.bones.rightUpperArm.quaternion.slerp(pointShoulder, pointWeight.current);
        rig.bones.rightLowerArm.quaternion.slerp(pointElbow, pointWeight.current);
      }
    } else {
      pointWeight.current = 0;
    }
    // Hand IK for paired interactions. It updates the bones it reads in world space.
    const handhold = (!resident || !!staffPair) && Boolean(st.flags & (Flag.HoldLeader | Flag.HoldFollower));
    if ((!resident || staffPair) && !handhold) applyPairIK(rig, st, ry, dt, ik.current);
    if (clubDance) applyDanceContacts(rig, st.anim, x, y, z, ry, elapsed);
    if(barServing){const pose=bartenderHands(elapsed);applyBartenderPose(rig,elapsed);if(cup.current){cup.current.visible=pose.visible;uprightProp(cup.current,0,ry);}if(shaker.current){shaker.current.visible=pose.visible&&elapsed<2.4;uprightProp(shaker.current,pose.tilt,ry);}}else if(shaker.current)shaker.current.visible=false;
    const smoking = st.anim === Anim.Smoke;
    if (cigarette.current) cigarette.current.visible = smoking;
    const smoke = smoking ? smokingTiming(elapsed) : null;
    if (smoke) reachMouth(rig, smoke.draw, true);
    else if (st.anim === Anim.BlowKiss) reachMouth(rig, kissContactWeight(elapsed), false);
    else if (st.anim === Anim.Drink || (st.flags & Flag.Drinking)) reachMouth(rig, drinkSipWeight(elapsed), false);
    if(canCarry&&held){
      const age=(estimatedServerTick()-(held.startedTick??0))/TICK_RATE;
      const raise=held.action==='toast'&&age<2.4?Math.sin(Math.PI*Math.min(age/2.4,1)):0;
      const stationary=st.anim!==Anim.Walk&&st.anim!==Anim.Run&&st.anim!==Anim.CrouchWalk;
      const weight=held.action==='sip'&&age<2.4&&stationary?biteWeight(age):0;
      if(held.item==='samosa')eatingPose(rig,weight);
      else refreshmentDrinkPose(rig,weight,raise,RESORT_MENU[held.item].kind==='mocktail');
    }
    const age = smoke?.puffAge ?? 0;
    if (puff.current) {
      puff.current.visible = age > 0 && age < 1;
      if (puff.current.visible) {
        puff.current.position.set(-age * 0.08, 0.04 + age * 0.28, 0.15 + age * 0.32);
        puff.current.scale.set(0.025 + age * 0.085, 0.02 + age * 0.06, 0.023 + age * 0.075);
        puff.current.material.opacity = 0.24 * Math.sin(Math.PI * age);
      }
    }

    const clothForce = Math.min(0.48, lp.speed * 0.065) * (0.65 + 0.35 * Math.sin(mixer.time * (st.anim === Anim.Run ? 12 : 8)));
    const clothSway = -Math.sin(mixer.time * (st.anim === Anim.Run ? 10 : 6)) * Math.min(0.42, lp.speed * 0.095);
    if (handhold) holdFrame.current = { state: st, ry, clothForce, clothSway };
    else rig.update?.(dt, resident ? speech ?? 0 : voice.level(userId), clothForce, clothSway);
    if (rig.update || reclined || swimming || (st.flags & Flag.Crouched)) {
      rig.headTop.getWorldPosition(v1);
      anchor.x = v1.x;
      anchor.z = v1.z;
      anchor.y = v1.y;
    } else {
      anchor.x = x;
      anchor.z = z;
      anchor.y = y + (st.anim === Anim.Sit ? 1.5 : 1.97) * appearance.height;
    }
    anchor.visible = g.visible;
  }, -0.5);

  // The two shoulders must both be in this frame's animated pose before aiming either wrist.
  useFrame((_, dt) => {
    const frame = holdFrame.current;
    if (!frame) return;
    applyPairIK(rig, frame.state, frame.ry, dt, ik.current);
    rig.update?.(dt, voice.level(userId), frame.clothForce, frame.clothSway);
  });

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (isLocal || e.delta > 6) return;
    e.stopPropagation();
    if(resident && useUI.getState().canManageWorld)useUI.getState().set({menuTarget:id});
    else if (resident) game.talkToResident({ id });
    else useUI.getState().set({ menuTarget: id });
  };

  return (
    <>
      <GroundContact mesh={contact} width={0.9} length={0.9} />
      <GroundContact mesh={leftSole} width={0.2} length={0.34} /><GroundContact mesh={rightSole} width={0.2} length={0.34} />
      <group ref={group} onClick={onClick} userData={{person:true}}>
        <primitive object={rig.root} />
      </group>
      {createPortal(
        <mesh ref={cup} visible={false} position={[.025, -.085, .065]} rotation-z={-.24}>
          <cylinderGeometry args={[.049, .038, .12, 10]} />
          <meshStandardMaterial color={resident ? "#b9c5c8" : "#ddb275"} metalness={resident ? .12 : 0} roughness={.32} />
        </mesh>, rig.bones.rightHand,
      )}
      {!resident&&createPortal(<group ref={carried} visible={false} position={REFRESHMENT_ANCHOR.cup}>
        <group ref={clay}><mesh><cylinderGeometry args={[.055,.038,.105,12]}/><meshStandardMaterial color="#a76d3d" roughness={.85}/></mesh><mesh position-y={.053}><cylinderGeometry args={[.047,.047,.003,12]}/><meshStandardMaterial color="#6a3f1f" roughness={.5}/></mesh></group>
        <group ref={cooler}><mesh><cylinderGeometry args={[.047,.038,.17,12]}/><meshStandardMaterial color="#e9dfc9" roughness={.3}/></mesh><mesh ref={juice} position-y={.086}><cylinderGeometry args={[.039,.039,.004,12]}/><meshStandardMaterial color="#a8bd61" roughness={.3}/></mesh><mesh position={[.028,.12,0]} rotation-z={-.12}><cylinderGeometry args={[.003,.003,.12,6]}/><meshStandardMaterial color="#c9ad73" metalness={.5}/></mesh></group>
      </group>,rig.bones.rightHand)}
      {!resident&&createPortal(<group ref={snack} visible={false} position={REFRESHMENT_ANCHOR.plate} name="Plate held below the face"><mesh><cylinderGeometry args={[.12,.10,.016,14]}/><meshStandardMaterial color="#e9dfc9" roughness={.5}/></mesh>{[-.052,.052].map(x=><mesh key={x} position={[x,.043,0]} rotation={[.4,.5,.2]}><tetrahedronGeometry args={[.047,0]}/><meshStandardMaterial color="#bd863f" roughness={.85}/></mesh>)}</group>,rig.bones.leftHand)}
      {!resident&&createPortal(<mesh ref={bite} visible={false} position={REFRESHMENT_ANCHOR.bite} name="Small food bite"><tetrahedronGeometry args={[.027,0]}/><meshStandardMaterial color="#bd863f" roughness={.85}/></mesh>,rig.bones.rightHand)}
      {resident?.uniform==='bartender'&&createPortal(<group ref={shaker} visible={false} position={[0,-.075,.045]}><mesh><cylinderGeometry args={[.037,.028,.14,12]}/><meshStandardMaterial color="#b9c5c8" metalness={.7} roughness={.3}/></mesh><mesh position-y={.081}><cylinderGeometry args={[.018,.036,.025,12]}/><meshStandardMaterial color="#c9ad73" metalness={.65} roughness={.3}/></mesh></group>,rig.bones.leftHand)}
      {resident?.uniform==='bartender'&&createPortal(<group name="Emerald bartender apron"><mesh position={[0,-.19,.13]}><boxGeometry args={[.31,.48,.025]}/><meshStandardMaterial color="#092d29" roughness={.85}/></mesh><mesh position={[0,-.11,.15]}><boxGeometry args={[.18,.018,.006]}/><meshStandardMaterial color="#c9ad73" metalness={.4}/></mesh></group>,rig.nativeMotion?.nodes.get('chest')??rig.bones.chest)}
      {!resident && createPortal(
        <group name="ordinary-cigarette" ref={cigarette} visible={false} position={[0.022, -0.08, 0.024]} rotation-z={-1.1}>
          <mesh geometry={cigaretteShape} material={cigaretteFilter} position-y={-0.012} scale={[0.0044, 0.026, 0.0044]} />
          <mesh geometry={cigaretteShape} material={cigarettePaper} position-y={0.024} scale={[0.0044, 0.046, 0.0044]} />
          <mesh geometry={cigaretteShape} material={cigaretteEmber} position-y={0.049} scale={[0.004, 0.004, 0.004]} />
        </group>, rig.bones.rightHand,
      )}
      {!resident && createPortal(
        <mesh ref={puff} geometry={smokeShape} visible={false}>
          <meshBasicMaterial color="#d6d4d0" transparent depthWrite={false} />
        </mesh>, rig.bones.head)}
    </>
  );
}

function reachMouth(rig: Rig, weight: number, smoking: boolean): void {
  if (weight <= 0.001) return;
  const b = rig.bones;
  const mouthY = rig.motion ? -0.015 : 0.035;
  b.head.localToWorld(target.set(smoking ? -0.135 : -0.087, mouthY - 0.045, 0.16));
  b.chest.localToWorld(pole.set(-0.38, -0.26, 0.13));
  solveTwoBone(b.rightUpperArm, b.rightLowerArm, b.rightHand, target, pole, weight);
  // Keep the fingers angled in toward the lips as the wrist reaches the face.
  b.head.localToWorld(v1.set(-0.01, mouthY, 0.18));
  b.rightLowerArm.getWorldQuaternion(wristParent).invert();
  wristAim.setFromUnitVectors(DOWN, v1.sub(target).normalize().applyQuaternion(wristParent));
  b.rightHand.quaternion.slerp(wristAim, weight);
}

function verticalReach(rig: Rig, side: 'left' | 'right', shoulder: THREE.Vector3): number {
  const { bones, root } = rig;
  const reach = (bones[`${side}LowerArm`].position.length() + bones[`${side}Hand`].position.length()) *
    root.scale.y - 0.015;
  const horizontal = (shoulder.x - target.x) ** 2 + (shoulder.z - target.z) ** 2;
  return Math.sqrt(Math.max(0, reach ** 2 - horizontal));
}

/** Keep the shared target inside the overlap of both arms' reach at its horizontal position. */
function limitContactHeight(rig: Rig, side: 'left' | 'right', partner: Rig, peerSide: 'left' | 'right') {
  const reach = verticalReach(rig, side, v1);
  const peerReach = verticalReach(partner, peerSide, v2);
  const min = Math.max(v1.y - reach, v2.y - peerReach);
  const max = Math.min(v1.y + reach, v2.y + peerReach);
  target.y = min <= max ? THREE.MathUtils.clamp(target.y, min, max) : (min + max) * 0.5;
}

function applyPairIK(
  rig: Rig,
  st: { anim: AnimId; flags: number; partner: number; animStart: number },
  ry: number,
  dt: number,
  w: { left: number; right: number },
): void {
  const partner = st.partner !== -1 ? avatarRigs.get(st.partner) : undefined;
  let wantL = 0;
  let wantR = 0;
  const b = rig.bones;
  fwd.set(Math.sin(ry), 0, Math.cos(ry));
  right.set(-Math.cos(ry), 0, Math.sin(ry));
  const elapsed = (serverClock.tick - st.animStart) / TICK_RATE + (performance.now() - serverClock.receivedAt) / 1000;

  if (partner) {
    const pb = partner.bones;
    if (st.anim === Anim.Handshake) {
      b.rightUpperArm.getWorldPosition(v1);
      pb.rightUpperArm.getWorldPosition(v2);
      target.addVectors(v1, v2).multiplyScalar(0.5);
      target.y -= 0.3;
      const d = PAIR_SPECS.handshake.duration;
      if (elapsed > 0.25 && elapsed < d - 0.3) {
        target.y += elapsed > 0.6 && elapsed < d - 0.6 ? Math.sin((elapsed - 0.6) * 14) * 0.04 : 0;
        limitContactHeight(rig, 'right', partner, 'right');
        wantR = 1;
      }
    } else if (st.anim === Anim.HighFive) {
      b.rightUpperArm.getWorldPosition(v1);
      pb.rightUpperArm.getWorldPosition(v2);
      target.addVectors(v1, v2).multiplyScalar(0.5);
      target.y += 0.34;
      limitContactHeight(rig, 'right', partner, 'right');
      if (elapsed > 0.3 && elapsed < 1.15) wantR = 1;
    } else if (st.anim === Anim.Cuddle || st.anim === Anim.CuddlePeer) {
      if (elapsed > .12) { if (st.anim === Anim.Cuddle) wantR=1; else wantL=1; }
    } else if (st.anim === Anim.Hug) {
      if (elapsed > 0.2 && elapsed < PAIR_SPECS.hug.duration - 0.35) wantL = wantR = 1;
    } else if (st.flags & (Flag.HoldLeader | Flag.HoldFollower)) {
      const leader = (st.flags & Flag.HoldLeader) !== 0;
      const side = leader ? 'right' : 'left';
      const peerSide = leader ? 'left' : 'right';
      b[`${side}UpperArm`].getWorldPosition(v1);
      pb[`${peerSide}UpperArm`].getWorldPosition(v2);
      target.addVectors(v1, v2).multiplyScalar(0.5);
      target.y -= 0.5;
      target.addScaledVector(fwd, 0.08);
      limitContactHeight(rig, side, partner, peerSide);
      if (leader) wantR = 1;
      else wantL = 1;
    }
  }

  const rate = Math.min(1, dt * 7);
  w.left += (wantL - w.left) * rate;
  w.right += (wantR - w.right) * rate;
  if ((!wantL && !wantR) || (w.left < 0.005 && w.right < 0.005)) return;

  if ((st.anim === Anim.Cuddle || st.anim === Anim.CuddlePeer) && partner) {
    const initiator=st.anim===Anim.Cuddle, side=initiator?'right':'left';
    const upper=b[`${side}UpperArm`],lower=b[`${side}LowerArm`],hand=b[`${side}Hand`];
    upper.getWorldPosition(v1);
    if (initiator) partner.bones.rightUpperArm.getWorldPosition(target);
    else {partner.bones.chest.getWorldPosition(target);target.y-=.15*partner.root.scale.y;}
    target.addScaledVector(fwd,(initiator ? -.07 : -.13)*partner.root.scale.y);
    const reach=(lower.position.length()+hand.position.length())*rig.root.scale.y*.97;
    v2.copy(target).sub(v1);
    if (v2.length()>reach)target.copy(v1).add(v2.setLength(reach));
    pole.copy(v1).addScaledVector(fwd,-.4).addScaledVector(UP,initiator ? .10 : -.23);
    solveTwoBone(upper,lower,hand,target,pole,w[side]);
    return;
  }
  if (st.anim === Anim.Hug && partner) {
    partner.bones.chest.getWorldPosition(v2);
    const shoulderWidth = partner.bones.leftUpperArm.position.x * partner.root.scale.x;
    for (const side of ['left', 'right'] as const) {
      if (w[side] < 0.005) continue;
      const sign = side === 'left' ? -1 : 1;
      const upper = b[`${side}UpperArm`];
      const lower = b[`${side}LowerArm`];
      const hand = b[`${side}Hand`];
      upper.getWorldPosition(v1);
      // Aim along the partner's side, toward the back. Reserve arm length for
      // elbow bend so a short arm wraps across the near ribs instead of locking out.
      target.copy(v2).addScaledVector(fwd, 0.055);
      target.addScaledVector(right, sign * (shoulderWidth + 0.035));
      target.y += (side === 'left' ? 0.14 : -0.03) * partner.root.scale.y;
      const reach = (lower.position.length() + hand.position.length()) * rig.root.scale.y;
      const reachForHug = reach * 0.90;
      const x = target.x - v1.x;
      const z = target.z - v1.z;
      const along = x * fwd.x + z * fwd.z;
      const lateral = x * right.x + z * right.z;
      const height = target.y - v1.y;
      const forwardReach = Math.sqrt(Math.max(0, reachForHug ** 2 - lateral ** 2 - height ** 2));
      if (along > forwardReach) target.addScaledVector(fwd, forwardReach - along);
      pole.copy(v1).addScaledVector(right, sign * 0.49).addScaledVector(UP, -0.26);
      solveTwoBone(upper, lower, hand, target, pole, w[side]);
      if (rig.motion) {
        lower.getWorldQuaternion(wristParent).invert();
        target.copy(fwd).multiplyScalar(0.65).addScaledVector(right, -sign);
        target.applyQuaternion(wristParent).normalize();
        wristAim.setFromUnitVectors(DOWN, target);
        hand.quaternion.slerp(wristAim, w[side] * 0.70);
      }
    }
    return;
  }

  if (w.right > 0.005) {
    b.rightUpperArm.getWorldPosition(pole);
    pole.addScaledVector(right, 0.35).addScaledVector(UP, -0.4).addScaledVector(fwd, -0.3);
    solveTwoBone(b.rightUpperArm, b.rightLowerArm, b.rightHand, target, pole, w.right);
  }
  if (w.left > 0.005) {
    b.leftUpperArm.getWorldPosition(pole);
    pole.addScaledVector(right, -0.35).addScaledVector(UP, -0.4).addScaledVector(fwd, -0.3);
    solveTwoBone(b.leftUpperArm, b.leftLowerArm, b.leftHand, target, pole, w.left);
  }
}

