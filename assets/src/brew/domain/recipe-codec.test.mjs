import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { parseRecipe } from './recipe-codec.ts';

const baseline = () =>
  JSON.parse(readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url)));

test('the original reference and server-versioned records keep their exact wire shape', () => {
  const original = baseline();

  assert.deepEqual(parseRecipe(original), original);

  const serverRecord = { ...original, schema_version: 1, notes: 'Keep this metadata' };
  assert.deepEqual(parseRecipe(serverRecord), serverRecord);

  const savedSnapshot = {
    version: 'water-balance-v2',
    overrides: { retention_g_per_g: 0, assumed_pour_rate_g_s: 5 }
  };

  serverRecord.simulation_snapshot = savedSnapshot;
  assert.deepEqual(parseRecipe(serverRecord), serverRecord);
});

test('nullable equipment and omitted optional fields remain distinct', () => {
  const publicRecipe = {
    schema_version: 1,
    recipe_slug: 'public-pour-over',
    revision: 1,
    title: 'Everyday V60',
    coffee_g: 12,
    water_g: 200,
    temp_c: 92,
    equipment: {
      grinder: null,
      dripper: { model: 'Hario V60' },
      filter: { model: 'Hario V60 paper' },
      server: { model: 'Glass carafe' }
    },
    bean: null,
    target_drawdown_s: null,
    pours: [
      { start_s: 0, grams: 35, duration_s: 12, rate_g_s: null, agitation: 'none' },
      { start_s: 40, grams: 80, duration_s: 27, rate_g_s: null, agitation: 'none' },
      { start_s: 80, grams: 85, duration_s: 29, rate_g_s: null, agitation: 'none' }
    ]
  };

  assert.deepEqual(parseRecipe(publicRecipe), publicRecipe);

  const minimal = {
    ...publicRecipe,
    equipment: { dripper: { model: 'Hario V60' } },
    pours: [{ start_s: 0, grams: 200 }]
  };
  delete minimal.bean;
  delete minimal.target_drawdown_s;

  assert.deepEqual(parseRecipe(minimal), minimal);
});

test('server-compatible compact decimal inputs normalize without changing unknown timings', () => {
  const recipe = baseline();
  recipe.coffee_g = '6.00000000';
  recipe.water_g = '+90.000';
  recipe.temp_c = '87';
  recipe.equipment.grinder.setting = '6.0';
  recipe.pours[0].grams = '18.000';

  assert.deepEqual(parseRecipe(recipe), baseline());

  recipe.pours[1].start_s = 1;
  const decoded = parseRecipe(recipe);

  assert.equal(decoded.pours[1].start_s, 1);
  assert.equal(decoded.pours[0].duration_s, null);
  assert.equal(decoded.pours[0].rate_g_s, null);
});

test('invalid structural shapes and unsupported recipe identities are rejected', () => {
  const variants = [
    [null, /expected an object/],
    [[baseline()], /expected an object/],
    [{ ...baseline(), revision: 0 }, /revision/],
    [{ ...baseline(), recipe_slug: 'V60\n' }, /recipe_slug/],
    [{ ...baseline(), schema_version: 2 }, /schema_version/],
    [{ ...baseline(), title: '  ' }, /title/],
    [{ ...baseline(), equipment: null }, /equipment/],
    [{ ...baseline(), equipment: {} }, /dripper/],
    [{ ...baseline(), pours: [] }, /pours/]
  ];

  for (const [recipe, message] of variants) {
    assert.throws(() => parseRecipe(recipe), message);
  }
});

test('malformed numbers, incomplete saved grinder measurements and invalid drawdown are rejected', () => {
  for (const value of [true, '', 'NaN', Infinity, '-1', '6.0000000000000001', '6\n', '6e0', 1001]) {
    assert.throws(() => parseRecipe({ ...baseline(), coffee_g: value }), /coffee_g/);
  }

  const recipe = baseline();
  recipe.equipment.grinder.unit = null;
  assert.throws(() => parseRecipe(recipe), /setting and unit/);

  recipe.equipment.grinder.unit = 'S5 Pro dial';
  recipe.target_drawdown_s = { min: 180, max: 60 };
  assert.throws(() => parseRecipe(recipe), /ascending bounds/);

  recipe.target_drawdown_s = { min: 60, max: '180' };
  assert.throws(() => parseRecipe(recipe), /integer/);
});

test('saved schedule and simulation snapshot validation mirror the numeric domain rules', () => {
  const recipe = baseline();
  recipe.pours[0].agitation = 'unknown';
  assert.throws(() => parseRecipe(recipe), /agitation/);

  recipe.pours[0].agitation = 'minimal';
  recipe.pours[0].grams = 19;
  assert.throws(() => parseRecipe(recipe), /water target/);

  recipe.pours[0].grams = 18;
  recipe.pours[0].duration_s = 31;
  assert.throws(() => parseRecipe(recipe), /overlaps/);

  recipe.pours[0].duration_s = null;
  recipe.simulation_snapshot = {
    version: 'water-balance-v2',
    overrides: { assumed_pour_rate_g_s: '3' }
  };
  assert.throws(() => parseRecipe(recipe), /bounded numeric/);

  recipe.simulation_snapshot.overrides = { assumed_pour_rate_g_s: 100 };
  assert.throws(() => parseRecipe(recipe), /range/);

  recipe.simulation_snapshot.overrides = { unsupported_parameter: 1 };
  assert.throws(() => parseRecipe(recipe), /Unrecognized/);

  recipe.simulation_snapshot.version = 'unsupported';
  assert.throws(() => parseRecipe(recipe), /unsupported water-model/);
});
