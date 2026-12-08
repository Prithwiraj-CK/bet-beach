/**
 * Where to draw the walking local player. The prediction is already interpolated
 * linearly between fixed ticks, so draw it as it is. Smoothing it a second time
 * adds a lag that changes with each frame's length, which reads as stutter.
 * Only server corrections and hand-overs from server-driven poses are eased.
 */
export interface Follow { ex: number; ez: number; active: boolean }
export const newFollow = (): Follow => ({ ex: 0, ez: 0, active: false });

/** A jump this large is a teleport; show it at once. */
const SNAP = 2;

export function followPrediction(follow: Follow, shown: { x: number; z: number }, target: { x: number; z: number },
  correction: { x: number; z: number }, dt: number): { x: number; z: number } {
  if (!follow.active) {
    follow.ex = shown.x - target.x; follow.ez = shown.z - target.z; follow.active = true;
  } else {
    follow.ex -= correction.x; follow.ez -= correction.z;
  }
  if (Math.hypot(follow.ex, follow.ez) > SNAP) follow.ex = follow.ez = 0;
  const keep = Math.exp(-dt * 12);
  follow.ex *= keep; follow.ez *= keep;
  return { x: target.x + follow.ex, z: target.z + follow.ez };
}
