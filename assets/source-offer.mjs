import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const upstream = 'foxshley/coffee-lab';
const commitPattern = /^[a-f0-9]{40}$/;

function publicUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('COFFEE_LAB_SOURCE_URL must be a valid HTTPS URL.');
  }

  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error(
      'COFFEE_LAB_SOURCE_URL must be an HTTPS URL without credentials or parameters.'
    );
  }

  return url.href;
}

function upstreamCommit(slug, commit) {
  return slug === upstream && commitPattern.test(commit ?? '')
    ? `https://github.com/${upstream}/tree/${commit}`
    : null;
}

/** Only advertise a local commit when the checkout matches a known published ref. */
function publishedCheckout(root) {
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim();

  try {
    const origin = git('remote', 'get-url', 'origin');
    if (
      ![
        'https://github.com/foxshley/coffee-lab.git',
        'git@github.com:foxshley/coffee-lab.git'
      ].includes(origin)
    ) {
      return null;
    }

    if (git('status', '--porcelain')) return null;

    const commit = git('rev-parse', 'HEAD');
    const refs = git(
      'for-each-ref',
      '--contains',
      commit,
      '--format=%(refname)',
      'refs/remotes/origin'
    );
    return refs ? upstreamCommit(upstream, commit) : null;
  } catch {
    return null;
  }
}

/** Hosted forks supply their own corresponding-source URL, not the upstream branch. */
export function sourceUrl(root, env = process.env, local = publishedCheckout) {
  if (env.COFFEE_LAB_SOURCE_URL) return publicUrl(env.COFFEE_LAB_SOURCE_URL);

  const hosted = upstreamCommit(env.RENDER_GIT_REPO_SLUG, env.RENDER_GIT_COMMIT);
  if (hosted) return hosted;

  // A Render build must not silently advertise the wrong source.
  if (env.RENDER === 'true' || env.RENDER_GIT_COMMIT || env.RENDER_GIT_REPO_SLUG) {
    throw new Error('Set COFFEE_LAB_SOURCE_URL for a hosted fork or an unidentified Render build.');
  }

  const ci = upstreamCommit(env.GITHUB_REPOSITORY, env.GITHUB_SHA);
  const url = ci ?? local(root);

  if (!url && env.COFFEE_LAB_REQUIRE_SOURCE === '1') {
    throw new Error('Set COFFEE_LAB_SOURCE_URL to this build’s corresponding source.');
  }

  return url;
}

function escapeHtml(text) {
  return text.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );
}

export async function writeSourceOffer({ root, output, notices, env = process.env }) {
  const { version } = JSON.parse(await readFile(resolve(root, 'assets/package.json'), 'utf8'));
  const url = sourceUrl(root, env);
  const offer = url
    ? `<p><a href="${escapeHtml(url)}">Get the corresponding source code</a></p>`
    : '<p>This local build has no published source URL. Before distributing or hosting a modified build for other users, set COFFEE_LAB_SOURCE_URL to its corresponding source.</p>';
  const files = notices
    .filter((file) => file.startsWith('notices/') || file.startsWith('source/'))
    .map(
      (file) =>
        `<li><a href="${escapeHtml(file)}">${escapeHtml(file.replace(/^notices\//, ''))}</a></li>`
    )
    .join('\n');

  const document = (title, contents) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Coffee Lab</title>
  <style>
    body { color-scheme: dark; background: #151515; color: #eee; font: 16px/1.6 system-ui, sans-serif; }
    main { max-width: 42rem; margin: 3rem auto; padding: 0 1rem; }
    a { color: #eee; text-underline-offset: .2em; overflow-wrap: anywhere; }
    h1, h2 { line-height: 1.2; }
  </style>
</head>
<body>
  <main>
    ${contents}
  </main>
</body>
</html>
`;
  const legal = document(
    'Source code &amp; license',
    `
    <h1>Source code &amp; license</h1>
    <p>Coffee Lab · Version ${escapeHtml(version)}</p>
    <p>Copyright © 2026 Coffee Lab contributors.</p>
    <p>Coffee Lab is free software under the GNU Affero General Public License, version 3. You can use, modify and redistribute it under the license terms. It is provided without warranty.</p>
    ${offer}
    <p><a href="LICENSE.txt">GNU AGPLv3 license</a></p>
    <h2>Third-party software and assets</h2>
    <p><a href="THIRD_PARTY_NOTICES.txt">Third-party notices</a></p>
    <ul>${files}</ul>
    `
  );
  const about = document(
    'About Coffee Lab',
    `<h1>About Coffee Lab</h1>
    <p>Version ${escapeHtml(version)}</p>
    <p>A coffee recipe notebook and brewing simulation studio.</p>
    <h2>Source code &amp; license</h2>
    <p>Coffee Lab is licensed under AGPLv3.</p>
    ${offer}
    <p><a href="index.html">License and third-party notices</a></p>`
  );
  await writeFile(resolve(output, 'index.html'), legal, 'utf8');
  await writeFile(resolve(output, 'about.html'), about, 'utf8');
}
