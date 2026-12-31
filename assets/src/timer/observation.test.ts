import assert from 'node:assert/strict';
import { test } from 'node:test';
import vectors from '../../../test/fixtures/brew-observations.json';

import {
  extractionYield,
  importScaleTrace,
  parseMeasuredPours,
  parseObservation,
  parseScaleTrace
} from './observation';

const base = {
  started_at: '2026-12-31T00:00:00.000Z',
  elapsed_seconds: 115,
  actual_dose_g: '10.2',
  actual_water_g: '151.2',
  beverage_g: '129.4',
  actual_temp_c: '90',
  surface_clear_s: '112',
  beverage_at_s: '115',
  measured_pours: [
    { start_s: 0, duration_s: 4.2, grams: 20 },
    { start_s: 30, duration_s: 20, grams: 131.2, agitation: 'swirl' }
  ]
};

test('measured facts persist independently of the recipe and missing facts remain null', () => {
  const parsed = parseObservation(base);
  assert.equal(parsed.actual_dose_g, '10.2');
  assert.equal(parsed.actual_water_g, '151.2');
  assert.equal(parsed.tds_percent, null);
  assert.equal(extractionYield(parsed), null);
  assert.deepEqual(parsed.measured_pours, [
    { start_s: 0, duration_s: 4.2, grams: 20, agitation: null },
    { start_s: 30, duration_s: 20, grams: 131.2, agitation: 'swirl' }
  ]);
  assert.equal(extractionYield(parseObservation({ ...base, tds_percent: '1.5' })), '19.03');
});

test('measurement validator rejects inconsistent times, nonfinite data, overlapping pours and impossible extraction', () => {
  for (const fields of [
    { surface_clear_s: '49.999999' },
    { beverage_at_s: '49' },
    { actual_temp_c: '101' },
    {
      measured_pours: [
        { start_s: 0, duration_s: 8, grams: 20 },
        { start_s: 7, duration_s: 1, grams: 20 }
      ]
    },
    { measured_pours: [{ start_s: 0, duration_s: 8, grams: Infinity }] },
    { tds_percent: '99' }
  ]) {
    assert.throws(() => parseObservation({ ...base, ...fields }));
  }

  assert.throws(() => parseMeasuredPours([]));
});

test('CSV and JSON require explicit scale semantics and ordered timestamps', () => {
  const csv = 'time_s,grams\n0,-0.1\n1.5,10\n';
  const trace = importScaleTrace(csv, 'csv', 'scale_load');
  assert.deepEqual(trace, {
    kind: 'scale_load',
    samples: [
      { time_s: 0, grams: -0.1 },
      { time_s: 1.5, grams: 10 }
    ]
  });
  assert.throws(() => importScaleTrace(csv, 'csv', 'water_input'));
  assert.deepEqual(importScaleTrace(JSON.stringify(trace), 'json', 'scale_load'), trace);
  assert.throws(() => importScaleTrace(JSON.stringify(trace), 'json', 'beverage_output'));
  assert.throws(() => importScaleTrace('time_s,grams\n0,\n', 'csv', 'scale_load'));
  assert.throws(() =>
    parseScaleTrace({
      kind: 'scale_load',
      samples: [
        { time_s: 1, grams: 10 },
        { time_s: 1, grams: 12 }
      ]
    })
  );
});

test('shared fixture matrix agrees with the server observation contract', () => {
  for (const fixture of vectors.valid) {
    assert.doesNotThrow(
      () => parseObservation({ ...vectors.base, ...fixture.changes }),
      fixture.name
    );
  }
  for (const fixture of vectors.invalid) {
    assert.throws(() => parseObservation({ ...vectors.base, ...fixture.changes }), fixture.name);
  }
});

test('half-up rounding matches server Decimal at exact hundredth-percent boundary', () => {
  const observation = parseObservation({
    ...base,
    actual_dose_g: '8',
    beverage_g: '100.3',
    tds_percent: '1.2'
  });
  assert.equal(extractionYield(observation), '15.05');
});
