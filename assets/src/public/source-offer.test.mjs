import assert from 'node:assert/strict';
import test from 'node:test';
import { sourceUrl } from '../../source-offer.mjs';

const SHA = 'a'.repeat(40);
const UPSTREAM = 'foxshley/coffee-lab';
const local = () => null;

test('official hosted builds link to their exact commit', () => {
  assert.equal(
    sourceUrl(
      '.',
      { RENDER: 'true', RENDER_GIT_REPO_SLUG: UPSTREAM, RENDER_GIT_COMMIT: SHA },
      local
    ),
    `https://github.com/${UPSTREAM}/tree/${SHA}`
  );
});

test('hosted forks must identify their corresponding source', () => {
  const env = { RENDER: 'true', RENDER_GIT_REPO_SLUG: 'other/fork', RENDER_GIT_COMMIT: SHA };
  assert.throws(() => sourceUrl('.', env, local), /COFFEE_LAB_SOURCE_URL/);
  assert.equal(
    sourceUrl('.', { ...env, COFFEE_LAB_SOURCE_URL: 'https://example.com/source.tar.gz' }, local),
    'https://example.com/source.tar.gz'
  );
});

test('development can omit a published source URL, distribution can require it', () => {
  assert.equal(sourceUrl('.', {}, local), null);
  assert.throws(() => sourceUrl('.', { COFFEE_LAB_REQUIRE_SOURCE: '1' }, local), /source/);
});

test('source URL cannot contain credentials, parameters, fragments or unsafe schemes', () => {
  for (const url of [
    'javascript:alert(1)',
    'http://example.com/source',
    'https://name:password@example.com/source',
    'https://example.com/source?token=secret',
    'https://example.com/source#fragment'
  ]) {
    assert.throws(() => sourceUrl('.', { COFFEE_LAB_SOURCE_URL: url }, local));
  }
});
