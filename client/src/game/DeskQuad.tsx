import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { NoBlending } from 'three';
import type { Mesh } from 'three';
import { useUI } from './store';
import { deskQuad, deskScreen, effectiveView, projectScreenQuad, tvQuadReadable } from './deskCamera';

/**
 * Keeps `deskQuad` at where the TV in use is on the window, for the terminal drawn over it (the 'tv' view).
 *
 * The terminal sits BEHIND the game canvas, and this plane, zero alpha, is laid on the TV so that the terminal shows
 * through only where the TV itself is the nearest thing. A player (or anything else) standing in front of the TV is
 * drawn over the terminal instead of being hidden by it. It is the same trick the lounge TV uses.
 */
export function DeskQuad() {
  const tv = useUI((s) => deskScreen(s));
  const plane = useRef<Mesh>(null);
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => () => { delete canvas.dataset.deskWindow; }, [canvas]);
  useFrame(({ camera, size }) => {
    const screen = deskScreen(useUI.getState());
    if (!screen || effectiveView() !== 'tv') { deskQuad.valid = false; } else projectScreenQuad(screen, camera, size.width, size.height);
    const open = !!screen && effectiveView() === 'tv' && tvQuadReadable();
    if (plane.current) plane.current.visible = open;
    if (open) { if (canvas.dataset.deskWindow !== 'on') canvas.dataset.deskWindow = 'on'; } else if (canvas.dataset.deskWindow) delete canvas.dataset.deskWindow;
  });
  return tv ? (
    <mesh ref={plane} name="desk-tv-depth-window" visible={false} renderOrder={2}
      position={[tv.x + Math.sin(tv.ry) * 0.001, tv.y, tv.z + Math.cos(tv.ry) * 0.001]} rotation-y={tv.ry}>
      <planeGeometry args={[tv.width, tv.height]} />
      <meshBasicMaterial color="black" transparent opacity={0} blending={NoBlending} depthWrite toneMapped={false} />
    </mesh>
  ) : null;
}
