import { DefaultLoadingManager } from 'three';

declare const __PUBLIC_ASSET_REVISIONS__: Record<string, string>;
const revisions = typeof __PUBLIC_ASSET_REVISIONS__ === 'object' ? __PUBLIC_ASSET_REVISIONS__ : {};

/** Version only this build's public world assets. Leave APIs, blobs and other origins alone. */
export function revisionedAssetURL(input: string, base: string, versions = revisions): string {
  const url = new URL(input, base);
  if (url.origin !== new URL(base).origin) return input;
  const path = decodeURIComponent(url.pathname);
  if (!/^\/(?:avatars|scenery|resort|animations)\//.test(path)) return input;
  const revision = versions[path];
  if (!revision) return input;
  url.searchParams.set('r', revision);
  return url.href;
}

export function installAssetVersions() {
  DefaultLoadingManager.setURLModifier(url => revisionedAssetURL(url, location.href));
}
