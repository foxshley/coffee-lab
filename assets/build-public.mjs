import { build } from 'esbuild';
import sveltePlugin from 'esbuild-svelte';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const assets = fileURLToPath(new URL('.', import.meta.url));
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
const styles = Buffer.concat([
  await readFile(resolve(assets, 'css/public.css')),
  Buffer.from('\n'),
  await readFile(resolve(assets, 'css/brew.css'))
]);
const stylesheet =
  '/app-' + createHash('sha256').update(styles).digest('hex').slice(0, 12) + '.css';
await writeFile(resolve(output, stylesheet.slice(1)), styles);

const staticFiles = ['icon.svg', 'icon-192.png', 'icon-512.png', 'manifest.webmanifest'];
for (const file of staticFiles) await cp(resolve(source, file), resolve(output, file));

const font = 'fonts/geist-sans-v1.9.2.woff2';
await cp(resolve(assets, '../priv/static', font), resolve(output, font));
await cp(
  resolve(assets, '../priv/static/fonts/geist-OFL.txt'),
  resolve(output, 'fonts/geist-OFL.txt')
);

const html = (await readFile(resolve(source, 'index.html'), 'utf8'))
  .replace('__STYLESHEET__', stylesheet)
  .replace('__SCRIPT__', script);
await writeFile(resolve(output, 'index.html'), html);

const files = ['/', script, stylesheet, ...staticFiles.map((file) => '/' + file), '/' + font];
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
