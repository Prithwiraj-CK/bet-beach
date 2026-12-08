/** Low starts cheaply, then earns clearer desktop pixels from sustained frame headroom. */
export interface ResolutionProfile { pixelRatio: number; minimum: number; clarityPixelRatio?: number }
export function resolutionLimits(profile: ResolutionProfile, touch: boolean, deviceRatio: number) {
  const ceiling = Math.min(touch ? profile.pixelRatio : profile.clarityPixelRatio ?? profile.pixelRatio, deviceRatio);
  return { ceiling, floor: Math.min(ceiling, profile.minimum) };
}
/** While a desk covers a good part of the view, the world beside it is drawn at no more than one pixel per CSS pixel. */
export function deskLimits(limits: { ceiling: number; floor: number }) {
  const ceiling = Math.min(limits.ceiling, 1);
  return { ceiling, floor: Math.min(limits.floor, ceiling) };
}
/** A frame longer than this is a stall (a shader, a large upload, memory clean-up). */
const STALL = 0.1;
/** More stalls in a row than this mean the machine really is this slow. */
const STALL_RUN = 3;
export const newResolutionSample = () => ({ seconds: 0, frames: 0, late: 0, good: 0, cooldown: 0, stalls: 0,
  // Memory of a step up that the machine could not hold. Without it the controller
  // climbs, misses, drops and climbs again, reallocating the canvas every few seconds.
  ceiling: 0, raised: false, failed: Infinity, hold: 0, strikes: 0 });
export function sampleResolution(s: ReturnType<typeof newResolutionSample>, dt: number, dpr: number,
  { ceiling, floor }: ReturnType<typeof resolutionLimits>, hidden: boolean, moving = false): number | undefined {
  if (hidden || dt > 0.45) {
    s.seconds = s.frames = s.late = s.good = s.stalls = 0;
    return;
  }
  if (dt <= 0) return;
  // Fewer pixels would not have shortened a passing stall, and resizing the canvas stalls another frame.
  s.stalls = dt > STALL ? s.stalls + 1 : 0;
  if (s.stalls > 0 && s.stalls <= STALL_RUN) return;
  if (s.ceiling !== ceiling) { s.ceiling = ceiling; s.raised = false; s.failed = Infinity; s.hold = s.strikes = 0; }
  s.seconds += dt; s.frames++;
  if (dt > 0.026) s.late++;
  if (s.seconds < 1.5) return;
  const overBudget = s.seconds / s.frames > 0.021 || s.late / s.frames > 0.12;
  s.cooldown = Math.max(0, s.cooldown - s.seconds);
  s.hold = Math.max(0, s.hold - s.seconds);
  let next: number | undefined;
  if (dpr > ceiling + 0.01 || (overBudget && dpr > floor + 0.01)) {
    next = dpr > ceiling ? ceiling : Math.max(floor, dpr - 0.12);
    // Only a level we climbed to counts; a one-off loading stall does not.
    if (s.raised && overBudget) { s.failed = dpr; s.hold = Math.min(480, 30 * 2 ** s.strikes++); }
    s.raised = false;
    s.good = 0; s.cooldown = 6;
  } else if (!overBudget && s.seconds / s.frames < 0.018 && s.cooldown === 0) {
    const up = Math.min(ceiling, dpr + 0.07);
    // Resizing the picture stalls a frame, so never sharpen while the player moves.
    if (++s.good >= 4 && !moving && dpr < ceiling - 0.01 && (s.hold === 0 || up < s.failed - 0.01)) {
      next = up; s.good = 0; s.raised = true;
    }
  } else s.good = 0;
  s.seconds = s.frames = s.late = 0;
  return next;
}
