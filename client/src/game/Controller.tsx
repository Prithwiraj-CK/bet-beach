import {atResortBar,RESORT_BAR} from '@afterlife/shared';
import { resortArea } from '@afterlife/shared';
import { characterBoxes, characterPosition } from './characterPlacement';
/**
 * Local player: fixed-tick prediction, render interpolation, third-person camera, proximity prompts and spatial-voice listener updates.
 */
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { Anim, Flag, INTERACT_RADIUS, PLAYER_RADIUS, SEAT_RADIUS, TICK_DT, inResortPool, resolveCircle, residentsIn, stepHandhold, stepLocomotion, WALK_SPEED, zoneGeometry } from '@afterlife/shared';
import { game } from '../net/game';
import { alignLocalHandhold, local, remotes, sampleRemotePoses } from './state';
import { useUI } from './store';
import { moveIntent, movementInputBlocked } from './input';
import { voice } from '../voice/voice';
import { updateResidentListener } from '../audio/residentGreeting';
import { clipCamera } from './cameraCollision';
import { followPrediction, newFollow } from './followPrediction';
import { DESK_FOV, deskPose, deskScreen, effectiveView } from './deskCamera';

const cam = { yaw: Math.PI, pitch: 0.32, dist: 6.5, targetDist: 6.5 };
const camTarget = new THREE.Vector3();
const camWant = new THREE.Vector3();
const dirV = new THREE.Vector3();
const deskLook = new THREE.Vector3();

function angleLerp(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function Controller({ touch }: { touch: boolean }) {
  const { camera, gl } = useThree();
  const zone = useUI((s) => s.zone);
  const promptTimer = useRef(0);
  const wasOnFoot = useRef(false);
  const follow = useRef(newFollow());
  const arrival = useRef(-1);
  const atTV = useRef(false);
  const tvFaced = useRef(false);
  /** The camera tilt to give back on standing up from a TV sofa; null while not seated at a TV. */
  const seatedPitch = useRef<number | null>(null);

  useEffect(() => {
    const el = gl.domElement;
    const surface=el.parentElement??el; // The TV DOM and transparent canvas share this event surface.
    type Point = { x: number; y: number };
    const fingers = new Map<number, Point>();
    let mouse: { id: number; at: Point } | null = null;

    function orbit(dx: number, dy: number) {
      cam.yaw -= dx * 0.0055;
      cam.pitch = THREE.MathUtils.clamp(cam.pitch + dy * .004, -.15, 1.2);
    }
    const point = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY });

    function down(e: PointerEvent) {
      if (e.pointerType === 'touch') {
        if (!touch || movementInputBlocked() || fingers.size >= 2) return;
        el.setPointerCapture(e.pointerId);
        fingers.set(e.pointerId, point(e));
        return;
      }
      mouse = { id: e.pointerId, at: point(e) };
    }
    function move(e: PointerEvent) {
      const next = point(e);
      if (e.pointerType !== 'touch') {
        if (mouse?.id !== e.pointerId) return;
        orbit(next.x - mouse.at.x, next.y - mouse.at.y);
        mouse.at = next;
        return;
      }
      const previous = fingers.get(e.pointerId);
      if (!previous || movementInputBlocked()) return;
      // One finger turns the camera. There is no zoom: the camera stays at its set distance.
      if (fingers.size === 1) orbit(next.x - previous.x, next.y - previous.y);
      fingers.set(e.pointerId, next);
    }
    function up(e: PointerEvent) {
      fingers.delete(e.pointerId);
      if (mouse?.id === e.pointerId) mouse=null;
    }
    function reset() {
      fingers.clear();
      mouse = null;
    }
    const unsubscribe = useUI.subscribe((state) => {
      if (fingers.size && movementInputBlocked(state)) fingers.clear();
    });
    surface.addEventListener('pointerdown', down);
    el.addEventListener('lostpointercapture', up);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', reset);
    window.addEventListener('resize', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      unsubscribe();
      surface.removeEventListener('pointerdown', down);
      el.removeEventListener('lostpointercapture', up);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', reset);
      window.removeEventListener('resize', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, [gl, touch]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    if (!local.spawned) {
      arrival.current = -1;
      wasOnFoot.current = false;
      follow.current.active = false;
      local.cx = local.cz = 0;
      return;
    }
    const { zoneFade } = useUI.getState();
    if (zoneFade !== arrival.current) {
      arrival.current = zoneFade;
      cam.yaw = local.rry;
      cam.pitch = .17;
      cam.targetDist = 4.9;
    }
    const flags = local.last?.[5] ?? 0;
    const locked = (flags & Flag.Locked) !== 0;
    const leader = (flags & Flag.HoldLeader) !== 0;
    const crouched = (flags & Flag.Crouched) !== 0;
    const world = zoneGeometry(zone).collision;
    const { forward, strafe, run } = moveIntent();

    // Fixed-tick prediction, identical to the server's simulation.
    local.accumulator += dt;
    while (local.accumulator >= TICK_DT) {
      local.accumulator -= TICK_DT;
      local.px = local.x;
      local.pz = local.z;
      local.pry = local.ry;
      local.plevel = local.level;
      let dx = 0;
      let dz = 0;
      if (forward || strafe) {
        // Camera looks along (sin yaw, cos yaw); right of that is (-cos yaw, sin yaw).
        const fx = Math.sin(cam.yaw);
        const fz = Math.cos(cam.yaw);
        dx = fx * forward + -fz * strafe;
        dz = fz * forward + fx * strafe;
        const len = Math.hypot(dx, dz);
        dx /= len;
        dz /= len;
      }
      const moving = dx !== 0 || dz !== 0;
      if (moving || (!locked && (local.vx || local.vz))) {
        const input = { s: ++local.seq, x: Math.round(dx * 1000) / 1000, z: Math.round(dz * 1000) / 1000, r: (run ? 1 : 0) as 0 | 1 };
        if (!locked) {
          const slow = crouched || inResortPool(zone, local.x, local.z);
          const obstacles = characterBoxes(zone);
          const next = leader ? stepHandhold(local, input.x, input.z, world, obstacles).leader
            : stepLocomotion(local, input.x, input.z, run, world, obstacles, slow);
          Object.assign(local, next);
          local.pending.push(input);
        }
        game.input(input);
      }
      const speedSquared = local.vx * local.vx + local.vz * local.vz;
      local.moving = !locked && speedSquared > 0.04;
      local.running = !leader && !crouched && speedSquared > (WALK_SPEED + 0.6) ** 2;
    }

    // Render position: interpolate between the last two simulation ticks, then smooth corrections.
    const alpha = local.accumulator / TICK_DT;
    sampleRemotePoses(performance.now());
    const tx = local.px + (local.x - local.px) * alpha;
    const tz = local.pz + (local.z - local.pz) * alpha;
    const k = locked ? Math.min(1, dt * 10) : Math.min(1, dt * 25);
    if (!locked) {
      const shown = followPrediction(follow.current, { x: local.rx, z: local.rz }, { x: tx, z: tz }, { x: local.cx, z: local.cz }, dt);
      local.rx = shown.x;
      local.rz = shown.z;
    } else {
      follow.current.active = false;
      local.rx += (tx - local.rx) * k;
      local.rz += (tz - local.rz) * k;
    }
    local.cx = local.cz = 0;
    local.rlevel += (local.plevel + (local.level - local.plevel) * alpha - local.rlevel) * k;
    local.rry = angleLerp(local.rry, local.ry, Math.min(1, dt * 12));

    if (!locked) {
      const clear = resolveCircle(local.rx, local.rz, PLAYER_RADIUS, world, characterBoxes(zone));
      local.rx = clear.x;
      local.rz = clear.z;
    }
    alignLocalHandhold(world);

    // At a TV the camera stands back, facing it, so the terminal fits the screen and the player stays in view.
    const tv = deskScreen(), tvView = tv ? effectiveView() : 'side';
    // On the TV in the world the camera stays free: it only turns to face the screen once, as the desk opens.
    if (tv && tvView === 'tv') {
      if (!tvFaced.current) { tvFaced.current = true; const yaw = Math.atan2(-Math.sin(tv.ry), -Math.cos(tv.ry)); cam.yaw = yaw; local.viewYaw = yaw; }
    } else tvFaced.current = false;
    // Sitting down at a TV: look level over the sofa so the whole terminal is on screen. The camera stays free.
    const sofaTV = tv && tvView === 'tv' && local.last?.[4] === Anim.Sit ? tv : null;
    if (sofaTV && seatedPitch.current === null) {
      seatedPitch.current = cam.pitch;
      cam.pitch = .02;
      cam.yaw = local.viewYaw = Math.atan2(-Math.sin(sofaTV.ry), -Math.cos(sofaTV.ry));
    } else if (!sofaTV && seatedPitch.current !== null) {
      cam.pitch = seatedPitch.current;
      seatedPitch.current = null;
    }
    if (tv && (tvView === 'screen' || tvView === 'focus')) {
      const pose = deskPose(tv, tvView, window.innerWidth, window.innerHeight, { x: local.rx, z: local.rz });
      if (!atTV.current) {
        atTV.current = true;
        deskLook.copy(camTarget);
        cam.yaw = pose.yaw;
      }
      const k = 1 - Math.exp(-dt * 4.5);
      camera.position.lerp(camWant.set(pose.x, pose.y, pose.z), k);
      deskLook.lerp(camTarget.set(pose.lookX, pose.y, pose.lookZ), k);
      if (camera instanceof THREE.PerspectiveCamera && (camera.fov !== DESK_FOV || camera.near !== 0.1)) {
        camera.fov = DESK_FOV; camera.near = 0.1; camera.updateProjectionMatrix();
      }
      camera.lookAt(deskLook);
      wasOnFoot.current = false;
      local.viewYaw = pose.yaw;
      // The player turns to face the TV (shown on this screen only; the heading others see is the server's).
      local.rry = angleLerp(local.rry, pose.yaw, Math.min(1, dt * 6));
      // The panel fades in once the camera has arrived.
      const arrived = camera.position.distanceTo(camWant) < 0.25;
      if (arrived !== useUI.getState().deskReady) useUI.getState().set({ deskReady: arrived });
    } else {
    if (atTV.current) { atTV.current = false; if (useUI.getState().deskReady) useUI.getState().set({ deskReady: false }); }
    // Third-person camera, also while a desk is open beside the game.
    cam.dist += (cam.targetDist - cam.dist) * Math.min(1, dt * 8);
    // Follow the walker's translation immediately while still easing the orbit and zoom.
    // Easing translation too makes the player drift against the camera whenever frame times vary.
    if (wasOnFoot.current && Math.hypot(local.rx - camTarget.x, local.rz - camTarget.z) < 3) {
      camera.position.x += local.rx - camTarget.x;
      camera.position.z += local.rz - camTarget.z;
    }
    wasOnFoot.current = true;
    camTarget.set(local.rx, local.rlevel + 1.55, local.rz);
    dirV.set(-Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), -Math.cos(cam.yaw) * Math.cos(cam.pitch));
    camWant.copy(camTarget).addScaledVector(dirV, cam.dist);
    camWant.y = Math.max(camWant.y, 0.4);
    camera.position.lerp(camWant,1-Math.exp(-dt*14));
    clipCamera(camTarget, camera.position);
    if (camera instanceof THREE.PerspectiveCamera) {
      // A slightly longer lens flattens the wide-angle stretch around the island.
      const fov = THREE.MathUtils.damp(camera.fov, 51, 5, dt);
      if (camera.near !== .10 || Math.abs(fov - camera.fov) > 0.025) {
        camera.near = .10;
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    }
    camera.lookAt(camTarget);
    local.viewYaw = cam.yaw;
    }

    voice.updateListener(camera);
    updateResidentListener(camera, camTarget);

    // Context prompt (a few times a second).
    promptTimer.current -= dt;
    if (promptTimer.current <= 0) {
      promptTimer.current = 0.15;
      updatePrompt(locked, flags);
    }
  }, -1);

  return null;
}

export function nearestSeat(): { id: string; d: number; pose?:'recline' } | null {
  const occupied = new Set<string>();
  for (const player of remotes.values()) {
    const position = player.buffer.at(-1);
    if (player.anim === Anim.Sit && position) occupied.add(position.x + ',' + position.z);
  }
  let best: { id: string; d: number; pose?:'recline' } | null = null;
  for (const s of zoneGeometry(useUI.getState().zone).seats) {
    if (occupied.has(s.x + ',' + s.z)) continue;
    const d = Math.hypot(s.x - local.x, s.z - local.z);
    if (d <= SEAT_RADIUS && (!best || d < best.d)) best = { id: s.id, d, pose:s.pose };
  }
  return best;
}

export function nearestInteraction(): { id: number; name: string; d: number; resident: boolean } | null {
  const { players, residents, zone } = useUI.getState();
  let best: { id: number; name: string; d: number; resident: boolean } | null = null;
  for (const r of remotes.values()) {
    const d = Math.hypot(r.rx - local.rx, r.rz - local.rz, r.rlevel - local.rlevel);
    const player = players[r.id];
    if (player && d <= INTERACT_RADIUS && (!best || d < best.d)) best = { id: r.id, name: player.name, d, resident: false };
  }
  if (residents) {
    const atBar = atResortBar(zone,local.rx,local.rz) || Math.hypot(local.rx-RESORT_BAR.meeting.x,local.rz-RESORT_BAR.meeting.z)<=2.2;
    for (const person of residentsIn(zone)) {
      const d = Math.hypot(characterPosition(person).x - local.rx, characterPosition(person).z - local.rz);
      // Across the counter the bartender is in reach from further away.
      if (d <= (atBar?10:INTERACT_RADIUS) && (!best || d < best.d)) best = { id: person.id, name: person.name, d, resident: true };
    }
  }
  return best;
}

function updatePrompt(locked: boolean, flags: number): void {
  const ui = useUI.getState();
  let prompt: string | null = null;
  const sitting = local.last?.[4] === Anim.Sit;
  if (flags & (Flag.HoldLeader | Flag.HoldFollower)) prompt = 'X  Let go of hands';
  else if (flags & Flag.Cuddling) prompt = 'X  Stop cuddling';
  else if (flags & (Flag.PartnerDance | Flag.Twerk | Flag.BarDance | Flag.PoleDance)) prompt = 'X  Stop dancing';
  else if (locked && local.last?.[7]===RESORT_BAR.bartenderId) prompt = 'X  Stop interaction';
  else if (sitting) prompt = 'E  Stand up';
  else if (!locked && local.last?.[9] === undefined) {
    const person = nearestInteraction();
    const actions: string[] = [];
    if (person) actions.push(`F  ${person.resident ? 'Talk to' : 'Interact with'} ${person.name}`);
    const furniture=!(flags&Flag.Swimming)&&nearestSeat();
    if(furniture) actions.push(furniture.pose==='recline'?'E  Lie down':'E  Sit');
    if (actions.length) prompt = actions.join('   ·   ');
  }
  if (!locked && local.last?.[9] === undefined && !(flags & (Flag.HoldLeader | Flag.HoldFollower)) && atResortBar(ui.zone,local.x,local.z)) {
    prompt = ['R  Lagoon Bar menu', ...(prompt ? [prompt] : [])].join('   ·   ');
  }
  const area = 'Bet Beach · '+resortArea(local.x,local.z);
  if (prompt !== ui.prompt || area !== ui.area) ui.set({ prompt, area });
}
