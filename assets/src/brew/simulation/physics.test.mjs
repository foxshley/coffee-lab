import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createWaterSimulation } from './physics.ts';

const ud71 = JSON.parse(
  readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url))
);
const model = createWaterSimulation(ud71);
const near = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a - b) < epsilon, `${a} != ${b}`);

function onePour(attrs = {}) {
  return {
    coffee_g: 6,
    water_g: 10,
    pours: [{ start_s: 0, grams: 10, duration_s: 5, ...attrs }]
  };
}

test('UD71 fixture preserves the recipe and preserves known timing', () => {
  const source = structuredClone(ud71);
  createWaterSimulation(ud71);

  assert.deepEqual(ud71, source);
  assert.deepEqual(
    model.pours.map((p) => [p.start_s, p.grams]),
    [
      [0, 18],
      [30, 36],
      [60, 36]
    ]
  );
  assert.ok(model.pours.every((p) => p.assumed_rate && p.rate_g_s === 3));
  assert.deepEqual(
    ud71.pours.map((p) => p.duration_s),
    [null, null, null]
  );
  assert.deepEqual(
    ud71.pours.map((p) => p.rate_g_s),
    [null, null, null]
  );

  near(model.sample(1).poured_g, 3);
  near(model.sample(30).poured_g, 18);
  near(model.sample(60).poured_g, 54);
  near(model.sample(72).poured_g, 90);

  assert.equal(model.sample(29.99).pour_rate_g_s, 0);
  assert.equal(model.sample(30).pour_rate_g_s, 3);
  assert.equal(model.overlapping_pours, false);
});

test('nonnegative pools conserve water at arbitrary seeks and step boundaries', () => {
  let lastMass = 0;
  let lastDrained = 0;

  for (let i = 0; i <= 811; i++) {
    const time = (model.duration_s * i) / 811;
    const { pooled_g, poured_g, retained_g, drained_g, head_cm, drain_rate_g_s } =
      model.sample(time);

    for (const value of [pooled_g, poured_g, retained_g, drained_g, head_cm, drain_rate_g_s]) {
      assert.ok(Number.isFinite(value) && value >= 0);
    }

    assert.ok(poured_g + 1e-8 >= lastMass);
    assert.ok(drained_g + 1e-8 >= lastDrained);
    assert.ok(retained_g <= 12 + 1e-8);
    assert.ok(poured_g <= 90 + 1e-8);

    near(pooled_g + retained_g + drained_g, poured_g);
    lastMass = poured_g;
    lastDrained = drained_g;
  }
});

test('partial pours first fill retention; no water appears before the scheduled pour', () => {
  const sim = createWaterSimulation(onePour({ start_s: 20 }));
  const at19 = sim.sample(19);

  assert.equal(at19.poured_g, 0);
  assert.equal(at19.pour_rate_g_s, 0);

  const at22 = sim.sample(22);
  near(at22.poured_g, 4);
  near(at22.retained_g, 4);

  assert.equal(at22.drained_g, 0);
  assert.equal(at22.pooled_g, 0);
  assert.equal(sim.duration_s, 25);
});

test('uses explicit rate or duration without replacing the record with an assumption', () => {
  const rate = createWaterSimulation(onePour({ duration_s: null, rate_g_s: 4 }));
  near(rate.pours[0].duration_s, 2.5);

  assert.equal(rate.pours[0].assumed_rate, false);

  const rounded = createWaterSimulation(onePour({ duration_s: 3, rate_g_s: 3.33 }));
  near(rounded.pours[0].duration_s, 3);
  near(rounded.pours[0].rate_g_s, 10 / 3);
  near(rounded.sample(3).poured_g, 10);

  assert.throws(
    () => createWaterSimulation(onePour({ duration_s: 3, rate_g_s: 2 })),
    /do not match/
  );
});

test('concurrent modeled pours are flagged and add exact inflow on each segment', () => {
  const sim = createWaterSimulation({
    coffee_g: 6,
    water_g: 18,
    pours: [
      { start_s: 0, grams: 10, duration_s: 5 },
      { start_s: 2, grams: 8, rate_g_s: 2 }
    ]
  });

  assert.equal(sim.overlapping_pours, true);
  assert.deepEqual(sim.sample(3).active_pour_indexes, [0, 1]);
  assert.equal(sim.sample(3).pour_rate_g_s, 4);

  near(sim.sample(3).poured_g, 8);
  near(sim.sample(5).poured_g, 16);
  near(sim.sample(6).poured_g, 18);
});

test('head-dependent flow follows the coefficient and drains more with less resistance', () => {
  const slow = createWaterSimulation(onePour(), {
    retention_g_per_g: 0,
    drain_conductance_g_s_per_cm: 1
  });
  const fast = createWaterSimulation(onePour(), {
    retention_g_per_g: 0,
    drain_conductance_g_s_per_cm: 2
  });
  const s5 = slow.sample(5);
  const f5 = fast.sample(5);
  near(s5.poured_g, f5.poured_g);
  near(s5.drain_rate_g_s, s5.head_cm);
  near(f5.drain_rate_g_s, 2 * f5.head_cm);

  assert.ok(s5.pooled_g > f5.pooled_g);
  assert.ok(s5.drained_g < f5.drained_g);

  near(slow.sample(10).pooled_g, s5.pooled_g * Math.exp(-5 / 30));
});

test('seeking is repeatable and endpoints clamp without claiming the last drip', () => {
  const first = model.sample(67.4321);
  model.sample(81);

  const reread = model.sample(67.4321);

  assert.deepEqual(reread, first);
  assert.deepEqual(first, createWaterSimulation(structuredClone(ud71)).sample(67.4321));
  assert.deepEqual(model.sample(-10), model.sample(0));
  assert.equal(model.end_reason, 'surface_clear');
  assert.deepEqual(model.sample(10000), model.sample(model.duration_s));

  near(model.sample(model.duration_s).pooled_g, model.parameters.surface_clear_g);

  assert.ok(model.sample(model.duration_s).drain_rate_g_s > 0);

  const blocked = createWaterSimulation(onePour(), {
    max_tail_s: 12,
    retention_g_per_g: 0,
    drain_conductance_g_s_per_cm: 0
  });

  assert.equal(blocked.end_reason, 'tail_cap');
  assert.equal(blocked.duration_s, 17);

  near(blocked.sample(17).pooled_g, 10);

  assert.equal(blocked.sample(17).drained_g, 0);
});

test('rejects invalid schedules and parameters explicitly', () => {
  assert.throws(() => createWaterSimulation(onePour({ grams: 4 })), /sum of pour grams/);
  assert.throws(() => createWaterSimulation(onePour({ start_s: -1 })), /start_s/);
  assert.throws(() => createWaterSimulation(onePour({ duration_s: 0 })), /duration_s/);
  assert.throws(() => createWaterSimulation(onePour({ start_s: 7200 })), /schedule limit/);
  assert.throws(
    () => createWaterSimulation(onePour(), { water_density_g_cm3: 0 }),
    /water_density/
  );
  assert.throws(() => createWaterSimulation(onePour(), { max_tail_s: 1801 }), /max_tail/);
  assert.throws(() => createWaterSimulation(onePour(), { TDS: 1 }), /Unrecognized/);
  assert.throws(() => model.sample(NaN), /time must be finite/);
});

test('rejects unrepresentable rates and records representable interval width', () => {
  assert.throws(
    () =>
      createWaterSimulation({
        coffee_g: 6,
        water_g: 90,
        pours: [{ start_s: 0, grams: 90, duration_s: 1e-307 }]
      }),
    /resolved rate/
  );
  assert.throws(
    () =>
      createWaterSimulation({
        coffee_g: 6,
        water_g: 20,
        pours: [
          { start_s: 0, grams: 10, duration_s: 1e-307 },
          { start_s: 0, grams: 10, duration_s: 1e-307 }
        ]
      }),
    /combined interval inflow/
  );
  assert.throws(
    () => createWaterSimulation(onePour({ start_s: 1, duration_s: Number.MIN_VALUE })),
    /time axis/
  );

  const sim = createWaterSimulation(onePour({ start_s: 1, duration_s: 3e-16 }));
  near(sim.sample(sim.pours[0].end_s).poured_g, 10);

  assert.equal(sim.pours[0].duration_s, sim.pours[0].end_s - 1);
  assert.throws(
    () =>
      createWaterSimulation(onePour(), {
        effective_area_cm2: 1e308,
        drain_conductance_g_s_per_cm: Number.MIN_VALUE
      }),
    /range|underflows/
  );
});

test('bounded assumptions affect only water-model quantities and preserve total mass', () => {
  const base = createWaterSimulation(ud71);
  const biggerArea = createWaterSimulation(ud71, { effective_area_cm2: 60 });
  const higherRetention = createWaterSimulation(ud71, { retention_g_per_g: 3 });
  const fasterPour = createWaterSimulation(ud71, { assumed_pour_rate_g_s: 6 });

  assert.ok(biggerArea.sample(72).drained_g < base.sample(72).drained_g);
  assert.ok(biggerArea.duration_s > base.duration_s);
  assert.ok(higherRetention.sample(72).retained_g > base.sample(72).retained_g);
  assert.ok(fasterPour.pours[0].duration_s < base.pours[0].duration_s);

  for (const sim of [biggerArea, higherRetention, fasterPour]) {
    for (const fraction of [0, 0.3, 0.6, 0.9, 1]) {
      const frame = sim.sample(fraction * sim.duration_s);
      near(frame.retained_g + frame.pooled_g + frame.drained_g, frame.poured_g);
    }
  }

  assert.throws(() => createWaterSimulation(ud71, { assumed_pour_rate_g_s: 0.05 }), /range/);
  assert.throws(() => createWaterSimulation(ud71, { retention_g_per_g: 6 }), /range/);
  assert.throws(() => createWaterSimulation(ud71, { effective_area_cm2: 301 }), /range/);
  assert.throws(() => createWaterSimulation(ud71, { drain_conductance_g_s_per_cm: 31 }), /range/);

  const swirled = structuredClone(ud71);
  swirled.pours[0].agitation = 'swirl';

  const visualOnly = createWaterSimulation(swirled);

  assert.deepEqual(base.sample(72), visualOnly.sample(72));
});

test('observation time extends hydraulic evaluation without changing replay clamping', () => {
  const time = model.duration_s + 30;
  const observed = model.sampleObservation(time);
  const replay = model.sample(time);

  assert.equal(observed.time_s, time);
  assert.equal(replay.time_s, model.duration_s);
  assert.ok(observed.drained_g > replay.drained_g);

  near(observed.retained_g + observed.pooled_g + observed.drained_g, observed.poured_g);
});

test('each hydraulic input changes modeled flow, not the fact snapshot', () => {
  const sample = (recipe) => createWaterSimulation(recipe).sample(72);
  const base = sample(ud71);
  const cooler = sample({ ...ud71, temp_c: 75 });
  const deeper = sample({ ...ud71, coffee_g: 10 });
  const v60 = sample({
    ...ud71,
    equipment: { ...ud71.equipment, dripper: { model: 'Hario V60' } }
  });
  const denserPaper = sample({
    ...ud71,
    equipment: { ...ud71.equipment, filter: { model: 'CAFEC T-92' } }
  });

  assert.ok(cooler.drain_rate_g_s !== base.drain_rate_g_s && cooler.drained_g < base.drained_g);
  assert.ok(deeper.pooled_g > base.pooled_g);
  assert.notDeepEqual(v60, base);
  assert.deepEqual(
    sample({ ...ud71, equipment: { ...ud71.equipment, dripper: { model: 'Hario V60 02' } } }),
    v60
  );
  assert.ok(denserPaper.drained_g < base.drained_g);

  for (const overrides of [
    { particle_diameter_um: 300 },
    { bed_resistance_scale: 2 },
    { filter_resistance_scale: 2 },
    { dripper_resistance_scale: 2 }
  ])
    assert.ok(createWaterSimulation(ud71, overrides).sample(72).drained_g < base.drained_g);

  assert.throws(() => sample({ ...ud71, temp_c: 101 }), /temperature/);
  assert.throws(() => createWaterSimulation(ud71, { particle_diameter_um: Infinity }), /range/);
});

test('server and grinder dial do not change flow; only supported visual hardware is assumed', () => {
  const recreated = createWaterSimulation({
    ...ud71,
    equipment: {
      ...ud71.equipment,
      server: { model: 'Ceramic server' },
      grinder: { ...ud71.equipment.grinder, setting: 5 }
    }
  });

  assert.deepEqual(recreated.sample(72), model.sample(72));
  assert.equal(recreated.duration_s, model.duration_s);

  const custom = createWaterSimulation({
    ...ud71,
    equipment: { dripper: { model: 'Experimental prototype' }, filter: { model: 'Unknown' } }
  });

  assert.deepEqual(custom.sample(72), model.sample(72));
  assert.equal(custom.hydraulics.profile.dripper, null);
  assert.equal(custom.hydraulics.profile.filter, null);
});

test('bounded agitation affects an active interval only when explicitly enabled', () => {
  const stirred = structuredClone(ud71);
  stirred.pours[1].agitation = 'stir';

  const calm = createWaterSimulation(stirred);
  const agitated = createWaterSimulation(stirred, { agitation_resistance_delta: 0.3 });

  assert.deepEqual(agitated.sample(29), calm.sample(29));
  assert.ok(agitated.sample(40).drained_g < calm.sample(40).drained_g);

  for (const time of [0, 30, 31, 42, 67.2, 120]) {
    const state = agitated.sample(time);
    near(state.poured_g, state.pooled_g + state.retained_g + state.drained_g);
    near(agitated.sample(time).pooled_g, state.pooled_g);
  }

  assert.throws(
    () => createWaterSimulation(stirred, { agitation_resistance_delta: 0.51 }),
    /range/
  );

  const manual = { drain_conductance_g_s_per_cm: 2 };
  const manuallyAgitated = createWaterSimulation(stirred, {
    ...manual,
    agitation_resistance_delta: 0.3
  });

  assert.deepEqual(manuallyAgitated.sample(40), createWaterSimulation(stirred, manual).sample(40));
});

test('optional replay snapshot preserves explicit settings and rejects unknown model versions', async () => {
  const { simulationSnapshot, restoreSimulationSnapshot } = await import('./physics.ts');
  const overrides = {
    particle_diameter_um: 450,
    agitation_resistance_delta: -0.25,
    water_density_g_cm3: 0.98
  };
  const record = simulationSnapshot(overrides);
  const restored = restoreSimulationSnapshot(JSON.parse(JSON.stringify(record)));

  assert.deepEqual(restored, overrides);
  assert.deepEqual(
    createWaterSimulation(ud71, restored).sample(72),
    createWaterSimulation(ud71, overrides).sample(72)
  );
  assert.equal(restoreSimulationSnapshot(null), null);
  assert.deepEqual(restoreSimulationSnapshot(simulationSnapshot({})), {});
  assert.throws(
    () => restoreSimulationSnapshot({ version: 'future', overrides: {} }),
    /Unsupported/
  );
  assert.throws(() => simulationSnapshot({ tds: 1.5 }), /Unrecognized/);
  assert.throws(() => simulationSnapshot({ water_density_g_cm3: '1' }), /range/);
  assert.throws(() => simulationSnapshot({ max_tail_s: 1801 }), /range/);
});
