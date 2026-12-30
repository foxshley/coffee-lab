import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCatalog } from './catalog';

const empty = { beans: [], grinder: [], dripper: [], filter: [], server: [] };

test('the read-only catalog may be empty', () => {
  assert.deepEqual(parseCatalog(empty), empty);
});

test('presets retain server-provided names and optional grinder setting units', () => {
  const catalog = parseCatalog({
    ...empty,
    beans: ['Example coffee'],
    grinder: [{ model: 'Test grinder', unit: 'clicks' }]
  });

  assert.deepEqual(catalog.grinder, [{ model: 'Test grinder', unit: 'clicks' }]);
  assert.deepEqual(catalog.beans, ['Example coffee']);
  assert.throws(() => parseCatalog({ ...empty, grinder: [{ model: 1 }] }), /Invalid grinder/);
});
