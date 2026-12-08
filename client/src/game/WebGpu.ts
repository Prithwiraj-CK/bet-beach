import { ACESFilmicToneMapping, PCFShadowMap, WebGPURenderer } from 'three/webgpu';

export async function createWebGpu(canvas: HTMLCanvasElement, antialias: boolean) {
  const renderer = new WebGPURenderer({ canvas, alpha:true, antialias, powerPreference: 'high-performance' });
  await renderer.init();
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.type = PCFShadowMap;
  return renderer;
}
