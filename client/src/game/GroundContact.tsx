import * as THREE from 'three';
import type { RefObject } from 'react';

const geometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const size = 32;
const data = new Uint8Array(size * size * 4);
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const distance = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
    data[(y * size + x) * 4 + 3] = Math.round(255 * Math.max(0, 1 - distance * distance) ** 2);
  }
}
const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
texture.magFilter = THREE.LinearFilter;
texture.minFilter = THREE.LinearFilter;
texture.needsUpdate = true;
const material = new THREE.MeshBasicMaterial({
  map: texture, transparent: true, opacity: 0.41, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2,
});

export function GroundContact({ mesh, width, length }: { mesh: RefObject<THREE.Mesh | null>; width: number; length: number }) {
  return <mesh ref={mesh} geometry={geometry} material={material} scale={[width, 1, length]} visible={false} dispose={null} />;
}
