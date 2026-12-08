import { useEffect, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import {
  BODY_STYLES, CLOTH_COLORS, HAIR_COLORS, HEIGHT_MAX, HEIGHT_MIN, SKIN_TONES, randomAppearance,
} from '@afterlife/shared';
import type { Appearance } from '@afterlife/shared';
import { useAvatarRig } from '../game/avatar/realisticRig';
import { mobileQualityFor, useTouchDevice } from '../game/device';
import { useUI } from '../game/store';
import { game } from '../net/game';
import { nakama } from '../net/nakama';
import { GameDialog } from './GameDialog';

type PreviewStatus = 'loading' | 'ready' | 'error';

function PreviewBody({ appearance, mobile, onStatus }: {
  appearance: Appearance; mobile: boolean; onStatus: (status: PreviewStatus) => void;
}) {
  const { rig, status } = useAvatarRig(appearance, mobile, true);
  useEffect(() => onStatus(status), [onStatus, status]);
  useFrame((_, dt) => { if (status === 'ready') rig.update?.(dt, 0); });
  return status === 'ready' ? <primitive object={rig.root} /> : null;
}

function Preview({ appearance, onStatus }: { appearance: Appearance; onStatus: (status: PreviewStatus) => void }) {
  const mobile = mobileQualityFor(useTouchDevice());
  const fov = mobile ? 31 : 32;
  return (
    <Canvas dpr={1} camera={{ fov, position: [2.4, 1.52, 3.6] }} aria-label="Avatar preview">
      <color attach="background" args={['#171a20']} />
      <hemisphereLight args={['#e4e9ee', '#7a7772', 1.5]} />
      <directionalLight position={[2, 5, 4]} intensity={1.7} color="#fff0dc" />
      <directionalLight position={[-3, 3, -2]} intensity={0.7} />
      <mesh rotation-x={-Math.PI / 2} position-y={-0.01}>
        <circleGeometry args={[2, 36]} />
        <meshStandardMaterial color="#252931" />
      </mesh>
      <PreviewBody appearance={appearance} mobile={mobile} onStatus={onStatus} />
      <OrbitControls enablePan={false} enableZoom={false} target={[0, 0.94, 0]} minPolarAngle={Math.PI / 3} maxPolarAngle={Math.PI / 2 + 0.12} />
    </Canvas>
  );
}

function Palette({ label, selected, colors, onSelect }: {
  label: string; selected: string; colors: readonly string[]; onSelect: (value: string) => void;
}) {
  return (
    <div>
      <span>{label}</span>
      <div className="creator-colors" role="group" aria-label={label}>
        {colors.map((color, index) => (
          <button key={color} type="button" aria-label={label + ' ' + (index + 1)}
            title={color} aria-pressed={selected === color} onClick={() => onSelect(color)}>
            <span style={{ backgroundColor: color }} />
          </button>
        ))}
      </div>
    </div>
  );
}

export function CharacterCreator() {
  const open = useUI((s) => s.showCreator);
  const appearance = useUI((s) => s.players[s.myId]?.appearance);
  if (!open || !appearance) return null;
  return <Editor appearance={appearance} onClose={() => useUI.getState().set({ showCreator: false })} />;
}

function Editor({ appearance, onClose }: { appearance: Appearance; onClose: () => void }) {
  const [draft, setDraft] = useState<Appearance>(() => ({ ...appearance, character: undefined }));
  const [previewStatus, setPreviewStatus] = useState<PreviewStatus>('loading');
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof Appearance>(field: K, value: Appearance[K]) => setDraft((d) => ({ ...d, [field]: value }));
  function chooseBody(body: Appearance['body']) {
    if (body === draft.body && !draft.character) return;
    setPreviewStatus('loading');
    setDraft((d) => ({ ...d, body, character: undefined }));
  }
  function randomise() {
    const next = randomAppearance();
    if (next.body !== draft.body || draft.character) setPreviewStatus('loading');
    setDraft(next);
  }
  const cancel = () => { if (!saving) onClose(); };
  async function save() {
    if (!game.currentSession || saving || previewStatus !== 'ready') return;
    setSaving(true);
    setError('');
    try {
      const { payload } = await nakama.rpc(game.currentSession, 'update_appearance', { matchId: game.matchId, appearance: draft });
      const result = payload as { ok: boolean; error?: string };
      if (!result.ok) { setError(result.error || 'Could not save your appearance.'); return; }
      useUI.getState().toast('Appearance saved.');
      onClose();
    } catch { setError('Could not save your appearance. Try again.'); }
    finally { setSaving(false); }
  }
  return (
    <GameDialog title="Create your character" onClose={cancel} closeLabel="Cancel" className="creator-dialog">
      <div className="creator-layout">
        <div className="creator-stage">
          <Preview key={previewAttempt} appearance={draft} onStatus={setPreviewStatus} />
          {previewStatus === 'ready' && <p className="muted small">Drag to rotate</p>}
          {previewStatus === 'loading' && <div className="creator-preview-status muted" role="status">Loading character…</div>}
          {previewStatus === 'error' && <div className="creator-preview-status" role="status">
            <span>Character preview unavailable.</span>
            <button type="button" className="btn" onClick={() => {
              setPreviewStatus('loading');
              setPreviewAttempt((attempt) => attempt + 1);
            }}>Retry</button>
          </div>}
        </div>
        <form className="game-form creator-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="creator-edit">
            <fieldset>
              <legend>Character</legend>
              <div className="row" role="group" aria-label="Body type">
                {BODY_STYLES.map((body) => <button key={body} type="button" className={'btn' + (draft.body === body && !draft.character ? ' primary' : '')}
                  aria-pressed={draft.body === body && !draft.character} onClick={() => chooseBody(body)}>{body === 'female' ? 'Woman' : 'Man'}</button>)}

              </div>
              <label>Height <input type="range" min={HEIGHT_MIN} max={HEIGHT_MAX} step={0.01} value={draft.height}
                onChange={(e) => set('height', e.target.valueAsNumber)} /></label>
              <label>Build <input type="range" min={0} max={1} step={0.01} value={draft.build}
                onChange={(e) => set('build', e.target.valueAsNumber)} /></label>
              <Palette label="Skin tone" colors={SKIN_TONES} selected={draft.skin} onSelect={(c) => set('skin', c)} />
            </fieldset>
            <fieldset>
              <legend>Hair</legend>
              <Palette label="Hair colour" colors={HAIR_COLORS} selected={draft.hairColor} onSelect={(c) => set('hairColor', c)} />
            </fieldset>
            <fieldset>
              <legend>Clothes</legend>
              <Palette label="Top colour" colors={CLOTH_COLORS} selected={draft.topColor} onSelect={(c) => set('topColor', c)} />
              <Palette label="Shorts colour" colors={CLOTH_COLORS} selected={draft.bottomColor} onSelect={(c) => set('bottomColor', c)} />
            </fieldset>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <footer>
            <button type="button" className="btn" disabled={saving} onClick={randomise}>Randomise</button>
            <button type="submit" className="btn primary" disabled={saving || previewStatus !== 'ready'}>{saving ? 'Saving…' : 'Save'}</button>
          </footer>
        </form>
      </div>
    </GameDialog>
  );
}
