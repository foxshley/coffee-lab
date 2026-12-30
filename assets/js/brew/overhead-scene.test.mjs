import assert from 'node:assert/strict';
import test from 'node:test';
import { overheadGeometry, overheadLayout } from './overhead-scene.mjs';
import { dripperFillLevels, visualEquipment } from './equipment-visuals.mjs';

test('2D bed and water footprint use the same physical display geometry as 3D', () => {
  for (const name of [
    'Hario V60',
    'Origami ReWork',
    'UD71',
    'Timemore Crystal Eye',
    'CAFEC Deep 27'
  ]) {
    const state = {
      equipment: { dripper: { model: name } },
      coffeeG: 15,
      pooledG: 5,
      retainedFraction: 0.65,
      bloom: 0.25
    };
    const overhead = overheadGeometry(state);
    const expected = dripperFillLevels(visualEquipment(state.equipment), state);

    assert.equal(overhead.bedRadius, expected.bedRadius);
    assert.equal(overhead.surfaceRadius, expected.surfaceRadius);
    assert.equal(overhead.wet, expected.wet);
    assert.ok(overhead.surfaceRadius >= overhead.bedRadius);
    assert.ok(overhead.rimRadius > overhead.surfaceRadius);
  }
});

test('visually empty pools remain dry and capacity warnings stay explicit', () => {
  const equipment = { dripper: { model: 'Hario V60' }, server: { model: 'Glass beaker' } };

  assert.equal(overheadGeometry({ equipment, coffeeG: 15, pooledG: 0 }).wet, false);
  assert.equal(overheadGeometry({ equipment, coffeeG: 15, pooledG: 5000 }).displayCapped, true);
  assert.equal(overheadGeometry({ equipment, coffeeG: 15, drainedG: 400 }).displayCapped, true);
});

test('the whole overhead vessel fits on mobile and desktop, including its handle', () => {
  for (const [width, top, bottom] of [
    [320, 110, 550],
    [390, 112, 596],
    [1280, 110, 700]
  ]) {
    const rim = 1.1;
    const { x, y, scale } = overheadLayout(width, top, bottom, rim, true);

    assert.ok(x - rim * scale >= 0);
    assert.ok(x + rim * 1.55 * scale <= width);
    assert.ok(y - rim * scale >= top);
    assert.ok(y + rim * scale <= bottom);
  }
});
