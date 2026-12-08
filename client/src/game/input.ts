/** Movement input read by the same fixed simulation tick on keyboard and touch. */
import { useUI } from './store';
import { onScreenDesk } from './deskCamera';

const down = new Set<string>();
const shiftHeld = () => down.has('ShiftLeft') || down.has('ShiftRight');
const touch = { forward: 0, strafe: 0, run: false };
export let movementReset = 0;

export function setTouchMovement(forward: number, strafe: number, run: boolean): void {
  touch.forward = forward;
  touch.strafe = strafe;
  touch.run = run;
}

export function touchInputBlocked(state = useUI.getState()): boolean {
  return movementInputBlocked(state) || state.showVillaTV || state.showTrading || state.showMarkets || state.showArena;
}

const dialogOpen = (state: ReturnType<typeof useUI.getState>): boolean =>
  state.status !== 'online' || !state.avatarReady || !state.sceneReady || state.moderation !== null || state.showPhone || state.showCreator || state.showResortBar || state.showAccount || state.chatOpen || state.showHelp || state.showGameMenu || state.menuTarget !== null;

/** A trading screen keeps the player in the world; form fields still take keyboard focus normally. */
export function movementInputBlocked(state = useUI.getState()): boolean {
  return dialogOpen(state) || onScreenDesk(state);
}

/** Sitting down and standing up stay available with a trading TV open, in any of its views. */
export function seatInputBlocked(state = useUI.getState()): boolean {
  return dialogOpen(state) || state.showVillaTV || state.showMarkets || state.showArena;
}

function typing(): boolean {
  const el = document.activeElement;
  return !!el && (el.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]),textarea,select') || (el as HTMLElement).isContentEditable);
}

window.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.repeat || typing() || movementInputBlocked()) return;
  down.add(e.code);
});
window.addEventListener('keyup', (e) => down.delete(e.code));
window.addEventListener('blur', clearKeys);

export function clearKeys(): void {
  movementReset++;
  down.clear();
  setTouchMovement(0, 0, false);
}

/** Movement intent relative to the camera: forward (+1 = away from camera) and strafe (+1 = right). */
export function moveIntent(): { forward: number; strafe: number; run: boolean } {
  if (movementInputBlocked() || typing()) return { forward: 0, strafe: 0, run: false };
  if (touch.forward || touch.strafe) return touch;
  const f = (down.has('KeyW') || down.has('ArrowUp') ? 1 : 0) - (down.has('KeyS') || down.has('ArrowDown') ? 1 : 0);
  const s = (down.has('KeyD') || down.has('ArrowRight') ? 1 : 0) - (down.has('KeyA') || down.has('ArrowLeft') ? 1 : 0);
  return { forward: f, strafe: s, run: shiftHeld() };
}
