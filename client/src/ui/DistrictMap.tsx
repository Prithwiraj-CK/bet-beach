import { SOL_RESORT, RESORT_BAR, RESORT_PAVILIONS, RESORT_POOLS, RESORT_WALLS, RESORT_TABLES, RESORT_PLACES, RESORT_ROOMS, resortArea } from '@afterlife/shared';
import { useEffect, useId, useState } from 'react';
import type { Box } from '@afterlife/shared';
import { local, remotes } from '../game/state';
import { useUI } from '../game/store';

const bounds = SOL_RESORT.bounds;
const mapX = (x: number) => ((x - bounds.minX) / (bounds.maxX - bounds.minX)) * 100;
const mapY = (z: number) => ((z - bounds.minZ) / (bounds.maxZ - bounds.minZ)) * 100;

function footprint(box: Box, type: string, key: number | string) {
  return (
    <span
      key={key}
      className={'map-footprint ' + type}
      style={{
        left: mapX(box.minX) + '%',
        top: mapY(box.minZ) + '%',
        width: mapX(box.maxX) - mapX(box.minX) + '%',
        height: mapY(box.maxZ) - mapY(box.minZ) + '%',
      }}
    />
  );
}

const furniture = [...RESORT_PAVILIONS.map(p=>({minX:p.x-p.w/2,maxX:p.x+p.w/2,minZ:p.z-p.d/2,maxZ:p.z+p.d/2})),...RESORT_WALLS,...RESORT_TABLES];

/** What each building is, written on the map. Tall halls get their name turned sideways to fit; the rest wrap inside
 *  their building (`w`, map units). Labels sit clear of the place dots, which are drawn on top. */
const centre = (b: Box) => ({ x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 });
export const MAP_LABELS: { name: string; x: number; z: number; tall?: boolean; w?: number }[] = [
  ...RESORT_ROOMS.map((room) => {
    const w = room.box.maxX - room.box.minX, d = room.box.maxZ - room.box.minZ;
    return { name: room.name, ...centre(room.box), tall: d > w * 1.5, w: w * 0.7 };
  }),
  { name: 'Reception', x: 0, z: 25, w: 40 },
  { name: 'Members lounge', x: -42, z: 48, w: 20 },
  { name: 'Ocean dining', x: 42, z: 48, w: 20 },
  { name: 'Lagoon Bar', x: RESORT_BAR.x, z: RESORT_BAR.z - 2.5 },
  { name: 'Lagoon pool', x: 0, z: -9.5, w: 27 },
  { name: 'Pool race', x: 0, z: -52, w: 30 },
];

type Position = { x: number; z: number };

function readPositions() {
  const positions = new Map<number, Position>();
  if (local.last) {
    const [id, x, z] = local.last;
    positions.set(id, { x, z });
  }
  for (const [id, remote] of remotes) {
    const sample = remote.buffer.at(-1);
    if (sample) positions.set(id, { x: sample.x, z: sample.z });
  }
  return positions;
}

export function DistrictMap({ onClose }: { onClose: () => void }) {
  const heading = useId();
  const rosterHeading = useId();
  const players = useUI((s) => s.players);
  const myId = useUI((s) => s.myId);
  const landmark = useUI((s) => s.landmark);
  const [positions, setPositions] = useState(readPositions);
  const [selected, setSelected] = useState<number | null>(null);
  const roster = Object.values(players).sort((a, b) => {
    const selfFirst = Number(b.id === myId) - Number(a.id === myId);
    return selfFirst || a.name.localeCompare(b.name) || a.id - b.id;
  });

  useEffect(() => {
    const interval = window.setInterval(() => setPositions(readPositions()), 125);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <aside id="district-map" className="panel district-map resort-map" aria-labelledby={heading}>
      <header className="map-header">
        <h2 id={heading}>{SOL_RESORT.name} map</h2>
        <button type="button" className="btn" onClick={onClose}>Close</button>
      </header>
      <div className="map-body">
        <div className="map-board resort-map-board">
          {RESORT_POOLS.map((box,i)=>footprint(box,'pool','pool-'+i))}
          {furniture.map((box, i) => footprint(box, 'building', i))}
          {MAP_LABELS.map((l) => <span key={l.name} className={'map-label' + (l.tall ? ' tall' : '')} style={{ left: mapX(l.x) + '%', top: mapY(l.z) + '%', ...(l.w && !l.tall ? { maxWidth: (l.w / (bounds.maxX - bounds.minX)) * 100 + '%' } : {}) }}>{l.name}</span>)}
          {RESORT_PLACES.map(place=><button type="button" className="resort-map-pin" key={place.name} title={place.name} aria-label={'Pin '+place.name} aria-pressed={landmark?.name===place.name} style={{left:mapX(place.x)+'%',top:mapY(place.z)+'%'}} onClick={()=>useUI.getState().set({landmark:place})}>•</button>)}
          <span className="map-north" aria-hidden="true">↑ N</span>
          {landmark && <span className="map-landmark" title={landmark.name}
            style={{ left: mapX(landmark.x) + '%', top: mapY(landmark.z) + '%' }} />}
          {roster.map((player) => {
            const pos = positions.get(player.id);
            if (!pos) return null;
            return (
              <span
                key={player.id}
                className={'map-marker' + (player.id === myId ? ' self' : '') + (selected === player.id ? ' selected' : '')}
                style={{ left: mapX(pos.x) + '%', top: mapY(pos.z) + '%' }}
                title={player.name}
              />
            );
          })}
        </div>
        <section className="map-roster" aria-labelledby={rosterHeading}>
          <p className="resort-eyebrow">BET BEACH</p><p className="resort-intro">Call it with your friends.</p><p className="small muted">Explore freely. Sit with E and swim in either pool. No wallet is required.</p><div className="resort-destinations">{RESORT_ROOMS.map(room=><button type="button" className="resort-destination" key={room.id} onClick={()=>useUI.getState().set({landmark:{name:room.name,...room.door}})}><strong>{room.name}</strong><span>{room.description}</span><small>Pin suite ↗</small></button>)}</div><p className="small muted"><a href={import.meta.env.BASE_URL+'resort/cc/credits.html'} target="_blank" rel="noopener noreferrer">3D asset credits · Sketchfab</a></p><p className="small muted">Never share a seed phrase or private key.</p>
          {landmark && <div className="map-destination"><strong>{landmark.name}</strong>
            <button className="btn" type="button" onClick={() => useUI.getState().set({ landmark: null })}>Clear pin</button>
          </div>}
          <h3 id={rosterHeading}>{roster.length} at the resort</h3>
          {roster.length === 0 && <p className="muted small">Waiting for players…</p>}
          <ul>
            {roster.map((player) => {
              const pos = positions.get(player.id);
              return (
                <li key={player.id}>
                  <button
                    type="button"
                    className="map-player"
                    aria-pressed={selected === player.id}
                    disabled={!pos}
                    onClick={() => setSelected((id) => id === player.id ? null : player.id)}
                  >
                    <span className={'map-player-dot' + (player.id === myId ? ' self' : '')} />
                    <span className="map-player-text">
                      <strong>{player.name}{player.id === myId ? ' (you)' : ''}</strong>
                      <span className="muted small">{pos ? resortArea(pos.x,pos.z) : 'Finding location…'}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </aside>
  );
}
