import type { WebGLRenderer } from 'three';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

const loaders = new Map<boolean, KTX2Loader>();
const assets = import.meta.env.BASE_URL + 'avatars/';

export function compressedTextures(renderer: WebGLRenderer) {
  // GPU texture capabilities differ from those of the WebGL character preview.
  const webGpu = 'isWebGPURenderer' in renderer;
  let loader = loaders.get(webGpu);
  if (!loader) {
    loader = new KTX2Loader().setTranscoderPath(assets + 'basis/').setWorkerLimit(2).detectSupport(renderer);
    loaders.set(webGpu, loader);
  }
  return loader;
}
