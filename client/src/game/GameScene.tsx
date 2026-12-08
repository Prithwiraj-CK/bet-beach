import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { residentsIn } from '@afterlife/shared';
import { RenderBudget } from './RenderBudget';
import { setDaylightGrade } from './DaylightGrade';
import { gpuName, isWeakGpu, profileFor, resolveGraphics, useGraphics, type Quality } from './graphics';
import { updateAvatarCameraBounds } from './avatar/visibility';
import { DeskQuad } from './DeskQuad';
import { Controller } from './Controller';
import { Avatar } from './avatar/Avatar';
import { useUI } from './store';
import { local } from './state';
import { LabelProjector } from '../ui/LabelProjector';
import type { ZoneId } from '@afterlife/shared';

/** Mounted inside the primary world's Suspense boundary, after its required assets. */
function SceneReady({zone, revision}:{zone:ZoneId;revision:number}) {
  const frames = useRef(0);
  useFrame(() => {
    const ui = useUI.getState();
    if (ui.status !== 'online' || ui.zone !== zone || ui.revision !== revision || ui.sceneReady) return;
    if (++frames.current >= 2) ui.set({sceneReady:true});
  });
  return null;
}

const SolResort = lazy(() => import('./SolResort').then(m=>({default:m.SolResort})));
const Cinematic = lazy(() => import('./Cinematic'));
const options = new URLSearchParams(window.location.search);
const webGpuRequested = options.get('renderer') === 'webgpu' && 'gpu' in navigator;

function Players({ avatarDetail }: { avatarDetail: number }) {
  const players = useUI((s) => s.players);
  const myId = useUI((s) => s.myId);
  const hasResidents = useUI((s) => s.residents);
  const zone = useUI((s) => s.zone);
  const showCreator = useUI((s) => s.showCreator);
  const [residentModels, setResidentModels] = useState(false);
  const firstInteractiveFrame = useRef<number | null>(null);
  useFrame(({ camera }) => {
    updateAvatarCameraBounds(camera);
    if (showCreator || !local.spawned || !useUI.getState().avatarReady || !useUI.getState().sceneReady) return;
    firstInteractiveFrame.current ??= performance.now();
    // Keep the first movement clear of secondary NPC mesh/texture decoding.
    if (!residentModels && performance.now() - firstInteractiveFrame.current > 1500) setResidentModels(true);
  }, -0.5);
  if (showCreator) return null;
  return (
    <>
      {Object.values(players).map((p) => (
        <Avatar key={`${p.id}`} id={p.id} userId={p.userId} name={p.name} appearance={p.appearance} isLocal={p.id === myId} avatarDetail={avatarDetail} />
      ))}
      {hasResidents && residentsIn(zone).map((person) => (
        <Avatar key={person.id} id={person.id} userId="" name={person.name} appearance={person.appearance}
          isLocal={false} avatarDetail={avatarDetail} resident={person} loadDetail={residentModels} />
      ))}
    </>
  );
}

function RenderQualityTag({ quality }: { quality: Quality }) {
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => { canvas.dataset.quality = quality; useGraphics.setState({ effective: quality }); }, [canvas, quality]);
  return null;
}

export function GameScene({ touch }: { touch: boolean }) {
  const [weakGpu] = useState(() => isWeakGpu(gpuName()));
  const choice = useGraphics((s) => s.choice);
  const quality = resolveGraphics(choice, touch, weakGpu);
  const zone = useUI((s) => s.zone);
  const profile = profileFor(quality,true,weakGpu);
  const lowCost = !profile.detail;
  const showCreator = useUI((s) => s.showCreator);
  const [worldStarted, setWorldStarted] = useState(false);
  const revision = useUI(s=>s.revision);
  const ready = <SceneReady key={zone+':'+revision} zone={zone} revision={revision}/>;
  useEffect(() => { if (!showCreator) setWorldStarted(true); }, [showCreator]);
  return (
    <Canvas
      className="scene"
      shadows={profile.shadowHz === 0 ? false : webGpuRequested ? 'percentage' : 'soft'}
      dpr={Math.min(profile.pixelRatio, window.devicePixelRatio || 1)}
      camera={{ fov: 55, near: 0.1, far: 900, position: [0, 4, 55] }}
      gl={webGpuRequested ? async ({ canvas }) => {
        const { createWebGpu } = await import('./WebGpu');
        return createWebGpu(canvas as HTMLCanvasElement, !touch);
      } : { alpha:true, antialias: !touch && !weakGpu, powerPreference: 'high-performance' }}
      onCreated={({ gl }) => {
        const canvas = gl.domElement;
        canvas.dataset.quality = quality;
        if (!(gl instanceof THREE.WebGLRenderer)) {
          const backend = (gl as unknown as { backend: { isWebGPUBackend?: boolean } }).backend;
          canvas.dataset.renderer = backend.isWebGPUBackend ? 'webgpu' : 'webgl2-fallback';
          return;
        }
        canvas.dataset.renderer = 'webgl2';
        setDaylightGrade(gl);
      }}
      onPointerMissed={() => useUI.getState().set({ menuTarget: null })}
    >
      <>
        {(worldStarted || !showCreator) && <Suspense fallback={null}><SolResort reduced={lowCost} shadowHz={profile.shadowHz} quality={quality}/>{ready}</Suspense>}
        <RenderBudget profile={profile} touch={touch} />
        <RenderQualityTag quality={quality} />
        <Controller touch={touch} />
        <DeskQuad />
        <Players avatarDetail={profile.avatarDetail} />
        <LabelProjector />
        {profile.effects && !webGpuRequested && <Suspense fallback={null}><Cinematic /></Suspense>}
      </>
    </Canvas>
  );
}
