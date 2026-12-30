import test from 'node:test';
import assert from 'node:assert/strict';
import { exactMassTotal, quantity, validateSchedule } from './validation.ts';

test('wire quantities enforce micro precision and shared editor bounds', () => {
  assert.equal(quantity(1000, 'coffee_g'), 1000000000n);
  assert.equal(quantity(5000, 'water_g'), 5000000000n);
  assert.throws(() => quantity(5000.000001, 'water_g'), /between/);
  assert.throws(() => quantity(0.0000001, 'coffee_g'), /six decimal/);
  assert.equal(exactMassTotal([{ grams: 0.1 }, { grams: 0.2 }], 0.3), true);
  assert.equal(exactMassTotal([{ grams: 0.1 }, { grams: 0.200001 }], 0.3), false);
  assert.equal(
    exactMassTotal([{ grams: 18.08 }, { grams: 36.16 }, { grams: 36.160001 }], 90.400001),
    true
  );
});

test('exact cross products check the timing boundary and matched rates', () => {
  validateSchedule([{ start_s: 3600, grams: 5000, duration_s: 3600 }]);
  validateSchedule([
    { start_s: 0, grams: 0.3, rate_g_s: 3 },
    { start_s: 0.1, grams: 1 }
  ]);

  assert.throws(
    () =>
      validateSchedule([
        { start_s: 0, grams: 0.300001, rate_g_s: 3 },
        { start_s: 0.1, grams: 1 }
      ]),
    /overlaps/
  );
  assert.throws(() => validateSchedule([{ start_s: 3600, grams: 5000, rate_g_s: 1 }]), /7200/);
  assert.throws(
    () => validateSchedule([{ start_s: 0, grams: 1, duration_s: 1, rate_g_s: 1.100001 }]),
    /do not match/
  );
});
