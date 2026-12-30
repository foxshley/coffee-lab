import assert from 'node:assert/strict';
import test from 'node:test';
import {
  levelForVolume,
  radiusAt,
  serverLiquidLevel,
  visualEquipment,
  volumeBetween
} from './equipment-visuals.mjs';

test('selects named visual brewer families and keeps unknown models usable', () => {
  const families = [
    ['Sinloy UD-71', 'ud71'],
    ['Hario v60 Ceramic', 'v60'],
    ['Origami ReWork', 'origami'],
    ['TIMEMORE Crystal Eye', 'crystalEye'],
    ['CAFEC DEEP 27', 'deep27'],
    ['Custom', 'generic']
  ];
  for (const [model, id] of families)
    assert.equal(visualEquipment({ dripper: { model } }).dripper.id, id);

  assert.equal(visualEquipment(undefined).dripper.id, 'ud71');
  assert.equal(visualEquipment(undefined).server.id, 'carafe');
  assert.equal(visualEquipment({ server: { model: 'Glass Beaker' } }).server.id, 'beaker');
  assert.equal(visualEquipment({ server: { model: 'Ceramic server' } }).server.id, 'ceramic');
  assert.equal(visualEquipment({ server: { model: 'Unknown/custom' } }).server.id, 'carafe');
  assert.equal(
    visualEquipment({ dripper: { model: 'Origami' }, filter: { model: 'CAFEC cone' } }).pleats,
    0
  );
  assert.equal(
    visualEquipment({ dripper: { model: 'Origami' }, filter: { model: 'Kalita 155' } }).pleats,
    20
  );
});

test('liquid height follows vessel volume, not a linearly scaled carafe', () => {
  const cone = [
    [0, 0],
    [2, 2]
  ];

  assert.equal(radiusAt(cone, 1), 1);
  assert.ok(Math.abs(volumeBetween(cone, 0, 2) - (8 * Math.PI) / 3) < 0.00001);
  assert.ok(Math.abs(levelForVolume(cone, 0, 2, Math.PI / 3) - 1) < 0.0001);

  const selected = ['Glass carafe', 'Glass beaker', 'Ceramic server'].map(
    (model) => visualEquipment({ server: { model } }).server
  );

  assert.equal(new Set(selected.map((profile) => serverLiquidLevel(profile, 75))).size, 3);

  for (const profile of selected) {
    assert.equal(serverLiquidLevel(profile, 0), profile.bottomY);
    assert.ok(serverLiquidLevel(profile, 75) > profile.bottomY);
    assert.ok(serverLiquidLevel(profile, 150) > serverLiquidLevel(profile, 75));
    assert.equal(serverLiquidLevel(profile, 10000), profile.fullY);
  }
});
