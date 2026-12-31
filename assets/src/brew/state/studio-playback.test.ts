import assert from 'node:assert/strict';
import test from 'node:test';
import { starterRecipe } from '../../public/starter';
import { createWaterSimulation } from '../simulation/physics';
import { suspendStudioPlayback, takeStudioPlayback, type StudioPlayback } from './studio-playback';

function savedReplay(): StudioPlayback {
  const recipe = { ...starterRecipe, recipe_slug: 'daily', revision: 3 };

  return {
    recipe,
    replayRecipe: recipe,
    simulation: createWaterSimulation(recipe),
    position: 30,
    editableRevision: true
  };
}

test('returning to Studio consumes the same replay, recipe revision and position', () => {
  const playback = savedReplay();
  suspendStudioPlayback(playback);

  assert.equal(takeStudioPlayback(true), playback);
  assert.equal(takeStudioPlayback(true), null);
});

test('opening a new or explicit recipe discards the suspended replay', () => {
  suspendStudioPlayback(savedReplay());

  assert.equal(takeStudioPlayback(false), null);
  assert.equal(takeStudioPlayback(true), null);
});

test('leaving after resetting playback does not resurrect a previous session', () => {
  suspendStudioPlayback(savedReplay());
  suspendStudioPlayback(null);

  assert.equal(takeStudioPlayback(true), null);
});
