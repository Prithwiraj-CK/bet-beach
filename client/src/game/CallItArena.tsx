import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ARENA_KIOSKS, ARENA_PADS, ARENA_PILLARS, ARENA_PYLONS, ARENA_SCREENS, ARENA_STAGE, CALL_IT_ARENA } from '@afterlife/shared';
import type { ArenaScreenKind, Box } from '@afterlife/shared';
import { featuredMarket, onWin, runningRound, useMarkets } from '../net/arenaMarkets';
import { openArena } from '../ui/ArenaButton';
import { C, CANVAS_SIZE, paintArenaScreen, paintLabel, paintPadTile, paintPylon, PYLON_SIZE, type ArenaView } from './arenaCanvas';
import { countCrowd, playerPosition, useArenaLive } from './arenaLive';
import { local } from './state';

const A = CALL_IT_ARENA;
type Finish = 'shell' | 'ceiling' | 'floor' | 'grid' | 'frame' | 'glass' | 'gold' | 'teal' | 'light' | 'yes' | 'no';
const EAST_SCREENS = ARENA_SCREENS.filter((s) => s.ry === -Math.PI / 2);
const SIDE_SCREENS = EAST_SCREENS.filter((s) => s.kind !== 'featured');
const PAD_SPAN = { minX: ARENA_PADS.yes.minX, maxX: ARENA_PADS.yes.maxX, minZ: ARENA_PADS.yes.minZ, maxZ: ARENA_PADS.no.maxZ };

/** Is the floor here clear of the YES/NO tiles, so a grid line may be drawn? */
function cuts(from: number, to: number, holeFrom: number, holeTo: number): [number, number][] {
  if (holeTo <= from || holeFrom >= to) return [[from, to]];
  return [[from, holeFrom], [holeTo, to]].filter(([a, b]) => b - a > 0.2) as [number, number][];
}

/** The fixed architecture, merged into one mesh per finish (the same approach as the Meteora club). */
function buildArena(reduced: boolean) {
  const parts = Object.fromEntries((['shell', 'ceiling', 'floor', 'grid', 'frame', 'glass', 'gold', 'teal', 'light', 'yes', 'no'] as Finish[]).map((f) => [f, [] as T.BufferGeometry[]])) as Record<Finish, T.BufferGeometry[]>;
  const put = (finish: Finish, g: T.BufferGeometry, x: number, y: number, z: number, ry = 0, rx = 0) => {
    g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, 0, 'YXZ')), new T.Vector3(1, 1, 1)));
    parts[finish].push(g.index ? g.toNonIndexed() : g);
  };
  const box = (finish: Finish, x: number, y: number, z: number, w: number, h: number, d: number) => put(finish, new T.BoxGeometry(w, h, d), x, y, z);
  const slab = (finish: Finish, b: Box, y: number, h: number) => box(finish, (b.minX + b.maxX) / 2, y + h / 2, (b.minZ + b.maxZ) / 2, b.maxX - b.minX, h, b.maxZ - b.minZ);
  const width = A.maxX - A.minX, depth = A.maxZ - A.minZ;

  box('floor', A.cx, 0.012, A.cz, width - 0.3, 0.024, depth - 0.3);
  // A faint floor grid that stops at the YES/NO tiles instead of running through them.
  const hole = { minX: PAD_SPAN.minX - 0.3, maxX: PAD_SPAN.maxX + 0.3, minZ: PAD_SPAN.minZ - 0.3, maxZ: PAD_SPAN.maxZ + 0.3 };
  for (let x = A.minX + 3.5; x < A.maxX - 1; x += 3.5) {
    const spans = x > hole.minX && x < hole.maxX ? cuts(A.minZ + 0.3, A.maxZ - 0.3, hole.minZ, hole.maxZ) : [[A.minZ + 0.3, A.maxZ - 0.3] as [number, number]];
    for (const [a, b] of spans) box('grid', x, 0.027, (a + b) / 2, 0.03, 0.006, b - a);
  }
  for (let z = A.minZ + 4; z < A.maxZ - 1; z += 4) {
    const spans = z > hole.minZ && z < hole.maxZ ? cuts(A.minX + 0.3, A.maxX - 0.3, hole.minX, hole.maxX) : [[A.minX + 0.3, A.maxX - 0.3] as [number, number]];
    for (const [a, b] of spans) box('grid', (a + b) / 2, 0.027, z, b - a, 0.006, 0.03);
  }
  // A gold line between the two sides, and a lit path from the grand entrance.
  box('gold', (PAD_SPAN.minX + PAD_SPAN.maxX) / 2, 0.05, A.cz, PAD_SPAN.maxX - PAD_SPAN.minX, 0.02, 0.18);
  for (const s of [-1, 1]) box('teal', (A.minX + PAD_SPAN.minX) / 2, 0.035, A.cz + s * 1.6, PAD_SPAN.minX - A.minX - 1, 0.01, 0.06);

  // Solid north, south and east walls with light lines along the top and the floor.
  for (const [z, inward] of [[A.minZ + 0.125, 1], [A.maxZ - 0.125, -1]] as const) {
    box('shell', A.cx, A.height / 2, z, width, A.height, 0.25);
    box('teal', A.cx, 6.45, z + inward * 0.15, width - 1, 0.07, 0.04);
    box('gold', A.cx, 0.18, z + inward * 0.15, width - 1, 0.07, 0.04);
    // Vertical light fins between the screens.
    for (let x = A.minX + 3; x < A.maxX - 2; x += 4) if (Math.abs(x - A.cx) > 7.5) box('light', x, 3.3, z + inward * 0.16, 0.06, 5.6, 0.04);
  }
  box('shell', A.maxX, A.height / 2, A.cz, 0.25, A.height, depth);
  for (let z = A.minZ + 4; z < A.maxZ; z += 4) if (EAST_SCREENS.every((s) => Math.abs(z - s.z) > s.width / 2 + 0.8)) box('light', A.maxX - 0.16, 3.3, z, 0.04, 5.6, 0.06);
  box('teal', A.maxX - 0.15, 6.45, A.cz, 0.04, 0.07, depth - 0.6);
  box('gold', A.maxX - 0.15, 0.18, A.cz, 0.04, 0.07, depth - 0.6);

  // Glass front on the west, with three open doorways outlined in light.
  const runs: [number, number][] = [];
  let from: number = A.minZ;
  for (const d of A.doors) { runs.push([from, d.z - d.half]); from = d.z + d.half; }
  runs.push([from, A.maxZ]);
  for (const [a, b] of runs) {
    const z = (a + b) / 2, length = b - a;
    box('shell', A.minX, 0.4, z, 0.25, 0.8, length);
    box('glass', A.minX, 3.5, z, 0.05, 5.4, length);
    for (let at = a; at <= b + 0.01; at += length / Math.max(1, Math.round(length / 3))) box('frame', A.minX, 3.5, at, 0.14, 5.4, 0.1);
    box('gold', A.minX - 0.14, 0.82, z, 0.03, 0.05, length);
  }
  box('shell', A.minX, 6.6, A.cz, 0.3, 0.8, depth);
  for (const d of A.doors) {
    for (const s of [-1, 1]) box(d.half > 3 ? 'gold' : 'teal', A.minX - 0.16, 3.1, d.z + s * (d.half + 0.04), 0.05, 6.2, 0.07);
    box(d.half > 3 ? 'gold' : 'teal', A.minX - 0.16, 6.18, d.z, 0.05, 0.07, d.half * 2 + 0.15);
  }

  // Roof with a lit edge, a soft ceiling and rows of light strips; rings above YES, NO and the side screens.
  box('shell', A.cx, A.height + 0.2, A.cz, width + 2.4, 0.4, depth + 2.4);
  box('ceiling', A.cx, A.height - 0.01, A.cz, width - 0.3, 0.02, depth - 0.3);
  box('frame', A.cx, A.height + 0.46, A.cz, width + 1.4, 0.12, depth + 1.4);
  for (const s of [-1, 1]) {
    box('gold', A.cx, A.height + 0.02, A.cz + s * (depth / 2 + 1.1), width + 2.2, 0.06, 0.08);
    box('gold', A.cx + s * (width / 2 + 1.1), A.height + 0.02, A.cz, 0.08, 0.06, depth + 2.2);
  }
  for (let x = A.minX + 4; x < A.maxX - 3; x += 4) {
    if (Math.abs(x - 46) < 4.5) continue; // the rings above YES and NO light that stretch
    box('light', x, A.height - 0.04, A.cz, 0.14, 0.03, depth - 3);
  }
  for (const [finish, b] of [['yes', ARENA_PADS.yes], ['no', ARENA_PADS.no]] as const) {
    const x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2;
    put(finish, new T.TorusGeometry(3.2, 0.09, 6, reduced ? 32 : 72), x, A.height - 0.4, z, 0, Math.PI / 2);
    put('light', new T.TorusGeometry(2.3, 0.05, 6, reduced ? 32 : 72), x, A.height - 0.55, z, 0, Math.PI / 2);
  }
  for (const { z } of SIDE_SCREENS) put('teal', new T.TorusGeometry(3.6, 0.06, 6, reduced ? 32 : 72), A.cx + 5, A.height - 0.35, z, 0, Math.PI / 2);

  for (const p of ARENA_PILLARS) {
    put('shell', new T.CylinderGeometry(p.r, p.r, A.height, 24), p.x, A.height / 2, p.z);
    for (const y of [0.5, 3.4, 6.3]) put('gold', new T.TorusGeometry(p.r + 0.015, 0.03, 6, 32), p.x, y, p.z, 0, Math.PI / 2);
  }
  // The stage under the big screen.
  slab('shell', ARENA_STAGE, 0, 0.7);
  slab('frame', ARENA_STAGE, 0.7, 0.06);
  box('teal', ARENA_STAGE.minX - 0.012, 0.38, (ARENA_STAGE.minZ + ARENA_STAGE.maxZ) / 2, 0.02, 0.05, ARENA_STAGE.maxZ - ARENA_STAGE.minZ - 0.3);
  box('gold', ARENA_STAGE.minX - 0.012, 0.72, (ARENA_STAGE.minZ + ARENA_STAGE.maxZ) / 2, 0.02, 0.03, ARENA_STAGE.maxZ - ARENA_STAGE.minZ - 0.1);
  // Round kiosks: a pedestal with a lit top and a sign on a post.
  for (const k of ARENA_KIOSKS) {
    slab('shell', k.box, 0, 1.05);
    slab('teal', { minX: k.box.minX - 0.02, maxX: k.box.maxX + 0.02, minZ: k.box.minZ - 0.02, maxZ: k.box.maxZ + 0.02 }, 1.05, 0.05);
    box('frame', k.x, 1.6, k.z, 0.12, 1.1, 0.12);
    box('frame', k.x, 2.3, k.z, 0.14, 1.0, 1.7);
    box('teal', k.x, 2.83, k.z, 0.16, 0.04, 1.74);
    box('teal', k.x, 1.77, k.z, 0.16, 0.04, 1.74);
  }
  return (Object.keys(parts) as Finish[]).filter((f) => parts[f].length).map((finish) => {
    const geometry = mergeGeometries(parts[finish])!;
    parts[finish].forEach((g) => g.dispose());
    return { finish, geometry };
  });
}

function arenaMaterials(): Record<Finish, T.Material> {
  const solid = (color: string, roughness: number, metalness = 0, emissive = '#000000') => new T.MeshStandardMaterial({ color, roughness, metalness, emissive });
  const glow = (color: string) => new T.MeshBasicMaterial({ color, toneMapped: false });
  return {
    shell: solid('#1b2a26', 0.5, 0.3, '#0a1714'),
    ceiling: new T.MeshBasicMaterial({ color: '#10201c' }),
    floor: solid('#1d302b', 0.32, 0.2, '#0c1c18'),
    grid: glow('#23574a'),
    frame: solid('#0c1412', 0.3, 0.7),
    glass: new T.MeshStandardMaterial({ color: '#a6ffe3', roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.12, depthWrite: false }),
    gold: glow(C.gold), teal: glow(C.teal), light: glow('#c9fff0'), yes: glow(C.yes), no: glow(C.no),
  };
}

function canvasTexture(width: number, height: number) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace; texture.minFilter = T.LinearFilter; texture.generateMipmaps = false;
  return { ctx: canvas.getContext('2d')!, texture };
}

/** Additive glow textures: a round pool of light, and a wash that fades upward from the floor. */
function glowTextures() {
  const pool = canvasTexture(256, 256);
  const r = pool.ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.45, 'rgba(255,255,255,0.28)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  pool.ctx.fillStyle = r; pool.ctx.fillRect(0, 0, 256, 256); pool.texture.needsUpdate = true;
  const wash = canvasTexture(8, 256);
  const l = wash.ctx.createLinearGradient(0, 256, 0, 0);
  l.addColorStop(0, 'rgba(255,255,255,0.75)'); l.addColorStop(0.35, 'rgba(255,255,255,0.18)'); l.addColorStop(1, 'rgba(255,255,255,0)');
  wash.ctx.fillStyle = l; wash.ctx.fillRect(0, 0, 8, 256); wash.texture.needsUpdate = true;
  return { pool: pool.texture, wash: wash.texture };
}

/** Light without lights: soft pools on the floor and washes up the walls, drawn additively. */
function LightPools() {
  const tex = useMemo(glowTextures, []);
  useEffect(() => () => { tex.pool.dispose(); tex.wash.dispose(); }, [tex]);
  const add = (map: T.Texture, color: string, opacity: number) => ({ map, color, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false });
  const pad = (side: 'yes' | 'no') => ARENA_PADS[side];
  const pools: { x: number; z: number; size: number; color: string; opacity: number }[] = [
    { x: (pad('yes').minX + pad('yes').maxX) / 2, z: (pad('yes').minZ + pad('yes').maxZ) / 2, size: 11, color: C.yes, opacity: 0.35 },
    { x: (pad('no').minX + pad('no').maxX) / 2, z: (pad('no').minZ + pad('no').maxZ) / 2, size: 11, color: C.no, opacity: 0.35 },
    ...SIDE_SCREENS.map(({ z }) => ({ x: A.cx + 5, z, size: 9, color: C.teal, opacity: 0.22 })),
    { x: 33, z: A.cz, size: 10, color: C.gold, opacity: 0.16 },
    ...ARENA_PYLONS.map((p) => ({ x: p.x, z: p.z, size: 5, color: p.side === 'yes' ? C.yes : C.no, opacity: 0.5 })),
  ];
  // Wall stretches left free by the screens (with half a metre of room round each frame).
  const free = (from: number, to: number, holes: [number, number][]) => holes.reduce<[number, number][]>((spans, [a, b]) => spans.flatMap(([x, y]) => cuts(x, y, a - 0.5, b + 0.5)), [[from, to]]);
  const holesOn = (wall: 'north' | 'south' | 'east') => ARENA_SCREENS.filter((s) => (wall === 'east' ? s.ry === -Math.PI / 2 : wall === 'north' ? s.ry === 0 : s.ry === Math.PI))
    .map((s) => (wall === 'east' ? [s.z - s.width / 2, s.z + s.width / 2] : [s.x - s.width / 2, s.x + s.width / 2]) as [number, number]);
  const washes = [
    ...free(A.minX + 0.5, A.maxX - 0.5, holesOn('north')).map(([a, b]) => ({ x: (a + b) / 2, z: A.minZ + 0.27, ry: 0, length: b - a, h: 4.4, opacity: 0.22 })),
    ...free(A.minX + 0.5, A.maxX - 0.5, holesOn('south')).map(([a, b]) => ({ x: (a + b) / 2, z: A.maxZ - 0.27, ry: Math.PI, length: b - a, h: 4.4, opacity: 0.22 })),
    ...free(A.minZ + 0.5, A.maxZ - 0.5, holesOn('east')).map(([a, b]) => ({ x: A.maxX - 0.27, z: (a + b) / 2, ry: -Math.PI / 2, length: b - a, h: 4.8, opacity: 0.18 })),
  ];
  return (
    <group name="arena-light">
      {pools.map((p, i) => (
        <mesh key={i} position={[p.x, 0.045, p.z]} rotation-x={-Math.PI / 2} renderOrder={3}>
          <planeGeometry args={[p.size, p.size]} />
          <meshBasicMaterial {...add(tex.pool, p.color, p.opacity)} />
        </mesh>
      ))}
      {/* Washes up the walls, in the gaps between the screens so they never sit behind a screen's frame. */}
      {washes.map((w, i) => (
        <mesh key={i} position={[w.x, w.h / 2, w.z]} rotation-y={w.ry} renderOrder={3}>
          <planeGeometry args={[w.length, w.h]} />
          <meshBasicMaterial {...add(tex.wash, C.teal, w.opacity)} />
        </mesh>
      ))}
    </group>
  );
}

/** The YES and NO tiles on the floor: no lettering (that is on the towers), just light that breathes faster at last call. */
function Pads() {
  const tiles = useMemo(() => (['yes', 'no'] as const).map((side) => {
    const t = canvasTexture(512, 400);
    paintPadTile(t.ctx, 512, 400, side === 'yes' ? C.yes : C.no);
    t.texture.needsUpdate = true;
    const material = new T.MeshBasicMaterial({ map: t.texture, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false });
    return { side, texture: t.texture, material };
  }), []);
  useEffect(() => () => tiles.forEach((t) => { t.texture.dispose(); t.material.dispose(); }), [tiles]);
  useFrame(({ clock }) => {
    const m = featuredMarket(useMarkets.getState().markets), now = Date.now();
    const closing = m?.phase === 'betting' && m.commitEnd - now < 60_000;
    const speed = closing ? 7 : 2, live = m && (m.phase === 'betting' || m.tradable);
    const { crowd } = useArenaLive.getState();
    for (const t of tiles) {
      const base = live ? 0.7 + Math.min(0.2, crowd[t.side] * 0.05) : 0.45;
      t.material.opacity = base + (live ? 0.12 * Math.sin(clock.elapsedTime * speed + (t.side === 'no' ? 1.5 : 0)) : 0);
    }
  });
  return (
    <>
      {tiles.map((t) => {
        const b = ARENA_PADS[t.side];
        return (
          <mesh key={t.side} position={[(b.minX + b.maxX) / 2, 0.04, (b.minZ + b.maxZ) / 2]} rotation-x={-Math.PI / 2} material={t.material} renderOrder={2}>
            <planeGeometry args={[b.maxX - b.minX, b.maxZ - b.minZ]} />
          </mesh>
        );
      })}
    </>
  );
}

/** The YES and NO towers: the side, its chance, what is staked and who stands there, readable from the door. */
function Pylons() {
  const faces = useMemo(() => ARENA_PYLONS.map((p) => {
    const t = canvasTexture(PYLON_SIZE.width, PYLON_SIZE.height);
    const color = p.side === 'yes' ? C.yes : C.no;
    return { p, ...t, edge: new T.MeshBasicMaterial({ color, toneMapped: false }), base: new T.Color(color) };
  }), []);
  useEffect(() => () => faces.forEach((f) => { f.texture.dispose(); f.edge.dispose(); }), [faces]);
  const last = useRef('');
  useFrame(({ clock }) => {
    const m = featuredMarket(useMarkets.getState().markets), { crowd } = useArenaLive.getState(), now = Date.now();
    const closing = m?.phase === 'betting' && m.commitEnd - now < 60_000;
    for (const f of faces) f.edge.color.copy(f.base).multiplyScalar(1 + (closing ? 0.6 : 0.25) * (1 + Math.sin(clock.elapsedTime * (closing ? 8 : 2))));
    const key = m ? [m.id, m.phase, m.tradable, Math.round(m.chanceYes), m.stakes.yes, m.stakes.no, crowd.yes, crowd.no].join(':') : 'none:' + crowd.yes + ':' + crowd.no;
    if (key === last.current) return;
    last.current = key;
    for (const f of faces) { paintPylon(f.ctx, f.p.side, { featured: m, crowd }); f.texture.needsUpdate = true; }
  });
  return (
    <>
      {faces.map(({ p, texture, edge }) => {
        const faceW = p.width - 0.2, faceH = p.height - 0.5;
        return (
          <group key={p.side} position={[p.x, 0, p.z]} rotation-y={p.ry} name={'arena-pylon-' + p.side}>
            <mesh position={[0, 0.15, 0]}><boxGeometry args={[p.width + 0.4, 0.3, 0.9]} /><meshStandardMaterial color="#0c1412" roughness={0.3} metalness={0.7} /></mesh>
            <mesh position={[0, 0.31, 0]} material={edge}><boxGeometry args={[p.width + 0.44, 0.03, 0.94]} /></mesh>
            <mesh position={[0, p.height / 2 + 0.3, -0.05]}><boxGeometry args={[p.width, p.height, 0.4]} /><meshStandardMaterial color="#0b1311" roughness={0.25} metalness={0.75} /></mesh>
            <mesh position={[0, p.height / 2 + 0.3, 0.152]}><planeGeometry args={[faceW, faceH]} /><meshBasicMaterial map={texture} toneMapped={false} /></mesh>
            {[-1, 1].map((s) => <mesh key={s} position={[s * (p.width / 2 + 0.02), p.height / 2 + 0.3, 0.12]} material={edge}><boxGeometry args={[0.06, p.height, 0.06]} /></mesh>)}
            <mesh position={[0, p.height + 0.33, 0.12]} material={edge}><boxGeometry args={[p.width + 0.1, 0.06, 0.06]} /></mesh>
            {/* The back carries the side's colour too, for anyone walking round it. */}
            <mesh position={[0, p.height / 2 + 0.3, -0.252]} rotation-y={Math.PI} material={edge}><planeGeometry args={[0.5, p.height - 0.6]} /></mesh>
          </group>
        );
      })}
    </>
  );
}

const SCREEN_ACTION: Record<ArenaScreenKind, () => void> = {
  featured: () => openArena(featuredMarket(useMarkets.getState().markets)?.id ?? null, 'live'),
  round: () => openArena(runningRound(useMarkets.getState().markets)?.id ?? null, 'live'),
  numbers: () => window.open('/numbers.html', '_blank', 'noopener'),
  leaders: () => openArena(null, 'leaders'),
  markets: () => openArena(null, 'live'),
};

/** The five screens, repainted once a second while the player is near enough to read them. */
function Screens() {
  const screens = useMemo(() => ARENA_SCREENS.map((screen) => ({ screen, ...canvasTexture(CANVAS_SIZE[screen.kind].width, CANVAS_SIZE[screen.kind].height) })), []);
  useEffect(() => () => screens.forEach((s) => s.texture.dispose()), [screens]);
  const painted = useRef(0), counted = useRef(0);
  useFrame(() => {
    const now = Date.now();
    if (now - counted.current > 250) { counted.current = now; countCrowd(); }
    const near = Math.hypot(local.rx - A.cx, local.rz - A.cz) < 75;
    if (!near || document.hidden || now - painted.current < 1000) return;
    painted.current = now;
    const m = useMarkets.getState(), live = useArenaLive.getState();
    const view: ArenaView = {
      now, offline: m.offline, markets: m.markets, featured: featuredMarket(m.markets, now),
      round: runningRound(m.markets, now),
      crowd: live.crowd, leaders: m.leaders, stats: m.stats, price: m.price,
    };
    for (const s of screens) { paintArenaScreen(s.screen.kind, s.ctx, view); s.texture.needsUpdate = true; }
  });
  return (
    <>
      {screens.map(({ screen: s, texture }) => (
        <group key={s.kind} position={[s.x, s.y, s.z]} rotation-y={s.ry} name={'arena-screen-' + s.kind}>
          <mesh position={[0, 0, -0.1]}><planeGeometry args={[s.width + 0.5, s.height + 0.5]} /><meshBasicMaterial color={s.kind === 'leaders' ? C.gold : C.teal} transparent opacity={0.35} toneMapped={false} depthWrite={false} /></mesh>
          <mesh position={[0, 0, -0.045]}><boxGeometry args={[s.width + 0.18, s.height + 0.18, 0.07]} /><meshStandardMaterial color="#050807" roughness={0.3} metalness={0.5} /></mesh>
          <mesh position={[0, 0, 0.001]} onClick={(e) => { if (e.delta > 6) return; e.stopPropagation(); SCREEN_ACTION[s.kind](); }}>
            <planeGeometry args={[s.width, s.height]} />
            <meshBasicMaterial map={texture} toneMapped={false} />
          </mesh>
        </group>
      ))}
    </>
  );
}

/** The kiosk signs, one face toward the door and one into the room, so neither reads backwards. */
function Kiosks() {
  const sign = useMemo(() => {
    const t = canvasTexture(512, 300);
    t.ctx.fillStyle = C.bg; t.ctx.fillRect(0, 0, 512, 300);
    paintLabel(t.ctx, 512, 300, '5 MIN', C.teal, 'SOL UP? · G');
    t.texture.needsUpdate = true;
    return t.texture;
  }, []);
  useEffect(() => () => sign.dispose(), [sign]);
  const open = (e: { delta: number; stopPropagation: () => void }) => { if (e.delta > 6) return; e.stopPropagation(); openArena(null, 'live'); };
  return (
    <>
      {ARENA_KIOSKS.flatMap((k) => [-1, 1].map((s) => (
        <mesh key={k.z + ':' + s} position={[k.x + s * 0.075, 2.3, k.z]} rotation-y={s * Math.PI / 2} onClick={open}>
          <planeGeometry args={[1.6, 0.94]} />
          <meshBasicMaterial map={sign} toneMapped={false} />
        </mesh>
      )))}
    </>
  );
}

/** Gold coins burst over a winner's head: everyone nearby sees who just got paid. */
function CoinBursts() {
  const COUNT = 90;
  const mesh = useRef<T.InstancedMesh>(null);
  const coins = useRef<{ x: number; y: number; z: number; vx: number; vy: number; vz: number; spin: number; until: number }[]>([]);
  const geometry = useMemo(() => new T.CylinderGeometry(0.11, 0.11, 0.025, 14), []);
  const material = useMemo(() => new T.MeshStandardMaterial({ color: C.gold, metalness: 0.85, roughness: 0.25, emissive: '#5a4200' }), []);
  useEffect(() => () => { geometry.dispose(); material.dispose(); }, [geometry, material]);
  useEffect(() => onWin((e) => {
    const at = playerPosition(e.who, e.mine) ?? { x: A.cx + 10, z: A.cz };
    const now = performance.now(), n = e.mine ? 70 : 40;
    const fresh = Array.from({ length: n }, () => {
      const a = Math.random() * Math.PI * 2, s = 1.2 + Math.random() * 2.2;
      return { x: at.x, y: 2.1, z: at.z, vx: Math.cos(a) * s, vy: 4 + Math.random() * 4, vz: Math.sin(a) * s, spin: Math.random() * 10, until: now + 2600 + Math.random() * 800 };
    });
    coins.current = [...coins.current.filter((c) => c.until > now), ...fresh].slice(-COUNT);
  }), []);
  const o = useMemo(() => new T.Object3D(), []);
  useFrame((_, dt) => {
    const m = mesh.current;
    if (!m) return;
    const now = performance.now(), step = Math.min(dt, 0.05);
    const live = coins.current.filter((c) => c.until > now);
    coins.current = live;
    live.forEach((c, i) => {
      c.vy -= 9.8 * step; c.x += c.vx * step; c.y = Math.max(0.03, c.y + c.vy * step); c.z += c.vz * step;
      if (c.y <= 0.03) { c.vx *= 0.8; c.vz *= 0.8; c.vy = Math.abs(c.vy) * 0.3; }
      o.position.set(c.x, c.y, c.z); o.rotation.set(now / 300 + c.spin, c.spin, 0); o.scale.setScalar(1); o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.count = live.length;
    m.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={mesh} args={[geometry, material, COUNT]} frustumCulled={false} />;
}

/** Call It Arena: the prediction-markets hall across the pools from the Meteora club. */
export function CallItArena({ reduced = false }: { reduced?: boolean }) {
  const meshes = useMemo(() => buildArena(reduced), [reduced]);
  const materials = useMemo(arenaMaterials, []);
  useEffect(() => () => meshes.forEach((m) => m.geometry.dispose()), [meshes]);
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);
  return (
    <group name="Call It Arena">
      {meshes.map((m) => <mesh key={m.finish} geometry={m.geometry} material={materials[m.finish]} receiveShadow={m.finish === 'floor'} />)}
      {!reduced && <LightPools />}
      <Pads />
      <Pylons />
      <Screens />
      <Kiosks />
      <CoinBursts />
    </group>
  );
}
