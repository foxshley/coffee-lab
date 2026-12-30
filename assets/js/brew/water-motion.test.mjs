import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createWaterSimulation, restoreSimulationSnapshot } from './physics.mjs';
import { jetRadiusScale, waterMotion } from './water-motion.mjs';
import { REPLAY_SPEED } from './replay.mjs';

const pour = (start_s, grams, duration_s, agitation = null) => ({
  start_s,
  grams,
  duration_s,
  agitation
});

function simulate(pours, overrides = {}) {
  return createWaterSimulation(
    {
      coffee_g: 10,
      water_g: pours.reduce((total, step) => total + step.grams, 0),
      pours
    },
    overrides
  );
}

const motionAt = (simulation, time) => waterMotion(simulation, simulation.sample(time));

function approximately(actual, expected, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} ≈ ${expected}`);
}

test('the bed starts blooming at first wetting, even when no water has pooled', () => {
  const delayed = simulate([pour(15, 30, 10), pour(40, 40, 10)]);
  const immediate = simulate([pour(0, 30, 10), pour(25, 40, 10)]);

  assert.deepEqual(motionAt(delayed, 10), {
    stream: 0,
    drain: 0,
    retainedFraction: 0,
    bloom: 0,
    swirl: 0,
    ripple: 0,
    drainDropProgress: 0
  });

  const early = motionAt(delayed, 17);

  assert.equal(delayed.sample(17).pooled_g, 0);
  assert.equal(early.retainedFraction, 0.3);
  assert.ok(early.bloom > 0);
  assert.equal(early.ripple, 0);
  assert.deepEqual(early, motionAt(immediate, 2));
  assert.ok(motionAt(delayed, 38).bloom < motionAt(delayed, 28).bloom);
});

test('bed saturation uses model capacity, not how much a short recipe happens to retain', () => {
  const incomplete = simulate([pour(0, 10, 3)]);
  const end = motionAt(incomplete, incomplete.duration_s);

  assert.equal(incomplete.retained_capacity_g, 20);
  assert.equal(end.retainedFraction, 0.5);
  assert.equal(end.ripple, 0);
  assert.equal(end.drainDropProgress, 0);
});

test('zero retention does not invent bed swelling but pooled water can ripple', () => {
  const simulation = simulate([pour(0, 50, 10)], { retention_g_per_g: 0 });
  const state = motionAt(simulation, 5);

  assert.equal(state.retainedFraction, 0);
  assert.equal(state.bloom, 0);
  assert.ok(state.ripple > 0);
});

test('ripples follow the jet, fade during a pause, and vanish at the clear threshold', () => {
  const simulation = simulate([pour(0, 42, 10), pour(40, 58, 10)]);
  const pouring = motionAt(simulation, 9);
  const pause = motionAt(simulation, 10.1);
  const settled = motionAt(simulation, 18);

  assert.ok(pouring.stream > 0);
  assert.ok(pouring.ripple > 0);
  assert.equal(pause.stream, 0);
  assert.ok(pause.ripple > settled.ripple);
  assert.ok(settled.ripple > 0);

  approximately(motionAt(simulation, simulation.duration_s).ripple, 0);
});

test('tagged agitation persists briefly across a subsequent untagged pour', () => {
  const swirled = simulate([pour(0, 40, 10, 'swirl'), pour(11, 32, 8)]);
  const minimal = simulate([pour(0, 40, 10, 'minimal'), pour(11, 32, 8)]);
  const calm = simulate([pour(0, 40, 10), pour(11, 32, 8)]);

  assert.deepEqual(swirled.sample(9), calm.sample(9));
  assert.ok(motionAt(swirled, 9).ripple > motionAt(minimal, 9).ripple);
  assert.ok(motionAt(minimal, 9).ripple > motionAt(calm, 9).ripple);
  assert.equal(motionAt(minimal, 9).swirl, 0);
  assert.equal(motionAt(calm, 9).swirl, 0);
  assert.ok(motionAt(swirled, 10.5).swirl > motionAt(swirled, 11.25).swirl);
  assert.ok(motionAt(swirled, 11.25).swirl > motionAt(swirled, 19).swirl);
  assert.ok(motionAt(swirled, 11.25).swirl > 0);
});

test('drop phase stays continuous when a pour ends and conductance changes', () => {
  const simulation = simulate([pour(0, 70, 10, 'stir')], {
    agitation_resistance_delta: 0.35
  });
  const before = motionAt(simulation, 9.999);
  const after = motionAt(simulation, 10.001);

  assert.notEqual(before.drain, after.drain);
  assert.ok(after.drainDropProgress > before.drainDropProgress);
  assert.ok(after.drainDropProgress - before.drainDropProgress < 0.03);

  const blocked = simulate([pour(0, 70, 10)], { drain_conductance_g_s_per_cm: 0 });

  assert.equal(motionAt(blocked, 12).drainDropProgress, 0);
});

test('normal drain packets stay legible at accelerated replay speed', () => {
  const simulation = simulate([pour(0, 90, 18), pour(30, 90, 18)]);
  const time = 16;
  const deltaTime = 0.001;
  const before = motionAt(simulation, time);
  const after = motionAt(simulation, time + deltaTime);

  assert.ok(before.drain > 0);

  const cyclesPerSecond =
    ((after.drainDropProgress - before.drainDropProgress) / deltaTime) * REPLAY_SPEED;

  assert.ok(cyclesPerSecond > 0 && cyclesPerSecond < 30);
});

test('visual cues are bounded and do not depend on seek order or change v2 samples', () => {
  const simulation = simulate([pour(0, 50, 10, 'stir'), pour(5, 50, 10, 'swirl')]);
  const times = [0, 10, 2.5, simulation.duration_s, 8.2, 0.3];
  const expected = times.map((time) => simulation.sample(time));
  const cues = times.map((time) => motionAt(simulation, time));

  for (let i = times.length - 1; i >= 0; i--) {
    assert.deepEqual(motionAt(simulation, times[i]), cues[i]);
    assert.deepEqual(simulation.sample(times[i]), expected[i]);

    for (const key of ['stream', 'retainedFraction', 'bloom', 'swirl', 'ripple']) {
      assert.ok(cues[i][key] >= 0 && cues[i][key] <= 1);
    }

    const { poured_g, retained_g, pooled_g, drained_g } = expected[i];
    approximately(poured_g, retained_g + pooled_g + drained_g);
  }
});

test('a saved v2 snapshot keeps the established water result and duration', () => {
  const overrides = restoreSimulationSnapshot({
    version: 'water-balance-v2',
    overrides: { particle_diameter_um: 550, agitation_resistance_delta: 0.2 }
  });
  const simulation = createWaterSimulation(
    {
      coffee_g: 6,
      water_g: 90,
      temp_c: 87,
      equipment: { dripper: { model: 'UD71' } },
      pours: [
        { start_s: 0, grams: 18 },
        { start_s: 30, grams: 36 },
        { start_s: 60, grams: 36 }
      ]
    },
    overrides
  );

  assert.equal(simulation.version, 'water-balance-v2');

  approximately(simulation.duration_s, 182.3410150911863);
  approximately(simulation.sample(75).pooled_g, 30.917134496861408);
  approximately(simulation.sample(75).drained_g, 47.08286550313859);
});

test('gravity narrows the jet without losing continuity at the nozzle', () => {
  assert.equal(jetRadiusScale(0), 1);
  assert.ok(jetRadiusScale(0.03) < 1);
  assert.ok(jetRadiusScale(0.12) < jetRadiusScale(0.03));
  assert.throws(() => jetRadiusScale(-0.01), RangeError);
  assert.throws(() => jetRadiusScale(Infinity), RangeError);
});
