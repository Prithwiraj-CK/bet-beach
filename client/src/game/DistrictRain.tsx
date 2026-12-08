import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { districtHour, rainAt } from './districtWeather';

const span = 20;
const half = span / 2;

export function DistrictRain({ drops, clearerStreaks = false, sheltered }: { drops: number; clearerStreaks?: boolean; sheltered?: (x: number, y: number, z: number) => boolean }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const material = useRef<THREE.MeshBasicMaterial>(null);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const particles = useMemo(() => Array.from({ length: drops }, () => ({
    x: Math.random() * span, z: Math.random() * span, y: Math.random() * 9,
    speed: 10 + Math.random() * 6, streak: 0.65 + Math.random() * 0.63,
  })), [drops]);
  useFrame(({ camera, clock }) => {
    if (!mesh.current || !material.current) return;
    const rain = rainAt(districtHour());
    mesh.current.visible = rain > 0.05;
    if (!mesh.current.visible) return;
    mesh.current.count = Math.min(drops, Math.ceil(drops * rain));
    material.current.opacity = rain * (clearerStreaks ? .58 : .36);
    const t = clock.elapsedTime;
    dummy.rotation.set(0, camera.rotation.y, -0.18, 'YXZ');
    for (let i = 0; i < mesh.current.count; i++) {
      const p = particles[i];
      const x = THREE.MathUtils.euclideanModulo(p.x - camera.position.x + t * 2.1, span);
      const z = THREE.MathUtils.euclideanModulo(p.z - camera.position.z + t * 0.6, span);
      const y = THREE.MathUtils.euclideanModulo(p.y - t * p.speed, 9);
      dummy.position.set(camera.position.x + x - half, camera.position.y - 3 + y, camera.position.z + z - half);
      // A zero-sized streak keeps rain from falling through roofs.
      dummy.scale.set(1, p.streak, 1);
      if (sheltered?.(dummy.position.x, dummy.position.y, dummy.position.z)) dummy.scale.setScalar(0);
      dummy.updateMatrix();
      mesh.current.setMatrixAt(i, dummy.matrix);
    }
    mesh.current.instanceMatrix.needsUpdate = true;
  });

  return <instancedMesh key={drops} ref={mesh} name="District rain" args={[undefined, undefined, drops]} frustumCulled={false} visible={false}>
    <planeGeometry args={clearerStreaks ? [.019, .42] : [.014, .32]} />
    <meshBasicMaterial ref={material} color="#d8e9ff" transparent depthWrite={false} side={THREE.DoubleSide} />
  </instancedMesh>;
}
