import { context, build } from 'esbuild';
import sveltePlugin from 'esbuild-svelte';
import { writeLegalDirectory } from './legal.mjs';
import { writeSourceOffer } from './source-offer.mjs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(assets, '..');
const watching = process.argv.includes('--watch');
const production = process.argv.includes('--production');
const mixEnvironment = process.env.MIX_ENV ?? (production ? 'prod' : 'dev');
const mixBuild = process.env.MIX_BUILD_PATH ?? resolve(root, '_build', mixEnvironment);

// Compile the browser island into the same static bundle served by Phoenix.
// Phoenix and its colocated hooks are resolved from the locked Mix dependencies.
const options = {
  absWorkingDir: assets,
  entryPoints: ['src/app.ts'],
  bundle: true,
  target: 'es2022',
  outfile: resolve(root, 'priv/static/assets/js/app.js'),
  nodePaths: [resolve(root, 'deps'), mixBuild],
  mainFields: ['svelte', 'browser', 'module', 'main'],
  conditions: ['svelte', 'browser'],
  external: ['/fonts/*', '/images/*'],
  define: { 'process.env.NODE_ENV': JSON.stringify(production ? 'production' : 'development') },
  minify: production,
  metafile: true,
  sourcemap: production ? false : 'inline',
  plugins: [sveltePlugin({ compilerOptions: { dev: !production, css: 'injected' } })],
  logLevel: 'info'
};

async function writeLegalFiles(result) {
  const output = resolve(root, 'priv/static/legal');
  const notices = await writeLegalDirectory({
    root,
    output,
    includeServer: true,
    metafile: result.metafile
  });
  await writeSourceOffer({ root, output, notices });
}

if (watching) {
  const watcher = await context(options);
  await writeLegalFiles(await watcher.rebuild());
  await watcher.watch();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => {
      await watcher.dispose();
      process.exit(0);
    });
  }
} else {
  await writeLegalFiles(await build(options));
}
