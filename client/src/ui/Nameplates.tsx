/**
 * Nameplates and chat bubbles for every player, as one DOM overlay. A projector inside the 3D scene
 * moves each element every frame, so there is no per-avatar React root.
 */
import { useEffect, useRef } from 'react';
import { residentsIn } from '@afterlife/shared';
import { labelEls } from '../game/state';
import { useUI } from '../game/store';

function Plate({ id, name, userId, self, resident = false }: { id: number; name: string; userId: string; self: boolean; resident?: boolean }) {
  const bubble = useUI((s) => s.bubbles[id]);
  const speaking = useUI((s) => !!s.speaking[userId]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = { element, width: element.offsetWidth, height: element.offsetHeight };
    const observer = new ResizeObserver(() => {
      measure.width = element.offsetWidth;
      measure.height = element.offsetHeight;
    });
    observer.observe(element);
    labelEls.set(id, measure);
    return () => {
      observer.disconnect();
      labelEls.delete(id);
    };
  }, [id]);
  return (
    <div
      className={`nameplate${self ? ' self' : ''}${resident ? ' resident' : ''}`}
      style={{ visibility: 'hidden' }}
      ref={ref}
    >
      {bubble && <div className="bubble">{bubble.text}</div>}
      {!resident && <div className="tag">
        {speaking && <span className="speaking" aria-label="speaking" />}
        {name}
      </div>}
    </div>
  );
}

export function Nameplates() {
  const players = useUI((s) => s.players);
  const myId = useUI((s) => s.myId);
  const hasResidents = useUI((s) => s.residents);
  const zone = useUI((s) => s.zone);
  return (
    <div className="nameplates" aria-hidden="true">
      {Object.values(players).map((p) => (
        <Plate key={p.id} id={p.id} name={p.name} userId={p.userId} self={p.id === myId} />
      ))}
      {hasResidents && residentsIn(zone).map((person) => (
        <Plate key={person.id} id={person.id} name={person.name} userId="" self={false} resident />
      ))}
    </div>
  );
}
