import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { beanOptions, equipmentOptions } from './catalog';
import {
  equipmentAssumptions,
  filterCompatibility,
  grinderSettingUnit,
  knownPreset,
  recommendedFilters
} from './equipment';
import { parseRecipe } from './recipe-codec';
import { editableRecipe, validateDraft } from '../state/editor';

const baseline = parseRecipe(
  JSON.parse(
    readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url), 'utf8')
  )
);

test('canonical choices have stable IDs and catalog names do not duplicate them', () => {
  const options = equipmentOptions('grinder', [
    { model: 'timemore s5 pro', unit: 'incorrect' },
    { model: 'My grinder', unit: 'clicks' },
    { model: 'MY GRINDER' }
  ]);

  assert.deepEqual(options, [
    { id: 'grinder:s5-pro', model: 'Timemore S5 Pro', unit: 'S5 Pro dial' },
    { id: 'catalog:grinder:my%20grinder', model: 'My grinder', unit: 'clicks' }
  ]);
  assert.equal(knownPreset('dripper', 'Hario V60')?.id, 'dripper:v60');
  assert.equal(knownPreset('dripper', 'My custom V60'), undefined);
  assert.equal(equipmentAssumptions({ dripper: { model: 'My custom V60' } }).dripper, 'Hario V60');
  assert.deepEqual(
    beanOptions([' Ethiopia ', 'ethiopia', 'Kopi Tilu']).map(({ model }) => model),
    ['Ethiopia', 'Kopi Tilu']
  );
});

test('Origami accepts wave and cone suggestions, and known mismatches are explicit', () => {
  const origami = recommendedFilters('Origami ReWork');
  assert.ok(origami.includes('Wave 155 paper'));
  assert.ok(origami.includes('Hario V60 paper'));
  assert.equal(filterCompatibility('Origami ReWork', 'CAFEC Deep 27 paper'), 'different-shape');
  assert.equal(filterCompatibility('Hario V60', 'Wave 155 paper'), 'different-shape');
  assert.equal(filterCompatibility('Hario V60', 'my custom paper'), 'unknown');
  assert.equal(filterCompatibility('a custom dripper', 'Wave 155 paper'), 'unknown');
});

test('the known grinder unit is inferred only for a recorded setting', () => {
  const draft = editableRecipe(baseline);
  draft.grindUnit = '';
  assert.equal(grinderSettingUnit(draft.grinder, ''), 'S5 Pro dial');
  assert.deepEqual(validateDraft(draft, baseline).equipment.grinder, {
    model: 'Timemore S5 Pro',
    setting: 6,
    unit: 'S5 Pro dial'
  });

  draft.grindSetting = '';
  assert.deepEqual(validateDraft(draft, baseline).equipment.grinder, {
    model: 'Timemore S5 Pro',
    setting: null,
    unit: null
  });
});

test('legacy names and explicitly conflicting grind units survive validation', () => {
  const recipe = structuredClone(baseline);
  recipe.equipment.grinder = { model: 'timemore s5 pro', setting: 3.5, unit: 'recorded clicks' };
  recipe.equipment.dripper.model = 'Legacy Hario V60 variant';
  recipe.equipment.filter = { model: ' Hand-cut cone ' };
  recipe.equipment.server = { model: ' Studio carafe ' };
  assert.deepEqual(validateDraft(editableRecipe(recipe), recipe).equipment, recipe.equipment);
});

test('custom grinder settings require a recording unit and reject invalid numeric formats', () => {
  const draft = editableRecipe(baseline);
  draft.grinder = 'Custom grinder';
  draft.grindUnit = '';
  assert.throws(() => validateDraft(draft, baseline), /Enter the unit/);

  draft.grindUnit = 'clicks';
  draft.grindSetting = '0x10';
  assert.throws(() => validateDraft(draft, baseline), /numeric grind setting/);

  draft.grindSetting = '13.25';
  assert.deepEqual(validateDraft(draft, baseline).equipment.grinder, {
    model: 'Custom grinder',
    setting: 13.25,
    unit: 'clicks'
  });

  draft.grindSetting = '';
  assert.equal(validateDraft(draft, baseline).equipment.grinder?.unit, null);
  draft.grinder = '';
  assert.throws(() => validateDraft(draft, baseline), /Choose a grinder/);
});
