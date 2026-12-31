import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// These exact packages omit their full MIT text from their published tarballs.
// A new version needs a new local notice if the omission remains.
const npmFallbacks = new Set(['is-reference-3.0.3', 'locate-character-3.0.0']);
const noticeName = /^(?:licen[cs]e|notice|copying|copyright)(?:[. _-]|$)/i;
const licenseName = /^(?:licen[cs]e|copying)(?:[. _-]|$)/i;

async function requiredText(path) {
  const value = await readFile(path, 'utf8');

  if (!value.trim()) throw new Error(`Empty license or notice: ${path}`);

  return value;
}

async function readNotices(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const notices = new Map();

  for (const entry of entries.filter(({ name }) => noticeName.test(name))) {
    if (entry.isFile()) {
      notices.set(entry.name, await requiredText(join(directory, entry.name)));
    }
  }

  return notices;
}

function hasLicense(notices) {
  return [...notices.keys()].some((name) => licenseName.test(name));
}

function addNotices(files, directory, notices) {
  for (const [name, value] of notices) files.set(`${directory}/${name}`, value);
}

/** Include locked production packages and any additional package used by the bundle. */
export function bundledNpmPackages(packages, metafile) {
  const keys = Object.keys(packages).filter((path) => path.startsWith('node_modules/'));
  const selected = new Set(keys.filter((path) => !packages[path].dev));
  const inputs = Object.keys(metafile?.inputs ?? {});

  // Longest match first handles nested npm installations of different versions.
  const byLength = [...keys].sort((a, b) => b.length - a.length);

  for (const input of inputs) {
    const path = '/' + input.replaceAll('\\', '/');
    if (!path.includes('/node_modules/')) continue;

    const key = byLength.find((candidate) => path.includes('/' + candidate + '/'));
    if (!key) throw new Error(`Bundled dependency is absent from package-lock.json: ${input}`);

    selected.add(key);
  }

  return [...selected].sort();
}

async function collectNpm(root, files, inventory, metafile) {
  const assets = join(root, 'assets');
  const { packages } = JSON.parse(await readFile(join(assets, 'package-lock.json'), 'utf8'));
  const seen = new Set();

  for (const key of bundledNpmPackages(packages, metafile)) {
    const directory = join(assets, key);
    const expected = packages[key];
    const installed = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    if (installed.version !== expected.version || !expected.license) {
      throw new Error(`Missing license metadata or unlocked npm version: ${key}`);
    }

    const identity = `${installed.name}-${installed.version}`;
    if (seen.has(identity)) continue;
    seen.add(identity);

    const notices = await readNotices(directory);
    if (!hasLicense(notices) && npmFallbacks.has(identity) && expected.license === 'MIT') {
      notices.set('LICENSE.txt', await requiredText(join(root, 'licenses', identity + '.txt')));
    }

    if (!hasLicense(notices)) {
      throw new Error(`Missing upstream license for npm ${identity}. Review the locked package.`);
    }

    const outputPath = 'notices/npm/' + identity.replaceAll('/', '__');
    addNotices(files, outputPath, notices);
    inventory.push(
      `npm ${installed.name} ${installed.version}: ${expected.license} (${outputPath}/)\n  Source: https://www.npmjs.com/package/${installed.name}/v/${installed.version}`
    );
  }
}

/** Load the actual production dependency graph without running the app or runtime.exs. */
export function productionMixDependencies(root) {
  const result = execFileSync(
    'elixir',
    [
      '-e',
      `
    Mix.start()
    Mix.Project.in_project(:coffee_lab, ".", fn _ ->
      dependencies = Mix.Dep.load_and_cache() |> Enum.map(fn dep ->
        type = case dep.scm do
          Mix.SCM.Path -> "path"
          Mix.SCM.Git -> "git"
          Hex.SCM -> "hex"
          scm -> inspect(scm)
        end
        %{name: Atom.to_string(dep.app), type: type, directory: Keyword.fetch!(dep.opts, :dest)}
      end)
      IO.puts("COFFEE_LAB_DEPS:" <> JSON.encode!(dependencies))
    end)
  `
    ],
    { cwd: root, encoding: 'utf8', env: { ...process.env, MIX_ENV: 'prod' } }
  );
  const line = result.split('\n').find((value) => value.startsWith('COFFEE_LAB_DEPS:'));
  if (!line) throw new Error('Mix did not return production dependency metadata.');

  const dependencies = JSON.parse(line.slice('COFFEE_LAB_DEPS:'.length));
  if (
    !dependencies.length ||
    dependencies.some(
      ({ name, type, directory }) =>
        !/^[a-z0-9_]+$/.test(name) || !['path', 'git', 'hex'].includes(type) || !directory
    )
  )
    throw new Error('Unexpected Mix production dependency metadata.');

  return dependencies.sort((a, b) => a.name.localeCompare(b.name));
}

function mixLockEntries(text) {
  const entries = new Map();

  for (const line of text.split('\n')) {
    const hex = line.match(/^\s*"([^"]+)":\s*\{:hex,\s*:[^,]+,\s*"([^"]+)"/);
    const git = line.match(/^\s*"([^"]+)":\s*\{:git,\s*"([^"]+)",\s*"([a-f0-9]{40})"/);

    if (hex) {
      const checksum = line.match(/,\s*"([a-f0-9]{64})"\},?\s*$/)?.[1];
      entries.set(hex[1], { type: 'hex', version: hex[2], checksum });
    } else if (git) entries.set(git[1], { type: 'git', url: git[2], version: git[3] });
  }

  return entries;
}

function offlineGit(directory, args) {
  return execFileSync('git', ['-C', directory, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' }
  });
}

function gitNotices(directory, revision) {
  // Mix may select a subdirectory within a Git dependency. Inspect the root.
  directory = offlineGit(directory, ['rev-parse', '--show-toplevel']).trim();

  // The locked sparse checkouts omit root files from the working tree. Read
  // their license blobs directly from the already-installed commit, offline.
  if (offlineGit(directory, ['rev-parse', 'HEAD']).trim() !== revision) {
    throw new Error(`Unlocked Git dependency: ${directory}`);
  }

  const notices = new Map();
  const names = offlineGit(directory, ['ls-tree', '--name-only', revision]).trim().split('\n');

  for (const name of names.filter((name) => noticeName.test(name))) {
    const value = offlineGit(directory, ['show', `${revision}:${name}`]);
    if (!value.trim()) throw new Error(`Empty Git license: ${directory}/${name}`);

    notices.set(name, value);
  }

  return notices;
}

function readmeLicenseSection(readme) {
  const heading = /^#{1,6}\s+Licen[cs]e\s*$/im;
  const match = heading.exec(readme);
  if (!match) return undefined;

  const lines = readme.slice(match.index + match[0].length).split('\n');
  const end = lines.findIndex((line) => /^#{1,6}\s|^\[[^\]]+\]:/.test(line));

  return lines
    .slice(0, end === -1 ? lines.length : end)
    .join('\n')
    .trim();
}

async function hexNotices(root, directory, name, version) {
  const metadata = await requiredText(join(directory, 'hex_metadata.config'));
  if (!metadata.includes(`{<<"version">>,<<"${version}">>}`)) {
    throw new Error(`Unlocked Hex dependency: ${name} ${version}`);
  }

  const licenses = metadata.match(/\{<<"licenses">>,\s*\[([\s\S]*?)\]\}/)?.[1];
  const ids = [...(licenses ?? '').matchAll(/<<"([^"]+)">>/g)].map((match) => match[1]);
  if (!ids.length) throw new Error(`Missing Hex license metadata: ${name} ${version}`);

  const notices = await readNotices(directory);
  if (!hasLicense(notices) && ids.length === 1 && ids[0] === 'Apache-2.0') {
    // Several Hex releases include only the copyright and license notice in
    // README.md. Keep that original section alongside the full Apache text.
    const readme = await requiredText(join(directory, 'README.md'));
    const section = readmeLicenseSection(readme);
    if (!section?.includes('Apache License') || !/copyright/i.test(section)) {
      throw new Error(`Missing original Apache notice for Hex ${name} ${version}`);
    }

    notices.set('LICENSE.txt', await requiredText(join(root, 'licenses', 'Apache-2.0.txt')));
    notices.set('README-LICENSE.txt', section + '\n');
  }

  if (!hasLicense(notices)) throw new Error(`Missing upstream license: Hex ${name} ${version}`);

  return { notices, ids };
}

function distributionBuild(env) {
  return (
    env.COFFEE_LAB_REQUIRE_SOURCE === '1' || env.RENDER === 'true' || Boolean(env.RENDER_GIT_COMMIT)
  );
}

async function collectRuntime(root, files, inventory) {
  const versions = execFileSync(
    'elixir',
    [
      '-e',
      `
    IO.puts(System.version())
    root = :code.root_dir() |> to_string()
    major = :erlang.system_info(:otp_release) |> to_string()
    IO.puts(File.read!(Path.join([root, "releases", major, "OTP_VERSION"])))
  `
    ],
    { encoding: 'utf8' }
  )
    .trim()
    .split(/\r?\n/);
  const runtimes = [
    {
      name: 'elixir',
      actual: versions[0],
      version: '1.20.5',
      repository: 'elixir-lang/elixir',
      ref: 'v1.20.5',
      license: 'LICENSE'
    },
    {
      name: 'otp',
      actual: versions[1],
      version: '29.2.1',
      repository: 'erlang/otp',
      ref: 'OTP-29.2.1',
      license: 'LICENSE.txt'
    }
  ];

  async function copyTree(directory, prefix) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const target = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await copyTree(path, target);
      else if (entry.isFile()) files.set(target, await requiredText(path));
    }
  }

  for (const runtime of runtimes) {
    // A developer may use another local toolchain. Do not report a pinned
    // license as belonging to a different installed version.
    if (runtime.actual !== runtime.version) {
      const message = `Runtime ${runtime.name} ${runtime.actual}: no curated notices for this toolchain.`;
      if (distributionBuild(process.env)) throw new Error(message);
      inventory.push(message);
      continue;
    }

    const name = `${runtime.name}-${runtime.version}`;
    const directory = join(root, 'licenses/runtime', name);
    const outputPath = `notices/runtime/${name}`;
    await requiredText(join(directory, runtime.license));
    await copyTree(directory, outputPath);
    inventory.push(
      `Runtime ${name}: Apache-2.0 and component notices (${outputPath}/)\n  Source: https://github.com/${runtime.repository}/tree/${runtime.ref}`
    );
  }
}

/** Return the exact cached Hex source archive, verifying its outer lockfile hash. */
export async function lockedHexSource({ name, version, checksum, env = process.env }) {
  if (!/^[a-f0-9]{64}$/.test(checksum ?? '')) {
    throw new Error(`Missing outer Hex package checksum for ${name} ${version}.`);
  }

  const filename = `${name}-${version}.tar`;
  const hexHome = env.HEX_HOME || join(homedir(), '.hex');
  let contents;
  try {
    contents = await readFile(join(hexHome, 'packages', 'hexpm', filename));
  } catch (error) {
    if (error.code === 'ENOENT' && !distributionBuild(env)) return null;
    throw new Error(`Missing locked Hex source archive: ${filename}`, { cause: error });
  }

  if (createHash('sha256').update(contents).digest('hex') !== checksum) {
    throw new Error(`Hex source archive checksum mismatch: ${filename}`);
  }

  return contents;
}

function pathSourceUrl(name, env) {
  const variable = `COFFEE_LAB_DEP_SOURCE_URL_${name.toUpperCase()}`;
  const value = env[variable];

  if (!value) {
    if (distributionBuild(env))
      throw new Error(
        `Set ${variable} to the corresponding source for the local ${name} dependency.`
      );
    return null;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${variable} must be a valid public HTTPS URL.`);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(`${variable} must be a public HTTPS URL without credentials or parameters.`);
  }

  return url.href;
}

async function collectPathDependency(root, dependency, files, inventory, env) {
  const { name, directory } = dependency;
  const notices = await readNotices(directory);
  if (!hasLicense(notices)) throw new Error(`Missing license in local Mix dependency: ${name}`);

  const outputPath = `notices/mix/${name}-path`;
  addNotices(files, outputPath, notices);
  if (
    name === 'anubis_mcp' ||
    [...notices.values()].some((text) => /GNU LESSER GENERAL PUBLIC LICENSE/i.test(text))
  ) {
    files.set(
      `${outputPath}/GPL-3.0.txt`,
      await requiredText(join(root, 'licenses', 'GPL-3.0.txt'))
    );
  }

  // Never infer source from a stale Hex lock or export a local source directory.
  // A redistributor must supply an exact public source URL for the local copy.
  const url = pathSourceUrl(name, env);
  inventory.push(
    `Local Mix dependency ${name}: (${outputPath}/)\n  ${url ? `Source: ${url}` : 'Private local build. No published corresponding source URL.'}`
  );
}

export async function collectMixDependencies(root, files, inventory, env = process.env) {
  const lock = mixLockEntries(await requiredText(join(root, 'mix.lock')));

  for (const dependency of productionMixDependencies(root)) {
    const { name, type, directory } = dependency;
    if (type === 'path') {
      await collectPathDependency(root, dependency, files, inventory, env);
      continue;
    }

    const entry = lock.get(name);
    if (!entry || entry.type !== type)
      throw new Error(`Production dependency does not match mix.lock: ${name}`);

    const outputPath = `notices/mix/${name}-${entry.version}`;

    if (entry.type === 'git') {
      const notices = gitNotices(directory, entry.version);
      if (!hasLicense(notices)) throw new Error(`Missing Git dependency license: ${name}`);

      addNotices(files, outputPath, notices);
      inventory.push(`Git ${name} ${entry.version}: ${entry.url} (${outputPath}/)`);
    } else {
      const { notices, ids } = await hexNotices(root, directory, name, entry.version);
      addNotices(files, outputPath, notices);
      inventory.push(
        `Hex ${name} ${entry.version}: ${ids.join(', ')} (${outputPath}/)\n  Source: https://hex.pm/packages/${name}/${entry.version}`
      );

      // LGPLv3 incorporates GPLv3. The published library contains its LGPL
      // notice but no separate copy of the GPLv3 text.
      if (ids.some((id) => /^(LGPL-3\.0)(?:-|$)/.test(id))) {
        const filename = `${name}-${entry.version}.tar`;
        const source = await lockedHexSource({
          name,
          version: entry.version,
          checksum: entry.checksum,
          env
        });
        inventory.push(
          `Exact Hex source: https://repo.hex.pm/tarballs/${filename}\n  SHA-256: ${entry.checksum}${source ? `\n  Local copy: source/${filename}` : ''}`
        );
        if (source) files.set(`source/${filename}`, source);

        files.set(
          `${outputPath}/GPL-3.0.txt`,
          await requiredText(join(root, 'licenses', 'GPL-3.0.txt'))
        );
      }
    }
  }
}

async function collectServer(root, files, inventory) {
  await collectMixDependencies(root, files, inventory);
  await collectRuntime(root, files, inventory);

  files.set(
    'notices/vendor/topbar-3.0.0.txt',
    await requiredText(join(root, 'licenses', 'topbar-3.0.0.txt'))
  );
  inventory.push('Vendored topbar 3.0.0: MIT (notices/vendor/topbar-3.0.0.txt)');
}

/**
 * Write the project license and third-party notices into a generated legal
 * directory. Return sorted relative paths so the offline precache can include
 * the same files. Builds use only installed dependencies and tracked notices.
 */
export async function writeLegalDirectory({ root, output, includeServer = false, metafile }) {
  root = resolve(root);
  output = resolve(output);

  const files = new Map([
    ['LICENSE.txt', await requiredText(join(root, 'LICENSE'))],
    ['THIRD_PARTY_NOTICES.txt', await requiredText(join(root, 'THIRD_PARTY_NOTICES.md'))]
  ]);
  const inventory = [];

  for (const name of ['barlowcondensed-OFL.txt', 'geist-OFL.txt']) {
    files.set('notices/fonts/' + name, await requiredText(join(root, 'priv/static/fonts', name)));
    inventory.push(`Font: SIL OFL 1.1 (notices/fonts/${name})`);
  }

  await collectNpm(root, files, inventory, metafile);
  if (includeServer) await collectServer(root, files, inventory);

  files.set('notices/INDEX.txt', inventory.sort().join('\n') + '\n');

  // Only replace this generator's notices. The caller owns legal/index.html.
  await rm(join(output, 'notices'), { recursive: true, force: true });
  await rm(join(output, 'source'), { recursive: true, force: true });
  for (const [path, value] of [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const destination = join(output, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, value);
  }

  return [...files.keys()].sort();
}
