import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  bundledNpmPackages,
  lockedHexSource,
  productionMixNames,
  writeLegalDirectory
} from '../../legal.mjs';

test('include production and additionally bundled npm packages, not unused tools', () => {
  const packages = {
    '': {},
    'node_modules/runtime': { version: '1.0.0' },
    'node_modules/unused': { dev: true },
    'node_modules/helper': { dev: true },
    'node_modules/runtime/node_modules/helper': { dev: true }
  };
  const metafile = {
    inputs: {
      'node_modules/runtime/index.js': {},
      'node_modules/runtime/node_modules/helper/index.js': {}
    }
  };

  assert.deepEqual(bundledNpmPackages(packages, metafile), [
    'node_modules/runtime',
    'node_modules/runtime/node_modules/helper'
  ]);
  assert.throws(
    () => bundledNpmPackages(packages, { inputs: { 'node_modules/unknown/index.js': {} } }),
    /absent from package-lock/
  );
});

test('parse the Mix production tree without duplicate transitive dependencies', () => {
  assert.deepEqual(
    productionMixNames(
      'coffee_lab\n|-- phoenix ~> 1.8 (Hex package)\n|   `-- telemetry ~> 1.0 (Hex package)\n`-- telemetry ~> 1.0 (Hex package)'
    ),
    ['phoenix', 'telemetry']
  );
  assert.throws(() => productionMixNames('coffee_lab'), /empty production/);
  assert.throws(() => productionMixNames('coffee_lab\nunrecognized'), /Unexpected Mix/);
});

async function writeFixture(root, path, value) {
  const destination = join(root, path);
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, value);
}

test('write deterministic browser notices, preserve caller index, reject missing license', async () => {
  const root = await mkdtemp(join(tmpdir(), 'coffee-lab-legal-test-'));
  const output = join(root, 'dist/legal');

  try {
    const packagePath = 'assets/node_modules/runtime';
    await writeFixture(root, 'LICENSE', 'Application license');
    await writeFixture(root, 'THIRD_PARTY_NOTICES.md', 'Human-maintained notice index');
    await writeFixture(root, 'priv/static/fonts/geist-OFL.txt', 'Geist font license');
    await writeFixture(root, 'priv/static/fonts/barlowcondensed-OFL.txt', 'Barlow font license');
    await writeFixture(
      root,
      'assets/package-lock.json',
      JSON.stringify({ packages: { 'node_modules/runtime': { version: '1.0.0', license: 'MIT' } } })
    );
    await writeFixture(
      root,
      packagePath + '/package.json',
      JSON.stringify({ name: 'runtime', version: '1.0.0' })
    );
    await writeFixture(root, packagePath + '/LICENSE.md', 'Original upstream license text');
    await writeFixture(root, packagePath + '/NOTICE', 'Original upstream notice');
    await writeFixture(root, 'dist/legal/index.html', 'Caller-owned legal page');
    await writeFixture(root, 'dist/legal/notices/stale.txt', 'Stale generated notice');

    const paths = await writeLegalDirectory({ root, output });
    assert.deepEqual(paths, [
      'LICENSE.txt',
      'THIRD_PARTY_NOTICES.txt',
      'notices/INDEX.txt',
      'notices/fonts/barlowcondensed-OFL.txt',
      'notices/fonts/geist-OFL.txt',
      'notices/npm/runtime-1.0.0/LICENSE.md',
      'notices/npm/runtime-1.0.0/NOTICE'
    ]);

    assert.equal(await readFile(join(output, 'LICENSE.txt'), 'utf8'), 'Application license');
    assert.equal(await readFile(join(output, 'index.html'), 'utf8'), 'Caller-owned legal page');
    assert.equal(
      await readFile(join(output, 'notices/npm/runtime-1.0.0/NOTICE'), 'utf8'),
      'Original upstream notice'
    );
    await assert.rejects(readFile(join(output, 'notices/stale.txt')), /ENOENT/);
    assert.deepEqual(await writeLegalDirectory({ root, output }), paths);

    await rm(join(root, packagePath, 'LICENSE.md'));
    await assert.rejects(
      writeLegalDirectory({ root, output }),
      /Missing upstream license for npm runtime-1.0.0/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Hex source requires the locked checksum and a cache copy in distribution builds', async () => {
  const home = await mkdtemp(join(tmpdir(), 'coffee-lab-hex-test-'));
  const contents = Buffer.from('exact cached archive');
  const checksum = createHash('sha256').update(contents).digest('hex');
  const entry = { name: 'library', version: '1.2.3', checksum, env: { HEX_HOME: home } };

  try {
    assert.equal(await lockedHexSource(entry), null);
    await assert.rejects(
      lockedHexSource({ ...entry, env: { HEX_HOME: home, COFFEE_LAB_REQUIRE_SOURCE: '1' } }),
      /Missing locked Hex source archive/
    );
    await writeFixture(home, 'packages/hexpm/library-1.2.3.tar', contents);
    assert.deepEqual(await lockedHexSource(entry), contents);
    await assert.rejects(
      lockedHexSource({ ...entry, checksum: '0'.repeat(64) }),
      /checksum mismatch/
    );
    await assert.rejects(
      lockedHexSource({ ...entry, checksum: undefined }),
      /Missing outer Hex package checksum/
    );
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
