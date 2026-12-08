import { paintScreenOverview } from './screenOverview';
import { screenTexture } from './screenTexture';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { GRAND_SUITE, PERPS_HALL_NAME, PREDICTION_HALL_NAME, SUITE_CONSOLES, SUITE_PILLARS, SUITE_PLANTERS, SUITE_SOFAS, TV_BAY_Z } from '@afterlife/shared';
import type { Box } from '@afterlife/shared';
import { SOFA_CUSHION } from './resortSofa';
import { useUI } from './store';
import { hallOfArea, tradingApi, type Hall, type HallTVState, withNobody } from '../net/trading';
import { openTradingDesk } from '../ui/TradingDeskButton';
import { local } from './state';
import { deskScreen } from './deskCamera';
import { isTV, paintSuiteScreen, screenAt, screenReach, SUITE_SCREENS, tvLabel, tvLoungeAt, type SuiteScreen, type TradingTVData, type TradingTVPalette } from './tradingTVCanvas';

const G = GRAND_SUITE;

type Finish = 'shell' | 'floor' | 'grid' | 'rug' | 'frame' | 'glass' | 'violet' | 'cyan' | 'sofa' | 'cushion' | 'soil' | 'leaf';
type Parts = Record<Finish, T.BufferGeometry[]>;

/** All the fixed architecture and furniture, merged into one mesh per finish. */
function buildSuite(reduced: boolean) {
  const parts: Parts = { shell: [], floor: [], grid: [], rug: [], frame: [], glass: [], violet: [], cyan: [], sofa: [], cushion: [], soil: [], leaf: [] };
  const put = (finish: Finish, g: T.BufferGeometry, x: number, y: number, z: number, ry = 0, rx = 0) => {
    const q = new T.Quaternion().setFromEuler(new T.Euler(rx, ry, 0, 'YXZ'));
    g.applyMatrix4(new T.Matrix4().compose(new T.Vector3(x, y, z), q, new T.Vector3(1, 1, 1)));
    // Mixed primitives merge only when none of them is indexed.
    parts[finish].push(g.index ? g.toNonIndexed() : g);
  };
  const box = (finish: Finish, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0) => put(finish, new T.BoxGeometry(w, h, d), x, y, z, ry);
  const soft = (finish: Finish, x: number, y: number, z: number, w: number, h: number, d: number, ry = 0) => put(finish, new RoundedBoxGeometry(w, h, d, reduced ? 1 : 3, Math.min(w, h, d) * 0.3), x, y, z, ry);
  const slab = (finish: Finish, b: Box, y: number, h: number) => box(finish, (b.minX + b.maxX) / 2, y + h / 2, (b.minZ + b.maxZ) / 2, b.maxX - b.minX, h, b.maxZ - b.minZ);
  const width = G.maxX - G.minX, depth = G.maxZ - G.minZ;

  // Polished floor, with a light line leading from the entrance to the main screen.
  box('floor', G.cx, 0.012, G.cz, width - 0.3, 0.024, depth - 0.3);
  for (const side of [-1, 1]) box('violet', G.cx, 0.03, G.cz + side * 3.4, width - 3, 0.012, 0.06);
  // Large floor tiles, picked out by faint joints.
  for (let x = G.minX + 3.5; x < G.maxX - 1; x += 3.5) box('grid', x, 0.027, G.cz, 0.035, 0.006, depth - 0.6);
  for (let z = G.minZ + 4; z < G.maxZ - 1; z += 4) box('grid', G.cx, 0.027, z, width - 0.6, 0.006, 0.035);
  for (const [x, z, w, d] of [[-47, G.cz, 8.6, 40], [G.cx, -50.4, 13, 8], [G.cx, 0.4, 13, 8]] as const) {
    box('rug', x, 0.048, z, w, 0.012, d);
    for (const s of [-1, 1]) { box('cyan', x, 0.056, z + s * d / 2, w, 0.008, 0.05); box('cyan', x + s * w / 2, 0.056, z, 0.05, 0.008, d); }
  }

  // End walls: dark panels, slim fins and two light lines.
  for (const [z, inward] of [[G.minZ + 0.125, 1], [G.maxZ - 0.125, -1]] as const) {
    box('shell', G.cx, G.height / 2, z, width, G.height, 0.25);
    for (const x of [-52.5, -50.5, -31.5, -29.5]) box('frame', x, G.height / 2, z + inward * 0.17, 0.18, G.height, 0.12);
    box('violet', G.cx, 6.45, z + inward * 0.15, width - 1, 0.07, 0.04);
    box('cyan', G.cx, 0.18, z + inward * 0.15, width - 1, 0.07, 0.04);
  }
  // Outer cladding behind the window wall, and its mullions.
  box('shell', G.minX - 0.06, G.height / 2, G.cz, 0.12, G.height, depth);
  for (let z = G.minZ + 4; z < G.maxZ; z += 4) if (Math.abs(z - G.cz) > 6) box('frame', G.minX + 0.2, G.height / 2, z, 0.1, G.height, 0.12);
  box('frame', G.minX + 0.2, 0.2, G.cz, 0.14, 0.4, depth);
  box('violet', G.minX + 0.28, 0.43, G.cz, 0.03, 0.05, depth - 0.6);

  // Glass front with three open doorways outlined in light.
  const openings = G.doors.map((d) => [d.z - d.half, d.z + d.half] as const);
  const runs: [number, number][] = [];
  let from: number = G.minZ;
  for (const [a, b] of openings) { runs.push([from, a]); from = b; }
  runs.push([from, G.maxZ]);
  for (const [a, b] of runs) {
    const z = (a + b) / 2, length = b - a;
    box('shell', G.maxX, 0.4, z, 0.25, 0.8, length);
    box('glass', G.maxX, 3.5, z, 0.05, 5.4, length);
    for (let at = a; at <= b + 0.01; at += length / Math.max(1, Math.round(length / 3))) box('frame', G.maxX, 3.5, at, 0.14, 5.4, 0.1);
    box('violet', G.maxX + 0.14, 0.82, z, 0.03, 0.05, length);
  }
  box('shell', G.maxX, 6.6, G.cz, 0.3, 0.8, depth);
  for (const d of G.doors) {
    for (const s of [-1, 1]) box('cyan', G.maxX + 0.16, 3.1, d.z + s * (d.half + 0.04), 0.05, 6.2, 0.07);
    box('cyan', G.maxX + 0.16, 6.18, d.z, 0.05, 0.07, d.half * 2 + 0.15);
  }

  // Flat roof with a lit edge, and rings of light under it.
  box('shell', G.cx, G.height + 0.2, G.cz, width + 2.4, 0.4, depth + 2.4);
  box('frame', G.cx, G.height + 0.46, G.cz, width + 1.4, 0.12, depth + 1.4);
  for (const s of [-1, 1]) {
    box('violet', G.cx, G.height + 0.02, G.cz + s * (depth / 2 + 1.1), width + 2.2, 0.06, 0.08);
    box('violet', G.cx + s * (width / 2 + 1.1), G.height + 0.02, G.cz, 0.08, 0.06, depth + 2.2);
  }
  for (const [x, z, r] of [[-45, G.cz, 4.6], [G.cx, -46, 4.2], [G.cx, -4, 4.2]] as const) {
    put('violet', new T.TorusGeometry(r, 0.07, 6, reduced ? 32 : 72), x, G.height - 0.35, z, 0, Math.PI / 2);
    put('cyan', new T.TorusGeometry(r * 0.72, 0.045, 6, reduced ? 32 : 72), x, G.height - 0.5, z, 0, Math.PI / 2);
    for (const a of [0, 2.1, 4.2]) box('frame', x + Math.cos(a) * r, G.height - 0.17, z + Math.sin(a) * r, 0.03, 0.34, 0.03);
  }

  for (const p of SUITE_PILLARS) {
    put('shell', new T.CylinderGeometry(p.r, p.r, G.height, 24), p.x, G.height / 2, p.z);
    for (const y of [0.5, 3.4, 6.3]) put('violet', new T.TorusGeometry(p.r + 0.015, 0.03, 6, 32), p.x, y, p.z, 0, Math.PI / 2);
  }
  // Consoles under the screens.
  for (const b of SUITE_CONSOLES) {
    slab('shell', b, 0, 0.62);
    slab('frame', b, 0.62, 0.06);
    const alongZ = b.maxZ - b.minZ > b.maxX - b.minX;
    const x = (b.minX + b.maxX) / 2, z = (b.minZ + b.maxZ) / 2;
    // The light line sits on the face towards the middle of the room.
    if (alongZ) box('cyan', b.maxX + 0.012, 0.34, z, 0.02, 0.04, b.maxZ - b.minZ - 0.4);
    else box('cyan', x, 0.34, z < G.cz ? b.maxZ + 0.012 : b.minZ - 0.012, b.maxX - b.minX - 0.4, 0.04, 0.02);
  }
  // Indoor planting along the windows.
  let seed = 71;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0, (seed >>> 0) / 4294967296);
  for (const b of SUITE_PLANTERS) {
    slab('shell', b, 0, 0.55);
    slab('soil', { minX: b.minX + 0.08, maxX: b.maxX - 0.08, minZ: b.minZ + 0.08, maxZ: b.maxZ - 0.08 }, 0.55, 0.02);
    box('violet', b.maxX + 0.012, 0.08, (b.minZ + b.maxZ) / 2, 0.02, 0.04, b.maxZ - b.minZ);
    for (let z = b.minZ + 0.4; z < b.maxZ - 0.2; z += reduced ? 1.1 : 0.55)
      for (let n = 0; n < 5; n++) {
        const leaf = new T.ConeGeometry(0.07, 0.5 + random() * 0.45, 4);
        leaf.translate(0, 0.3, 0);
        leaf.rotateZ((random() - 0.5) * 1.1);
        put('leaf', leaf, (b.minX + b.maxX) / 2 + (random() - 0.5) * 0.3, 0.55, z + (random() - 0.5) * 0.3, random() * Math.PI * 2);
      }
  }
  // Deep sofas. Local +z is the way a sitter faces; the cushion tops meet the seat height.
  for (const s of SUITE_SOFAS) {
    const sin = Math.sin(s.ry), cos = Math.cos(s.ry), long = s.seats * s.spacing;
    const part = (finish: Finish, dx: number, y: number, dz: number, w: number, h: number, d: number) =>
      soft(finish, s.x + dx * cos + dz * sin, y, s.z - dx * sin + dz * cos, w, h, d, s.ry);
    part('sofa', 0, 0.22, -0.02, long + 0.24, 0.26, 1.02);
    for (let i = 0; i < s.seats; i++) {
      const dx = (i - (s.seats - 1) / 2) * s.spacing;
      part('cushion', dx, SOFA_CUSHION.y, SOFA_CUSHION.forward, s.spacing - 0.05, SOFA_CUSHION.thickness, SOFA_CUSHION.depth);
      part('cushion', dx, 0.72, -0.38, s.spacing - 0.08, 0.56, 0.2);
    }
    part('sofa', 0, 0.6, -0.55, long + 0.24, 0.72, 0.18);
    for (const side of [-1, 1]) part('sofa', side * (long / 2 + 0.16), 0.4, -0.04, 0.22, 0.56, 1.06);
    box('violet', s.x - 0.04 * sin, 0.07, s.z - 0.04 * cos, long, 0.03, 0.9, s.ry);
  }

  return (Object.keys(parts) as Finish[]).filter((f) => parts[f].length).map((finish) => {
    const geometry = mergeGeometries(parts[finish])!;
    parts[finish].forEach((g) => g.dispose());
    return { finish, geometry };
  });
}

function suiteMaterials(hall: Hall): Record<Finish, T.Material> {
  // The Perps Arena trades the predictions' violet and cyan for hot orange and red.
  const hot = hall === 'perps';
  const solid = (color: string, roughness: number, metalness = 0, emissive = '#000000', emissiveIntensity = 1) =>
    new T.MeshStandardMaterial({ color, roughness, metalness, emissive, emissiveIntensity });
  const glow = (color: string) => new T.MeshBasicMaterial({ color, toneMapped: false });
  return {
    shell: solid('#232733', 0.55, 0.2, '#0b0d16'),
    floor: solid('#272c40', 0.14, 0.35, '#10121f'),
    grid: glow(hot ? '#5a3c3a' : '#39406a'),
    rug: hot ? solid('#5a2a22', 0.95, 0, '#2a120e') : solid('#3a2f63', 0.95, 0, '#1d1640'),
    frame: solid('#10131b', 0.35, 0.6),
    glass: new T.MeshStandardMaterial({ color: '#9bb4ff', roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.13, depthWrite: false }),
    violet: glow(hot ? '#ff7a2e' : '#a863ff'),
    cyan: glow(hot ? '#ff3b55' : '#48d9ff'),
    sofa: solid('#a9a7b8', 0.9, 0, '#25213a'),
    cushion: solid('#c9c7d6', 0.92, 0, '#2c2842'),
    soil: solid('#1d1712', 1),
    leaf: solid('#2f7a55', 0.75, 0, '#0c2a1c'),
  };
}

/** A dusk skyline painted for the window wall: towers, lit windows and one needle spire. */
function skyline() {
  const c = document.createElement('canvas');
  c.width = 2048; c.height = 256;
  const g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#121433'); sky.addColorStop(0.45, '#3c356b'); sky.addColorStop(0.72, '#a4618a'); sky.addColorStop(0.86, '#f0a26a'); sky.addColorStop(1, '#2a2340');
  g.fillStyle = sky; g.fillRect(0, 0, 2048, 256);
  let seed = 907;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0, (seed >>> 0) / 4294967296);
  for (const [colour, tall, lit] of [['#4a416c', 120, 0.05], ['#262447', 165, 0.14], ['#12132a', 105, 0.22]] as const) {
    for (let x = -20; x < 2048;) {
      const w = 18 + random() * 46, h = 30 + random() * tall;
      g.fillStyle = colour; g.fillRect(x, 256 - h, w, h);
      if (random() > 0.7) g.fillRect(x + w / 2 - 1.5, 256 - h - 26, 3, 26);
      for (let wy = 256 - h + 6; wy < 250; wy += 8)
        for (let wx = x + 4; wx < x + w - 4; wx += 7)
          if (random() < lit) { g.fillStyle = random() < 0.7 ? '#ffd9a0' : '#7fe3ff'; g.fillRect(wx, wy, 3, 3); }
      x += w + random() * 14;
    }
  }
  // The needle spire, off to one side of the main screen.
  g.fillStyle = '#171a38';
  g.beginPath(); g.moveTo(468, 256); g.lineTo(494, 60); g.lineTo(499, 8); g.lineTo(504, 60); g.lineTo(530, 256); g.fill();
  g.fillStyle = '#8ee8ff'; for (let y = 66; y < 250; y += 14) g.fillRect(497, y, 4, 5);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

function palette(): TradingTVPalette {
  const css = getComputedStyle(document.documentElement), v = (n: string, d: string) => css.getPropertyValue(n).trim() || d;
  return { background: v('--bg', '#0d0f12'), panel: '#171b22', text: v('--text', '#eceef1'), muted: v('--muted', '#9aa1ab'), accent: v('--accent', '#8ea2ff'), warn: v('--warn', '#f0b36a'), ok: v('--ok', '#67d39a') };
}

/** A soft round glow, used for the screen light spilling onto the floor. */
function wash(inner: string, outer: string) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!, v = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  v.addColorStop(0, inner); v.addColorStop(0.55, outer); v.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = v; g.fillRect(0, 0, 128, 128);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}
/** Floor glow under the west hall's big screens (the east hall uses the same, mirrored). */
const WASHES: [number, number, number, number][] = [...TV_BAY_Z.map((z): [number, number, number, number] => [-49.5, z, 11, 11.5]), [G.cx, -51.5, 13, 9], [G.cx, 1.5, 13, 9]];

/**
 * How often each screen repaints, in ms. The screens are animated (live dots, a sweep, the scrolling
 * ticker, countdowns), so the one the player is standing at and the main screen repaint often and the
 * rest slowly. At most one screen is painted per frame, so the cost per frame stays at one canvas paint.
 */
const REPAINT = { focus: 50, main: 66, other: 250 } as const;
const REPAINT_REDUCED = { focus: 125, main: 200, other: 1000 } as const;

/** Both halls' ten screens. Only the hall the player is in polls its feed and animates. */
function Screens({ reduced = false }: { reduced?: boolean }) {
  const gl=useThree(s=>s.gl);
  const area = useUI((s) => s.area);
  const hall = useUI.getState().session != null ? hallOfArea(area) : null;
  const data = useRef<Record<Hall, TradingTVData>>({ predict: { state: null, error: null }, perps: { state: null, error: null } });
  const screens = useMemo(() => {
    const colours = palette();
    return SUITE_SCREENS.map((screen) => {
      const { ctx, texture } = screenTexture(screen.canvas.width, screen.canvas.height,
        // Sixteen screens share the memory a phone has: 1.5x keeps text clear from the sofa, and 2.5x took 444 MB.
        reduced ? 1 : 1.5, gl.capabilities.getMaxAnisotropy());
      if (isTV(screen.kind)) paintScreenOverview(ctx, null, null, Date.now(), screen.hall, tvLabel(screen.kind));
      else paintSuiteScreen(screen.kind, ctx, { state: null, error: null }, Date.now(), colours, screen.hall);
      return { screen, ctx, texture, colours, painted: 0, dirty: true };
    });
  }, [gl, reduced]);
  useEffect(() => () => screens.forEach((s) => s.texture.dispose()), [screens]);
  useEffect(() => {
    if (!hall) return;
    let alive = true, last = '', timer = 0;
    const poll = async () => {
      let next: TradingTVData;
      try { next = { state: await tradingApi<HallTVState>('GET', 'tv/' + hall), error: null }; }
      // A failed refresh keeps the last prices on the screen instead of blanking it.
      catch (e) { next = { state: data.current[hall]?.state ?? null, error: (e as Error).message }; }
      if (!alive) return;
      const text = JSON.stringify(next);
      if (text === last) return;
      last = text; data.current[hall] = next;
      for (const s of screens) if (s.screen.hall === hall) s.dirty = true;
      // Who has which screen in this hall, for the button beside it. A private session shows no name.
      const users: Record<string, string> = {};
      for (const [screen, use] of Object.entries(next.state?.stations ?? {})) if (use) users[screen] = use.name ?? 'Another player';
      useUI.getState().set({ screenUsers: users });
    };
    const refresh = async () => {
      if (!document.hidden) await poll();
      if (alive) timer = window.setTimeout(refresh, 3000);
    };
    void refresh();
    return () => {
      alive = false; clearTimeout(timer);
      // Outside the hall its screens stop updating, so they are repainted once with nobody named on them.
      const left = data.current[hall];
      if (left.state) data.current[hall] = { ...left, state: withNobody(left.state) };
      for (const s of screens) if (s.screen.hall === hall) s.dirty = true;
      useUI.getState().set({ screenUsers: {} });
    };
  }, [hall, screens]);
  const view = useMemo(() => ({ frustum: new T.Frustum(), matrix: new T.Matrix4(), sphere: new T.Sphere() }), []);
  useFrame(({ camera }) => {
    // Which TV the player is standing at, and whether they are by the row of TVs, where the list of them can be opened.
    const near = hall ? screenAt(local.rx, local.rz) : null;
    const row = hall ? near?.hall ?? tvLoungeAt(local.rx, local.rz) : null;
    const ui = useUI.getState();
    const nearKind = near && isTV(near.kind) ? near.kind : null;
    if (nearKind !== ui.nearScreen || row !== ui.nearHall) ui.set({ nearScreen: nearKind, nearHall: row });
    if (!row && (ui.showTvPicker || ui.tvWanted)) ui.set({ showTvPicker: false, tvWanted: null });
    // A TV picked from the list opens as soon as the player gets to it.
    else if (ui.tvWanted && ui.tvWanted === nearKind && !ui.showTrading) { ui.set({ tvWanted: null }); openTradingDesk(nearKind, near!.hall); }
    if (ui.showTrading && hall !== ui.tradingHall) ui.set({ showTrading: false });
    // Walking away from the screen closes its terminal, so it never keeps a screen to itself from across the hall.
    if (ui.showTrading && hall === ui.tradingHall) {
      const tv = deskScreen(ui);
      if (tv && !screenReach(tv, local.rx, local.rz, 1.35)) { ui.set({ showTrading: false }); ui.toast('You walked away, so the screen was freed.'); }
    }
    if (document.hidden) return;
    // Paint the most overdue screen in this hall, if any is due. New data makes every screen due at once.
    const now = Date.now(), rate = reduced ? REPAINT_REDUCED : REPAINT;
    let pick: (typeof screens)[number] | null = null, worst = 0;
    view.frustum.setFromProjectionMatrix(view.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const s of screens) {
      // Away from a hall, only a screen waiting for its last repaint is drawn.
      if (hall ? s.screen.hall !== hall : !s.dirty) continue;
      // A screen behind the player waits: redrawing and re-uploading it would cost a frame nobody sees.
      view.sphere.center.set(s.screen.x, s.screen.y, s.screen.z); view.sphere.radius = Math.hypot(s.screen.width, s.screen.height) / 2;
      if (!view.frustum.intersectsSphere(view.sphere)) continue;
      const every = isTV(s.screen.kind) ? 1000 : rate.other;
      const late = s.dirty ? 1e9 + (now - s.painted) : (now - s.painted) / every;
      if (late >= 1 && late > worst) { worst = late; pick = s; }
    }
    if (!pick) return;
    // Keep the same public layout at every distance. Entering a terminal is explicit.
    // A free TV shows the hall's markets under its number; a TV in use shows who has it and what they are doing.
    const of = pick.screen.hall, shown = data.current[of];
    const tvKind = isTV(pick.screen.kind) && !shown.state?.stations?.[pick.screen.kind] ? pick.screen.kind : null;
    if (tvKind) paintScreenOverview(pick.ctx, shown.state, shown.error, now, of, tvLabel(tvKind));
    else paintSuiteScreen(pick.screen.kind, pick.ctx, shown, now, pick.colours, of);
    pick.texture.needsUpdate = true;
    pick.painted = now; pick.dirty = false;
  });
  return <>{screens.map(({ screen, texture }) => <Screen key={screen.hall + screen.kind} screen={screen} texture={texture} />)}</>;
}

function Screen({ screen: s, texture }: { screen: SuiteScreen; texture: T.Texture }) {
  const halo = s.hall === 'perps' ? '#ff6a2a' : '#7a45e6';
  return (
    <group position={[s.x, s.y, s.z]} rotation-y={s.ry} name={`hall-screen-${s.hall}-${s.kind}`}>
      <mesh position={[0, 0, -0.1]}>
        <planeGeometry args={[s.width + 0.55, s.height + 0.55]} />
        <meshBasicMaterial color={halo} transparent opacity={0.55} toneMapped={false} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0, -0.045]}>
        <boxGeometry args={[s.width + 0.18, s.height + 0.18, 0.07]} />
        <meshStandardMaterial color="#0b0c10" roughness={0.3} metalness={0.5} />
      </mesh>
      <mesh
        position={[0, 0, 0.001]}
        onClick={(event) => { if (event.delta > 6 || !isTV(s.kind)) return; event.stopPropagation(); openTradingDesk(s.kind, s.hall); }}
      >
        <planeGeometry args={[s.width, s.height]} />
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** One hall's building: shell, window wall, glass front, lit roof and lounges. The east hall is mirrored. */
function HallShell({ hall, meshes, view }: { hall: Hall; meshes: ReturnType<typeof buildSuite>; view: T.Texture }) {
  const materials = useMemo(() => suiteMaterials(hall), [hall]);
  const spill = useMemo(() => (hall === 'perps' ? wash('rgba(255,120,50,0.55)', 'rgba(255,70,90,0.18)') : wash('rgba(142,112,255,0.55)', 'rgba(90,150,255,0.18)')), [hall]);
  useEffect(() => () => spill.dispose(), [spill]);
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);
  return (
    <group name={hall === 'perps' ? PERPS_HALL_NAME : PREDICTION_HALL_NAME} scale={hall === 'perps' ? [-1, 1, 1] : [1, 1, 1]}>
      {meshes.map((m) => <mesh key={m.finish} geometry={m.geometry} material={materials[m.finish]} receiveShadow={m.finish === 'floor'} />)}
      <mesh position={[G.minX + 0.13, G.height / 2 + 0.2, G.cz]} rotation-y={Math.PI / 2}>
        <planeGeometry args={[G.maxZ - G.minZ - 0.4, G.height - 0.4]} />
        <meshBasicMaterial map={view} toneMapped={false} />
      </mesh>
      {WASHES.map(([x, z, w, d]) => (
        <mesh key={x + ':' + z} position={[x, 0.07, z]} rotation-x={-Math.PI / 2} renderOrder={1}>
          <planeGeometry args={[w, d]} />
          <meshBasicMaterial map={spill} transparent blending={T.AdditiveBlending} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/** The two trading halls either side of the pools: predictions to the west, perps to the east. */
export function GrandSuite({ reduced = false }: { reduced?: boolean }) {
  const meshes = useMemo(() => buildSuite(reduced), [reduced]);
  const view = useMemo(skyline, []);
  useEffect(() => () => meshes.forEach((m) => m.geometry.dispose()), [meshes]);
  useEffect(() => () => view.dispose(), [view]);
  return (
    <group name="Trading halls">
      <HallShell hall="predict" meshes={meshes} view={view} />
      <HallShell hall="perps" meshes={meshes} view={view} />
      <Screens reduced={reduced} />
    </group>
  );
}
