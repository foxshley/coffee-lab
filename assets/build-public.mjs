import { build } from 'esbuild';
import sveltePlugin from 'esbuild-svelte';
import { writeLegalDirectory } from './legal.mjs';
import { writeSourceOffer } from './source-offer.mjs';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(assets, '..');
const output = resolve(assets, 'public-dist');
const source = resolve(assets, 'public');
const production = true;

await rm(output, { recursive: true, force: true });
await mkdir(resolve(output, 'fonts'), { recursive: true });

const result = await build({
  absWorkingDir: assets,
  entryPoints: ['src/public/main.ts'],
  bundle: true,
  target: 'es2022',
  outdir: output,
  entryNames: '[name]-[hash]',
  mainFields: ['svelte', 'browser', 'module', 'main'],
  conditions: ['svelte', 'browser'],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  minify: production,
  plugins: [sveltePlugin({ compilerOptions: { dev: false, css: 'injected' } })],
  metafile: true
});

const script =
  '/' + basename(Object.keys(result.metafile.outputs).find((file) => file.endsWith('.js')));
const styleDirectory = resolve(assets, 'css');
// Phoenix and the standalone app share this import list in the same order.
const manifest = await readFile(resolve(styleDirectory, 'brew.css'), 'utf8');
const featureStyles = manifest
  .trim()
  .split('\n')
  .map((line) => {
    const match = /^@import ['"](.+)['"];$/.exec(line);
    if (!match) throw new Error('Invalid shared stylesheet import: ' + line);
    return match[1];
  });
const styles = (
  await Promise.all(
    ['fonts.css', 'theme.css', 'public.css', ...featureStyles].map((file) =>
      readFile(resolve(styleDirectory, file), 'utf8')
    )
  )
).join('\n');
const stylesheet =
  '/app-' + createHash('sha256').update(styles).digest('hex').slice(0, 12) + '.css';
await writeFile(resolve(output, stylesheet.slice(1)), styles);

const staticFiles = ['icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
for (const file of staticFiles) await cp(resolve(source, file), resolve(output, file));

// Copy the shared font assets and license notices. Cache every font so
// optional typography themes remain available without a connection.
const fontDirectory = resolve(assets, '../priv/static/fonts');
const fontFiles = (await readdir(fontDirectory, { withFileTypes: true }))
  // Phoenix also writes digested font copies here when building the private
  // edition. Only include the original font assets in the standalone bundle.
  .filter(
    (file) =>
      file.isFile() && /\.(woff2|txt)$/.test(file.name) && !/-[a-f0-9]{32}\./.test(file.name)
  )
  .map((file) => 'fonts/' + file.name)
  .sort();

for (const file of fontFiles) {
  await cp(resolve(assets, '../priv/static', file), resolve(output, file));
}

const legal = resolve(output, 'legal');
const notices = await writeLegalDirectory({ root, output: legal, metafile: result.metafile });
await writeSourceOffer({ root, output: legal, notices });

const html = (await readFile(resolve(source, 'index.html'), 'utf8'))
  .replace('__STYLESHEET__', stylesheet)
  .replace('__SCRIPT__', script);
await writeFile(resolve(output, 'index.html'), html);

const files = [
  '/',
  script,
  stylesheet,
  ...staticFiles.map((file) => '/' + file),
  ...fontFiles.map((file) => '/' + file),
  '/legal/index.html',
  '/legal/about.html',
  ...notices.map((file) => '/legal/' + file)
];
const digest = createHash('sha256');

for (const file of files) {
  digest.update(file);
  digest.update(await readFile(resolve(output, file === '/' ? 'index.html' : file.slice(1))));
}

const template = await readFile(resolve(source, 'sw-template.js'), 'utf8');
digest.update(template);

const serviceWorker = template
  .replace('__CACHE_VERSION__', 'coffee-lab-public-' + digest.digest('hex').slice(0, 16))
  .replace('__PRECACHE_FILES__', JSON.stringify(files));
await writeFile(resolve(output, 'sw.js'), serviceWorker);

console.log('Public web bundle: ' + output);
