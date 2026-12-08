import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { labelAnchors, labelEls } from '../game/state';
import { useUI } from '../game/store';
import { deskScreen, hiddenByTV, tvQuadReadable } from '../game/deskCamera';

const LABEL_RANGE = 38;
const v = new THREE.Vector3();

interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function LabelProjector() {
  const projected = useRef<{ element: HTMLDivElement; distance: number; x: number; y: number;
    scale: number; width: number; height: number; priority: number; at: { x: number; z: number } }[]>([]);
  const visibleLabels = useRef<Bounds[]>([]);

  useFrame(({ camera, size }) => {
    // Keep camera projection and the rendered scene in the same frame.
    camera.updateMatrixWorld();
    const queue = projected.current;
    const occupied = visibleLabels.current;
    queue.length = occupied.length = 0;
    const myId = useUI.getState().myId;
    // The terminal on a TV in the world, when there is one.
    const tv = tvQuadReadable() ? deskScreen() : null;

    for (const [id, { element, width, height }] of labelEls) {
      const anchor = labelAnchors.get(id);
      if (!anchor?.visible || !width) {
        element.style.visibility = 'hidden';
        continue;
      }
      v.set(anchor.x, anchor.y, anchor.z);
      const distance = camera.position.distanceTo(v);
      v.project(camera);
      if (Math.abs(v.z) > 1 || Math.abs(v.x) > 1.08 || Math.abs(v.y) > 1.08 || distance > LABEL_RANGE) {
        element.style.visibility = 'hidden';
        continue;
      }
      const scale = THREE.MathUtils.clamp(5.5 / distance, 0.56, id === myId ? 0.92 : 1);
      queue.push({
        at: anchor, element, distance, scale, width: width * scale, height: height * scale,
        x: (v.x * 0.5 + 0.5) * size.width, y: (-v.y * 0.5 + 0.5) * size.height,
        priority: id === myId ? 0 : element.firstElementChild?.classList.contains('bubble') ? 1 : element.classList.contains('resident') ? 3 : 2,
      });
    }
    queue.sort((a, b) => a.priority - b.priority || a.distance - b.distance);

    for (const row of queue) {
      const half = row.width * 0.5;
      const x = THREE.MathUtils.clamp(row.x, half + 8, size.width - half - 8);
      const left = x - half;
      const right = x + half;
      let bottom = Math.min(row.y, size.height - 10);
      // Keep the label anchored horizontally. Stack nearby labels above one another with a gap.
      for (let i = 0; i < occupied.length; i++) {
        const box = occupied[i];
        if (right + 5 <= box.left || left - 5 >= box.right ||
            bottom <= box.top - 5 || bottom - row.height - 5 >= box.bottom) continue;
        bottom = box.top - 5;
        i = -1;
      }
      const top = bottom - row.height;
      if (top < 8 || row.y - bottom > 96 || (tv && hiddenByTV(tv, row.at, { left, right, top, bottom }))) {
        row.element.style.visibility = 'hidden';
        continue;
      }
      occupied.push({ left, right, top, bottom });
      row.element.style.visibility = 'visible';
      row.element.style.transform = `translate(${x.toFixed(1)}px, ${bottom.toFixed(1)}px) translate(-50%, -100%) scale(${row.scale.toFixed(3)})`;
    }
  });
  return null;
}

