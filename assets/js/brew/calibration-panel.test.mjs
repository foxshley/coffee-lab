import assert from 'node:assert/strict';
import { test } from 'node:test';

import { comparisonLines, compareMeasuredBrew, parseMeasuredBrew } from './calibration-panel.mjs';
import { createWaterSimulation } from './physics.mjs';

function measurements() {
  return {
    dose: '8',
    pours: [
      { start: '0', duration: '5', mass: '20', agitation: '' },
      { start: '20', duration: '10', mass: '45', agitation: 'swirl' }
    ],
    surfaceClear: '150',
    beverage: '48',
    beverageAt: '155'
  };
}

const recipe = () => ({
  coffee_g: 6,
  water_g: 90,
  temp_c: 87,
  equipment: { dripper: { model: 'UD71' } },
  pours: [{ start_s: 0, grams: 90, duration_s: 30 }]
});

test('zero start is an explicit measurement, while missing values cannot become zero', () => {
  const values = measurements();
  const { coffee_g, observations } = parseMeasuredBrew(values);

  assert.equal(coffee_g, 8);
  assert.deepEqual(observations.pours, [
    { start_s: 0, duration_s: 5, grams: 20, agitation: null },
    { start_s: 20, duration_s: 10, grams: 45, agitation: 'swirl' }
  ]);
  assert.equal(observations.beverage_g, 48);

  values.pours[0].start = '';

  assert.throws(() => parseMeasuredBrew(values), /Pour 1 start/);

  values.pours[0].start = '0';
  values.dose = '';

  assert.throws(() => parseMeasuredBrew(values), /Actual coffee dose/);
});

test('rejects incomplete outcomes and incomplete or invalid actual schedules', () => {
  const values = measurements();
  values.beverageAt = '';

  assert.throws(() => parseMeasuredBrew(values), /both beverage mass/);

  values.beverage = '';
  values.surfaceClear = '';

  assert.throws(() => parseMeasuredBrew(values), /observed outcome/);

  values.surfaceClear = '150';
  values.pours[0].duration = '0';

  assert.throws(() => parseMeasuredBrew(values), /Pour 1 duration/);

  values.pours[0].duration = '5';
  values.pours[1].start = '3';

  assert.throws(() => compareMeasuredBrew(recipe(), {}, values), /ordered and non-overlapping/);
});

test('actual dose, poured mass, schedule and explicit assumptions drive the comparison only', () => {
  const draft = recipe();
  const overrides = { drain_conductance_g_s_per_cm: 1.1 };
  const original = structuredClone({ draft, overrides });
  const values = measurements();
  const { coffee_g, observations } = parseMeasuredBrew(values);
  const expected = createWaterSimulation(
    { ...draft, coffee_g, water_g: 65, pours: observations.pours },
    overrides
  );
  const report = compareMeasuredBrew(draft, overrides, values);

  assert.equal(report.measured_water_g, 65);
  assert.equal(report.target_water_g, 90);
  assert.equal(report.beverage_g.modeled, expected.sampleObservation(155).drained_g);
  assert.deepEqual({ draft, overrides }, original);
});

test('comparison lines name units, signed residual and water-only approximate beverage mass', () => {
  const report = {
    measured_water_g: 65,
    target_water_g: 90,
    surface_clear_s: { observed: 150, modeled: 160, residual: 10 },
    beverage_g: { observed: 48, modeled: 40, residual: -8, at_s: 155 }
  };
  const lines = comparisonLines(report);

  assert.match(lines[0], /65 g.*90 g/);
  assert.match(lines[1], /observed 150 s.*modeled 160 s.*modeled − observed \+10 s/);
  assert.match(
    lines[2],
    /155 s.*observed beverage 48 g.*modeled drained water 40 g.*approximate modeled − observed -8 g/
  );

  report.surface_clear_s = {
    observed: 150,
    modeled: null,
    residual: null,
    reason: 'model_tail_cap'
  };

  assert.match(comparisonLines(report)[1], /unavailable \(model tail cap reached\)/);
});
