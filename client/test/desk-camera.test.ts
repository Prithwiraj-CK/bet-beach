import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from 'three';
import { DESK_FOV, deskPose, deskQuad, projectScreenQuad, quadMatrix } from '../src/game/deskCamera';
import { SUITE_SCREENS } from '../src/game/tradingTVCanvas';

/** Where the TV's corners really land when the camera takes the pose, in CSS pixels. */
function projected(screen: (typeof SUITE_SCREENS)[number], width: number, height: number, at: { x: number; z: number }, view: 'screen' | 'focus') {
  const pose = deskPose(screen, view, width, height, at);
  const camera = new T.PerspectiveCamera(DESK_FOV, width / height, 0.1, 500);
  camera.position.set(pose.x, pose.y, pose.z);
  camera.lookAt(pose.lookX, pose.y, pose.lookZ);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const rx = Math.cos(screen.ry), rz = -Math.sin(screen.ry);
  const corner = (sx: number, sy: number) => {
    const p = new T.Vector3(screen.x + rx * sx * screen.width / 2, screen.y + sy * screen.height / 2, screen.z + rz * sx * screen.width / 2).project(camera);
    return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
  };
  return { pose, topLeft: corner(-1, 1), bottomRight: corner(1, -1) };
}

test('the terminal lies exactly over the TV the camera faces, for every screen and view', () => {
  for (const [width, height] of [[1440, 900], [1280, 720], [1920, 1080]] as const) {
    for (const screen of SUITE_SCREENS) {
      const nx = Math.sin(screen.ry), nz = Math.cos(screen.ry);
      const at = { x: screen.x + nx * 4, z: screen.z + nz * 4 };
      for (const view of ['screen', 'focus'] as const) {
        const { pose, topLeft, bottomRight } = projected(screen, width, height, at, view);
        const name = `${screen.hall} ${screen.kind} ${view} ${width}x${height}`;
        assert.ok(Math.abs(topLeft.x - pose.rect.left) < 1.5, name + ' left');
        assert.ok(Math.abs(topLeft.y - pose.rect.top) < 1.5, name + ' top');
        assert.ok(Math.abs(bottomRight.x - (pose.rect.left + pose.rect.width)) < 1.5, name + ' right');
        assert.ok(Math.abs(bottomRight.y - (pose.rect.top + pose.rect.height)) < 1.5, name + ' bottom');
      }
    }
  }
});

test('the camera stays inside the hall, and the TV fits the window', () => {
  for (const screen of SUITE_SCREENS) {
    const { pose } = projected(screen, 1440, 900, { x: screen.x + Math.sin(screen.ry) * 4, z: screen.z + Math.cos(screen.ry) * 4 }, 'screen');
    assert.ok(pose.x > -56 && pose.x < 56 && pose.z > -58 && pose.z < 8, `${screen.hall} ${screen.kind} camera ${pose.x},${pose.z}`);
    assert.ok(pose.rect.width <= 1440 && pose.rect.height <= 900 * 0.95, `${screen.hall} ${screen.kind} size`);
  }
});

test('the on-screen view stands the camera so the player is in view below the TV', () => {
  const screen = SUITE_SCREENS.find((s) => s.hall === 'predict' && s.kind === 'tv1')!;
  const near = deskPose(screen, 'screen', 1440, 900, { x: screen.x + 4.3, z: screen.z });
  const blind = deskPose(screen, 'screen', 1440, 900);
  assert.ok(near.y > blind.y - 1 && near.y >= 2.2, 'camera height follows where the player stands');
  assert.ok(near.rect.top + near.rect.height < 900 * 0.9, 'room is left under the TV for the player');
});

test('the terminal on a world TV lands exactly on the projected screen, from any side', () => {
  const screen = SUITE_SCREENS.find((x) => x.hall === 'predict' && x.kind === 'tv1')!;
  const camera = new T.PerspectiveCamera(51, 1440 / 900, 0.1, 400);
  // Four vantage points in front of the main screen, looking at its centre.
  for (const [dx, dz] of [[8, 0], [10, 3], [7, -4], [12, 2]]) {
    camera.position.set(screen.x + dx, 2.4, screen.z + dz);
    camera.lookAt(screen.x, screen.y, screen.z);
    assert.ok(projectScreenQuad(screen, camera, 1440, 900), `${dx},${dz} sees the screen`);
    const q = deskQuad.pts.map((p) => [...p]) as [number, number][];
    // The matrix maps the element's own corners onto the quad.
    const m = quadMatrix(q, screen.canvas.width, screen.canvas.height).slice('matrix3d('.length, -1).split(',').map(Number);
    const [a, d, , g, b, e, , h, , , , , c, f] = m;
    const map = (x: number, y: number) => { const w = g * x + h * y + 1; return [(a * x + b * y + c) / w, (d * x + e * y + f) / w]; };
    const W = screen.canvas.width, H = screen.canvas.height;
    [[0, 0], [W, 0], [W, H], [0, H]].forEach(([x, y], i) => {
      const [px, py] = map(x, y);
      assert.ok(Math.abs(px - q[i][0]) < 0.05 && Math.abs(py - q[i][1]) < 0.05, `corner ${i} from ${dx},${dz}`);
    });
  }
  // Facing away from the screen it cannot be drawn.
  camera.position.set(screen.x + 8, 2.4, screen.z);
  camera.lookAt(screen.x + 20, 2.4, screen.z);
  assert.equal(projectScreenQuad(screen, camera, 1440, 900), false);
});

test('insideQuad tells whether a point is on the TV quad', async () => {
  const { insideQuad } = await import('../src/game/deskCamera.js');
  const quad: [number, number][] = [[100, 100], [300, 120], [310, 260], [90, 240]];
  assert.equal(insideQuad(quad, 200, 180), true);
  assert.equal(insideQuad(quad, 50, 180), false);
  assert.equal(insideQuad(quad, 200, 300), false);
  assert.equal(insideQuad(quad, 305, 130), false);
});
