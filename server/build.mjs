// Bundles the Nakama runtime module into a single script Nakama's JS runtime can load.
import * as esbuild from 'esbuild';

const options = {
  entryPoints: ['nakama/src/main.ts'],
  bundle: true,
  // ESM output with no exports = plain top-level declarations, which Nakama needs (it looks
  // handlers up by global name). A wrapping IIFE would hide them.
  format: 'esm',
  platform: 'neutral',
  target: 'es2017',
  outfile: 'nakama/build/index.js',
  minify: false,
  keepNames: false,
  legalComments: 'none',
  logLevel: 'info',
};

if (process.argv.includes('--watch')) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('[module] watching for changes');
} else {
  await esbuild.build(options);
}
