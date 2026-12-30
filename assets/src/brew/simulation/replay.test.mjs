import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validateSchedule } from '../domain/validation.ts';
import { scalePourAmounts } from '../domain/templates.ts';
import { createWaterSimulation } from './physics.ts';
import { replayState, validateResolvedSchedule } from './replay.ts';
import { waterMotion } from './water-motion.ts';

const baseline = () =>
  JSON.parse(readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url)));

test('idle has no jet, water, or drip before Start', () => {
  const state = replayState(null, 0, 5);

  assert.equal(state.idle, true);
  assert.equal(state.stream, 0);
  assert.equal(state.pooledG, 0);
  assert.equal(state.drainedG, 0);
  assert.equal(state.drain, 0);
  assert.equal(state.bloom, 0);
  assert.equal(state.ripple, 0);
  assert.equal(state.drainDropProgress, 0);
});

test('render values track the model during pours and drawdown', () => {
  const sim = createWaterSimulation(baseline());
  const pour = replayState(sim, 5);
  const drawdown = replayState(sim, 90);

  assert.equal(pour.phase, 'Pour 1');
  assert.equal(pour.pooledG, sim.sample(5).pooled_g);
  assert.equal(pour.drainedG, sim.sample(5).drained_g);
  assert.ok(pour.stream > 0);
  assert.equal(drawdown.phase, 'Drawdown');
  assert.equal(drawdown.stream, 0);
  assert.ok(drawdown.drain > 0);
  assert.ok(drawdown.drainedG > pour.drainedG);
  assert.equal(replayState(sim, sim.duration_s).phase, 'Surface clear threshold');
});

test('replay derives motion from each water sample without changing the simulation', () => {
  const simulation = createWaterSimulation(baseline());
  const time = 2;
  const sample = simulation.sample(time);
  const motion = waterMotion(simulation, sample);
  const replay = replayState(simulation, time);

  for (const [key, value] of Object.entries(motion)) assert.equal(replay[key], value);

  assert.equal(replay.pooledG, sample.pooled_g);
  assert.equal(replay.drainedG, sample.drained_g);
  assert.deepEqual(replayState(simulation, time), replay);
  assert.equal(replayState(simulation, simulation.duration_s).drain, 0);
});

test('draft rejects both known and assumed schedule overlaps', () => {
  const recipe = baseline();
  recipe.pours[0].duration_s = 35;

  assert.throws(() => validateSchedule(recipe.pours), /overlaps/);

  recipe.pours[0].duration_s = null;
  recipe.pours[1].start_s = 2;
  validateSchedule(recipe.pours);

  assert.throws(
    () => validateResolvedSchedule(createWaterSimulation(recipe).pours),
    /assumed rate/
  );
});

test('explicit proportional water scaling preserves total decimal grams exactly', () => {
  const pours = baseline().pours;

  assert.deepEqual(scalePourAmounts(pours, 120), [24, 48, 48]);

  const target = 90.400001;
  const scaled = scalePourAmounts(pours, target);

  assert.equal(
    scaled.reduce((sum, grams) => sum + Math.round(grams * 1e6), 0),
    Math.round(target * 1e6)
  );
  assert.deepEqual(
    pours.map((p) => p.grams),
    [18, 36, 36]
  );
  assert.throws(() => scalePourAmounts([{ grams: 0.01 }, { grams: 1000 }], 1), /too small/);
});
