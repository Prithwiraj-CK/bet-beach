import * as THREE from 'three';

/** Prepare first-use skin/morph uploads as well as material programs, one mesh per frame. */
export async function warmRig(renderer: THREE.WebGLRenderer, rig: THREE.Group, camera: THREE.Camera,
  scene: THREE.Scene, active: () => boolean): Promise<void> {
  if (!(renderer instanceof THREE.WebGLRenderer)) return;
  const meshes: THREE.Mesh[] = [];
  const textures = new Set<THREE.Texture>();
  rig.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.visible) return;
    meshes.push(object);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    }
  });
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  for (const texture of textures) {
    if (!active()) return;
    renderer.initTexture(texture);
    await frame();
  }
  if (!active()) return;
  await renderer.compileAsync(rig, camera, scene);
  if (!active()) return;

  const staging = new THREE.Scene();
  staging.fog = scene.fog;
  staging.environment = scene.environment;
  staging.environmentIntensity = scene.environmentIntensity;
  staging.environmentRotation.copy(scene.environmentRotation);
  const lights: THREE.Light[] = [];
  scene.traverseVisible((object) => {
    if (!(object instanceof THREE.Light)) return;
    const light = object.clone();
    light.position.copy(object.getWorldPosition(new THREE.Vector3()));
    staging.add(light);
    lights.push(light);
  });
  // Keep the screen's shader/output configuration. A camera beyond its far plane
  // clips every vertex, so this pass prepares GPU data without changing any pixels.
  const clippedCamera = camera.clone();
  clippedCamera.position.set(1e6, 1e6, 1e6);
  clippedCamera.updateMatrixWorld();
  const viewport = new THREE.Vector4();
  const scissor = new THREE.Vector4();
  staging.add(rig);
  for (const mesh of meshes) mesh.visible = false;
  try {
    for (const mesh of meshes) {
      if (!active()) return;
      mesh.visible = true;
      const previous = renderer.getRenderTarget();
      const scissorTest = renderer.getScissorTest();
      const autoClear = renderer.autoClear;
      const shadowAuto = renderer.shadowMap.autoUpdate;
      const shadowNeeds = renderer.shadowMap.needsUpdate;
      renderer.getViewport(viewport);
      renderer.getScissor(scissor);
      try {
        renderer.setRenderTarget(null);
        renderer.setViewport(0, 0, 1, 1);
        renderer.setScissor(0, 0, 1, 1);
        renderer.setScissorTest(true);
        renderer.autoClear = false;
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = false;
        renderer.render(staging, clippedCamera);
      } finally {
        renderer.setRenderTarget(previous);
        renderer.setViewport(viewport);
        renderer.setScissor(scissor);
        renderer.setScissorTest(scissorTest);
        renderer.autoClear = autoClear;
        renderer.shadowMap.autoUpdate = shadowAuto;
        renderer.shadowMap.needsUpdate = shadowNeeds;
        mesh.visible = false;
      }
      await frame();
    }
  } finally {
    for (const mesh of meshes) mesh.visible = true;
    staging.remove(rig);
    for (const light of lights) if ('shadow' in light) (light as THREE.DirectionalLight).shadow.dispose();
  }
}
