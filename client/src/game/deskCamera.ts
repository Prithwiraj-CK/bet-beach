import { GRAND_SUITE } from '@afterlife/shared';
import * as THREE from 'three';
import { useUI } from './store';
import { SUITE_SCREENS, type SuiteScreen } from './tradingTVCanvas';
import { roomForTV, useDock } from '../ui/TerminalFrame';

/**
 * How a trading terminal is used:
 *  - tv:     the terminal is drawn on the TV in the world, following it as the camera moves (the default);
 *            the camera stays third person and the player can walk about
 *  - screen: the camera sits behind the player facing the TV, and the terminal fills the TV
 *  - focus:  the TV fills the window
 *  - side:   a flat panel beside the game
 */
export type DeskView = 'tv' | 'screen' | 'focus' | 'side';

/** Vertical field of view the game camera settles on (see Controller). */
export const DESK_FOV = 51;
const HALF = Math.tan((DESK_FOV * Math.PI) / 360);
/** How much of the window's height the TV takes. */
const FILL: Record<'screen' | 'focus', number> = { screen: 0.56, focus: 0.9 };

export function deskScreen(state = useUI.getState()): SuiteScreen | null {
  if (!state.showTrading) return null;
  return SUITE_SCREENS.find((s) => s.kind === state.tradingScreen && s.hall === state.tradingHall) ?? null;
}

/** The view in use right now, after the window has had its say. */
export function effectiveView(chosen = useDock.getState().view): DeskView {
  return chosen !== 'side' && roomForTV() ? chosen : 'side';
}

/** Whether the camera is locked onto a TV (and so the player is not walking about). The 'tv' view leaves the camera free. */
export function onScreenDesk(state = useUI.getState()): boolean {
  const view = effectiveView();
  return !!deskScreen(state) && (view === 'screen' || view === 'focus');
}

/** Where the TV's four corners land in the window (CSS pixels): top-left, top-right, bottom-right, bottom-left. */
export const deskQuad: { valid: boolean; pts: [number, number][] } = { valid: false, pts: [[0, 0], [0, 0], [0, 0], [0, 0]] };

/** The TV is on screen and big enough to read (not far away or behind the camera). The terminal and its window in the scene both follow this. */
export function tvQuadReadable(q = deskQuad): boolean {
  return q.valid && Math.hypot(q.pts[1][0] - q.pts[0][0], q.pts[1][1] - q.pts[0][1]) > 140;
}

/** Whether a window point is inside the TV's quad (corners in order, so the quad is convex). */
export function insideQuad(q: [number, number][], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4];
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (cross === 0) continue;
    if (sign === 0) sign = Math.sign(cross); else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/**
 * Whether a name tag would be drawn over the terminal on the TV although its owner is behind that screen (and so
 * cannot be seen). Name tags are page content above the whole game, so the TV does not hide them by itself.
 */
export function hiddenByTV(
  s: Pick<SuiteScreen, 'x' | 'z' | 'ry'>, at: { x: number; z: number },
  box: { left: number; right: number; top: number; bottom: number }, q = deskQuad,
): boolean {
  // The screen faces into the room: a negative distance along that direction is behind it.
  if ((at.x - s.x) * Math.sin(s.ry) + (at.z - s.z) * Math.cos(s.ry) >= 0) return false;
  const xs = [box.left, (box.left + box.right) / 2, box.right], ys = [box.top, box.bottom];
  return xs.some((x) => ys.some((y) => insideQuad(q.pts, x, y)));
}

const corner = new THREE.Vector3();
/** Projects a screen's corners through the camera. Invalid when any corner is behind the camera. */
export function projectScreenQuad(s: Pick<SuiteScreen, 'x' | 'y' | 'z' | 'ry' | 'width' | 'height'>, camera: THREE.Camera, width: number, height: number, out = deskQuad): boolean {
  camera.updateMatrixWorld();
  const rx = Math.cos(s.ry) * s.width / 2, rz = -Math.sin(s.ry) * s.width / 2, up = s.height / 2;
  const corners: [number, number, number][] = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => [s.x + a * rx, s.y + b * up, s.z + a * rz]);
  out.valid = true;
  for (const c of corners) {
    // In view space the camera looks down -z: a corner at or behind the camera cannot be drawn.
    corner.set(c[0], c[1], c[2]).applyMatrix4(camera.matrixWorldInverse);
    if (corner.z > -0.15) out.valid = false;
  }
  if (!out.valid) return false;
  corners.forEach((c, i) => {
    const v = corner.set(c[0], c[1], c[2]).project(camera);
    out.pts[i] = [(v.x + 1) / 2 * width, (1 - v.y) / 2 * height];
  });
  return true;
}

/** CSS matrix3d that lays a w x h element over the quad (top-left, top-right, bottom-right, bottom-left). */
export function quadMatrix(q: [number, number][], w: number, h: number): string {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1 || 1e-9;
  const g = (dx3 * dy2 - dx2 * dy3) / den, hh = (dx1 * dy3 - dx3 * dy1) / den;
  const a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, d = y1 - y0 + g * y1, e = y3 - y0 + hh * y3;
  // The perspective terms are tiny: keep significant digits, not decimals.
  const f = (n: number) => Number(n.toPrecision(12)).toString();
  // Columns of matrix3d: x, y, z, translation; the unit square is scaled up to the element's size.
  return `matrix3d(${f(a / w)},${f(d / w)},0,${f(g / w)},${f(b / h)},${f(e / h)},0,${f(hh / h)},0,0,1,0,${f(x0)},${f(y0)},0,1)`;
}

export interface DeskPose {
  /** Camera position and the point it looks at (level with it, so the TV stays an upright rectangle). */
  x: number; y: number; z: number; lookX: number; lookZ: number;
  /** Where the TV lands in the window, in CSS pixels. */
  rect: { left: number; top: number; width: number; height: number };
  /** The direction the player faces to use the TV, and the camera yaw that sits behind them. */
  yaw: number;
}

const G = GRAND_SUITE;
const PLAYER_HEAD = 1.8;
/** The farthest the camera may stand back from a screen before it meets a wall of the hall. */
function room(s: SuiteScreen, nx: number, nz: number): number {
  const along = (lo: number, hi: number, at: number, n: number) => (n > 1e-3 ? (hi - at) / n : n < -1e-3 ? (at - lo) / -n : Infinity);
  return Math.min(along(G.minX + 1.2, G.maxX - 1.2, s.x, nx), along(G.minZ + 1.2, G.maxZ - 1.2, s.z, nz));
}

/** `at` is where the player stands: in the on-screen view the camera is set so their head meets the TV's lower edge. */
export function deskPose(s: SuiteScreen, view: 'screen' | 'focus', width: number, height: number, at?: { x: number; z: number }): DeskPose {
  const nx = Math.sin(s.ry), nz = Math.cos(s.ry), aspect = width / height;
  const byHeight = s.height / (2 * HALF * FILL[view]);
  const byWidth = s.width / (2 * HALF * aspect * 0.92);
  const D = Math.min(Math.max(byHeight, byWidth), room(s, nx, nz));
  let y = view === 'focus' ? s.y : s.y + 0.05 * s.height;
  if (view === 'screen' && at) {
    // How far the player stands in front of the screen, and the camera height that puts their head level with its lower edge.
    const f = (at.x - s.x) * nx + (at.z - s.z) * nz, bottom = s.y - s.height / 2;
    if (f > 0.8 && f < D - 1) y = Math.min(Math.max((PLAYER_HEAD * D - bottom * (D - f)) / f, 2.2), s.y + s.height * 0.45);
  }
  const px = s.x + nx * D, pz = s.z + nz * D;
  const h = (s.height / (2 * HALF * D)) * height, w = h * (s.width / s.height);
  const centreY = height / 2 - ((s.y - y) / (HALF * D)) * (height / 2);
  return {
    x: px, y, z: pz, lookX: px - nx, lookZ: pz - nz,
    rect: { left: width / 2 - w / 2, top: centreY - h / 2, width: w, height: h },
    yaw: Math.atan2(-nx, -nz),
  };
}
