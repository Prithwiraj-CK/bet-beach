import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { game } from '../net/game';
import { movementReset, setTouchMovement } from '../game/input';

const DEAD_ZONE = 10;
const TRAVEL = 32;

export function TouchControls() {
  const pointer = useRef<{ id: number; x: number; y: number; reset: number } | null>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const [run, setRun] = useState(false);
  function reset() {
    pointer.current = null;
    setTouchMovement(0, 0, false);
    if (knob.current) knob.current.style.transform = '';
  }

  useEffect(() => {
    window.addEventListener('blur', reset);
    window.addEventListener('resize', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      window.removeEventListener('blur', reset);
      window.removeEventListener('resize', reset);
      document.removeEventListener('visibilitychange', reset);
      reset();
    };
  }, []);

  function start(e: PointerEvent<HTMLDivElement>) {
    if (pointer.current || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, reset: movementReset };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const from = pointer.current;
    if (!from || from.id !== e.pointerId) return;
    if (from.reset !== movementReset) return reset();
    const x = e.clientX - from.x;
    const y = e.clientY - from.y;
    const distance = Math.hypot(x, y);
    const scale = distance > TRAVEL ? TRAVEL / distance : 1;
    if (knob.current) knob.current.style.transform = 'translate(' + x * scale + 'px, ' + y * scale + 'px)';
    if (distance <= DEAD_ZONE) setTouchMovement(0, 0, false);
    else setTouchMovement(-y / distance, x / distance, run);
  }

  function end(e: PointerEvent<HTMLDivElement>) {
    if (pointer.current?.id === e.pointerId) reset();
  }

  return (
    <div className="touch-controls">
      <div
        className="panel touch-stick"
        role="group"
        aria-label="Drag to move"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onLostPointerCapture={end}
      >
        <span ref={knob} className="touch-knob" />
      </div>
      <div className="touch-movement-actions">
        <button type="button" className="btn" onClick={() => game.jump()}>Jump</button>
        <button type="button" className="btn" aria-pressed={run} onClick={() => setRun(!run)}>Run</button>
      </div>
    </div>
  );
}
