import { installAssetVersions, revisionedAssetURL } from './assetVersions';

/** Only called once sign-in is available. No match or canvas. */
export function preloadEntry() {
  installAssetVersions();
  void import('./SolResort').catch(() => {}); // The scene's normal loader owns errors/retry.
  void import('./avatar/realisticAssets').catch(() => {});
  // GLTF parsing otherwise discovers these only after the character download.
  for (const file of ['draco_wasm_wrapper.js', 'draco_decoder.wasm']) {
    const href = revisionedAssetURL(import.meta.env.BASE_URL + 'avatars/draco/' + file, location.href);
    if ([...document.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')].some(link => link.href === href)) continue;
    const link = document.createElement('link');
    link.rel = 'preload'; link.as = 'fetch'; link.crossOrigin = 'anonymous'; link.href = href;
    document.head.append(link);
  }
}
