import { gameSecurityHeaders } from './securityHeaders';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function immutableAssetPath(url: string): boolean {
  return /^\/assets\/[\w.-]+-[\w-]{8}\.(?:js|css|wasm|woff2?|png|webp|avif|mp3|wav)(?:\?.*)?$/.test(url);
}

const publicAssetPattern = /^\/(?:avatars|scenery|resort|animations)\/.+\.(?:glb|gltf|bin|wasm|js|json|png|jpe?g|webp|avif|hdr|ktx2)$/;

export function collectAssetRevisions(publicRoot: string): Record<string, string> {
  const versions: Record<string, string> = {};
  function walk(folder: string, prefix = '') {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const key = prefix + '/' + entry.name, file = resolve(folder, entry.name);
      if (entry.isDirectory()) walk(file, key);
      else if (entry.isFile() && publicAssetPattern.test(key))
        versions[key] = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
    }
  }
  walk(publicRoot);
  return versions;
}

export function versionedAssetPath(input: string, versions: Record<string, string>): boolean {
  try {
    const url = new URL(input, 'http://preview.local');
    const path = decodeURIComponent(url.pathname);
    return publicAssetPattern.test(path) && !!versions[path] && url.searchParams.get('r') === versions[path];
  } catch { return false; }
}

// Nakama's REST API (/v2) and realtime socket (/ws) are proxied through the game's own origin,
// so the client needs only one address (see src/net/nakama.ts).
const nakama = process.env.NAKAMA_PROXY_TARGET || 'http://127.0.0.1:7350';
const devnetMarkets = process.env.RACE_PROXY_TARGET || 'http://127.0.0.1:7361';
const proxy = {
  '/markets': { target: process.env.MARKETS_PROXY_TARGET || process.env.TRADING_PROXY_TARGET || 'http://127.0.0.1:7360', changeOrigin: true },
  // The pool race is test money only, so it always goes to the devnet markets service (markets/), never the trading service.
  '/race': { target: devnetMarkets, changeOrigin: true },
  // A demo account's pm-AMM markets are the devnet ones, on the same service.
  '/demo-markets': { target: devnetMarkets, changeOrigin: true, rewrite: (path: string) => path.replace(/^\/demo-markets/, '/markets') },
  '/v2': { target: nakama, changeOrigin: true },
  '/ws': { target: nakama, changeOrigin: true, ws: true },
  // Local trading service (trading/): Privy wallets and Jupiter predictions and perps. It checks the game session itself.
  '/trading': { target: process.env.TRADING_PROXY_TARGET || 'http://127.0.0.1:7360', changeOrigin: true },
};
// Public addresses allowed to reach the dev/preview server (Cloudflare quick tunnels).
// A server with its own domain names it in PUBLIC_HOST (see deploy/windows/).
const allowedHosts = ['.trycloudflare.com', ...(process.env.PUBLIC_HOST ? [process.env.PUBLIC_HOST] : [])];

export default defineConfig(({ command }) => {
 let publicDirectory = '', buildDirectory = '';
 const versions = command === 'build' ? collectAssetRevisions(fileURLToPath(new URL('./public', import.meta.url))) : {};
 return {
  define: { __PUBLIC_ASSET_REVISIONS__: JSON.stringify(versions) },
  plugins: [{
    name: 'game-security-headers',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        for (const [key, value] of Object.entries(gameSecurityHeaders(req.headers.host, true))) res.setHeader(key, value);
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        for (const [key, value] of Object.entries(gameSecurityHeaders(req.headers.host))) res.setHeader(key, value);
        next();
      });
    },
  }, react(), {
    name: 'apfs-public-assets', apply: 'build',
    configResolved(config) { publicDirectory = config.publicDir; buildDirectory = resolve(config.root, config.build.outDir); },
    writeBundle() {
      // APFS clones are independent files. Avoid physically duplicating the entire
      // public asset tree on this low-space Mac; other platforms retain Vite's copier.
      if (process.platform !== 'darwin' || !publicDirectory) return;
      mkdirSync(buildDirectory, {recursive:true});
      execFileSync('/bin/cp', ['-cR', publicDirectory + '/.', buildDirectory]);
    },
  }, {
    name: 'immutable-built-assets',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'asset-revisions.json', source: JSON.stringify(versions) });
    },
    configurePreviewServer(server) {
      let publicVersions: Record<string, string> = {};
      try { publicVersions = JSON.parse(readFileSync(resolve(server.config.root, server.config.build.outDir, 'asset-revisions.json'), 'utf8')); }
      catch { /* Older builds retain their safe revalidation policy. */ }
      server.middlewares.use((req, res, next) => {
        if ((req.method === 'GET' || req.method === 'HEAD') &&
          (immutableAssetPath(req.url ?? '') || versionedAssetPath(req.url ?? '', publicVersions))) {
          // Missing hashed paths must not cache the SPA's HTML fallback.
          const file = resolve(server.config.root, server.config.build.outDir, req.url!.split('?')[0].slice(1));
          try { if (statSync(file).isFile()) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } catch { /* normal 404/fallback */ }
        }
        next();
      });
    },
  }],
  server: { port: 5173, host: '127.0.0.1', proxy, allowedHosts },
  preview: { port: 4173, host: '127.0.0.1', proxy, allowedHosts },
  build: { copyPublicDir: process.platform !== 'darwin', target: 'es2022', chunkSizeWarningLimit: 2000 },
 };
});
