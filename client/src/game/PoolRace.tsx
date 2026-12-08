import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as T from 'three';
import { Anim, lanePoint, POOL_RACE, RACE_SAMPLE_MS, raceSwimmer, randomAppearance, type Appearance, type RaceSwimmer } from '@afterlife/shared';
import { raceClock, useRace, type RaceMarket, type RaceNow } from '../net/race';
import { clips } from './avatar/clips';
import { useAvatarRig } from './avatar/realisticRig';
import { resortPresence } from './avatar/resortPresence';
import { local } from './state';
import { useUI } from './store';

/** Swimmers are drawn this far behind the server, so there is always a next position to move towards. */
const DELAY = 1500;
const MID = (POOL_RACE.lanes[0] + POOL_RACE.lanes[1]) / 2;
const HALF = Math.abs(POOL_RACE.lanes[0] - POOL_RACE.lanes[1]) / 2;

function metresAt(race: RaceNow | null, lane: 0 | 1, now: number): number {
  if (!race) return 0;
  const track = race.tracks[lane], at = (now - DELAY - race.startAt) / RACE_SAMPLE_MS;
  if (at <= 0) return 0;
  const i = Math.floor(at);
  if (i >= track.length - 1) return track[track.length - 1] ?? 0;
  return track[i] + (track[i + 1] - track[i]) * (at - i);
}

function looksOf(s: RaceSwimmer): Appearance {
  let n = [...s.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const random = () => { n = (n * 1664525 + 1013904223) >>> 0; return n / 4294967296; };
  return { ...randomAppearance(random), body: s.id === 'coral' || s.id === 'marina' ? 'female' : 'male', height: 1, build: 0.5, topColor: s.colour };
}

function canvasTexture(width: number, height: number) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace; texture.minFilter = T.LinearFilter; texture.generateMipmaps = false;
  return { ctx: canvas.getContext('2d')!, texture };
}

function NameTag({ swimmer }: { swimmer: RaceSwimmer }) {
  const tag = useMemo(() => {
    const t = canvasTexture(256, 72), g = t.ctx;
    g.fillStyle = 'rgba(5,17,14,0.82)'; g.beginPath(); g.roundRect(4, 4, 248, 64, 20); g.fill();
    g.fillStyle = swimmer.colour; g.font = '700 38px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(swimmer.name, 128, 38);
    t.texture.needsUpdate = true;
    return t.texture;
  }, [swimmer]);
  useEffect(() => () => tag.dispose(), [tag]);
  // Nothing else on the island draws sprites, so the first tag needs a new shader. Building it on first draw
  // stops the game while the player walks up to the pool; the tag stays hidden until it is ready instead.
  const sprite = useRef<T.Sprite>(null);
  const gl = useThree((s) => s.gl), camera = useThree((s) => s.camera), scene = useThree((s) => s.scene);
  useEffect(() => {
    const object = sprite.current;
    if (!object) return;
    let alive = true;
    const show = () => { if (alive) object.visible = true; };
    void gl.compileAsync(object, camera, scene).then(show, show);
    return () => { alive = false; };
  }, [gl, camera, scene]);
  return <sprite ref={sprite} visible={false} position={[0, 2.5, 0]} scale={[2.5, 0.7, 1]}><spriteMaterial map={tag} toneMapped={false} depthWrite={false} /></sprite>;
}

function Swimmer({ lane, id, load }: { lane: 0 | 1; id: string; load: boolean }) {
  const swimmer = raceSwimmer(id);
  const appearance = useMemo(() => looksOf(swimmer), [swimmer]);
  const { rig } = useAvatarRig(appearance, true, true, undefined, load);
  const mixer = useMemo(() => new T.AnimationMixer(rig.root), [rig]);
  const actions = useMemo(() => {
    const all = rig.motion?.clips ?? clips();
    return { swim: mixer.clipAction(all[Anim.Swim]), tread: mixer.clipAction(all[Anim.TreadWater]) };
  }, [mixer, rig]);
  useEffect(() => resortPresence(rig), [rig]);
  useEffect(() => () => { mixer.stopAllAction(); }, [mixer]);
  const body = useRef<T.Group>(null), tagAt = useRef<T.Group>(null), playing = useRef<T.AnimationAction | null>(null), last = useRef({ metres: 0, speed: 0, depth: 1.19 });
  useFrame((_, dt) => {
    const g = body.current;
    if (!g) return;
    const metres = metresAt(useRace.getState().race, lane, raceClock());
    const moved = dt > 0 ? Math.max(0, metres - last.current.metres) / dt : 0;
    last.current.metres = metres;
    last.current.speed += (Math.min(moved, 3) - last.current.speed) * Math.min(1, dt * 4);
    const swimming = last.current.speed > 0.2;
    const next = swimming ? actions.swim : actions.tread;
    if (playing.current !== next) {
      next.reset().fadeIn(playing.current ? 0.3 : 0).play();
      playing.current?.fadeOut(0.3);
      playing.current = next;
    }
    next.timeScale = swimming ? Math.min(1.6, Math.max(0.8, last.current.speed)) : 1;
    mixer.update(dt);
    rig.update?.(dt, 0, 0, 0);
    // The same depths a player sinks to when swimming or treading water.
    last.current.depth = T.MathUtils.damp(last.current.depth, swimming ? 0.96 : 1.19, 9, dt);
    const p = lanePoint(lane, metres);
    g.position.set(p.x, -last.current.depth, p.z);
    // At the finish they turn to face the terrace.
    const heading = metres >= POOL_RACE.distance ? 0 : p.heading;
    let turn = heading - g.rotation.y;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    g.rotation.y += turn * Math.min(1, dt * 8);
    tagAt.current?.position.set(p.x, -0.55, p.z);
  });
  return (
    <>
      <group ref={body}><primitive object={rig.root} /></group>
      <group ref={tagAt}><NameTag swimmer={swimmer} /></group>
    </>
  );
}

const SANS = 'system-ui, -apple-system, "Segoe UI", sans-serif';
const BOARD = { w: 1300, h: 440 };

function paintBoard(g: CanvasRenderingContext2D, race: RaceNow | null, market: RaceMarket | null, now: number, offline: boolean) {
  const { w, h } = BOARD;
  const text = (value: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = 700) => {
    g.fillStyle = color; g.font = `${weight} ${size}px ${SANS}`; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(value, x, y);
  };
  g.fillStyle = '#05110e'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#ffcf5a'; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
  text('POOL RACE', 40, 62, 54, '#ffcf5a', 'left', 800);
  if (!race || !market) {
    text(offline ? 'The race is not answering. Trying again…' : 'Walk up to the pool to start the next race.', w / 2, h / 2, 40, '#ecfff7', 'center');
    text('Bets on pm-AMM · Solana devnet · test money', w / 2, h - 42, 26, '#8fb5a7', 'center', 500);
    return;
  }
  const cancelled = market.phase === 'refunding' || market.outcome === 'void';
  const secs = (until: number) => { const s = Math.max(0, Math.round((until - now) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const status = cancelled ? 'CANCELLED · BETS RETURNED'
    : race.winner ? `${raceSwimmer(race.winner === 'yes' ? race.a : race.b).name.toUpperCase()} WINS`
    : now >= race.startAt ? 'RACING'
    : market.phase === 'betting' && market.commitEnd > now ? `BETS OPEN  ${secs(market.commitEnd)}`
    : `STARTS IN  ${secs(race.startAt)}`;
  text(status, w - 40, 62, 46, '#ecfff7', 'right', 800);
  [race.a, race.b].forEach((id, i) => {
    const s = raceSwimmer(id), y = 160 + i * 112;
    const chance = Math.round(i === 0 ? market.chanceYes : 100 - market.chanceYes);
    const metres = metresAt(race, i as 0 | 1, now), time = race.times[i];
    const running = now >= race.startAt && !cancelled;
    text(s.name, 40, y, 52, s.colour, 'left', 800);
    g.fillStyle = '#12322a'; g.fillRect(290, y - 24, 700, 48);
    g.fillStyle = s.colour; g.fillRect(290, y - 24, 700 * (running ? metres / POOL_RACE.distance : chance / 100), 48);
    text(running ? (time !== null ? `${time.toFixed(2)} s` : `${Math.round(metres)} m`) : `form ${i === 0 ? race.formA : 100 - race.formA}%`, 305, y, 28, '#ecfff7');
    text(`${chance}%`, w - 40, y, 60, '#ecfff7', 'right', 800);
  });
  text(`pot ${market.stakes.pot.toFixed(0)} test USDC · result sealed #${race.commit} · pm-AMM on Solana devnet`, w / 2, h - 42, 26, '#8fb5a7', 'center', 500);
}

function Board() {
  const tex = useMemo(() => canvasTexture(BOARD.w, BOARD.h), []);
  useEffect(() => {
    const paint = () => {
      const s = useRace.getState();
      paintBoard(tex.ctx, s.race, s.market, raceClock(), s.offline);
      tex.texture.needsUpdate = true;
    };
    paint();
    const id = window.setInterval(paint, 500);
    return () => { clearInterval(id); tex.texture.dispose(); };
  }, [tex]);
  const { x, y, z, ry, width, height } = POOL_RACE.board;
  return (
    <group name="pool-race-board" position={[x, 0, z]} rotation-y={ry}>
      <mesh position={[0, y, 0]}><planeGeometry args={[width, height]} /><meshBasicMaterial map={tex.texture} toneMapped={false} /></mesh>
      <mesh position={[0, y, -0.1]}><boxGeometry args={[width + 0.3, height + 0.3, 0.16]} /><meshStandardMaterial color="#0c1412" roughness={0.4} metalness={0.6} /></mesh>
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * (width / 2 - 0.6), (y - height / 2) / 2, -0.1]}>
          <boxGeometry args={[0.22, y - height / 2, 0.22]} /><meshStandardMaterial color="#0c1412" roughness={0.4} metalness={0.6} />
        </mesh>
      ))}
    </group>
  );
}

/** Lane ropes of alternating floats, and a post in each lane's colour at the start wall. */
function Lanes({ colours }: { colours: [string, string] }) {
  const floats = useRef<T.InstancedMesh>(null);
  const places = useMemo(() => [MID - HALF * 2, MID, MID + HALF * 2].flatMap((z) => Array.from({ length: 49 }, (_, i) => ({ x: -16.8 + i * 0.7, z, dark: i % 2 === 0 }))), []);
  useEffect(() => {
    const mesh = floats.current;
    if (!mesh) return;
    const m = new T.Matrix4(), red = new T.Color('#e8483f'), white = new T.Color('#f2f6f5');
    places.forEach((p, i) => { mesh.setMatrixAt(i, m.makeTranslation(p.x, 0.04, p.z)); mesh.setColorAt(i, p.dark ? red : white); });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [places]);
  return (
    <group name="pool-race-lanes">
      <instancedMesh ref={floats} args={[undefined, undefined, places.length]}>
        <sphereGeometry args={[0.1, 8, 6]} /><meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      {([0, 1] as const).map((lane) => (
        <mesh key={lane} position={[POOL_RACE.startX - 1.2, 0.55, POOL_RACE.lanes[lane]]}>
          <boxGeometry args={[0.28, 1.1, 0.28]} /><meshBasicMaterial color={colours[lane]} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

export function PoolRace() {
  const a = useRace((s) => s.race?.a ?? 'coral'), b = useRace((s) => s.race?.b ?? 'finn');
  // The swimmers' models load only once someone comes within sight of the pool.
  const [load, setLoad] = useState(false);
  const ready = useUI((s) => s.sceneReady && s.avatarReady);
  useEffect(() => {
    if (load || !ready) return;
    const id = window.setInterval(() => { if (local.spawned && Math.hypot(local.rx, local.rz - MID) < 55) setLoad(true); }, 500);
    return () => clearInterval(id);
  }, [load, ready]);
  return (
    <group name="pool-race">
      <Lanes colours={[raceSwimmer(a).colour, raceSwimmer(b).colour]} />
      <Board />
      {load && <><Swimmer key={'a-' + a} lane={0} id={a} load /><Swimmer key={'b-' + b} lane={1} id={b} load /></>}
    </group>
  );
}
