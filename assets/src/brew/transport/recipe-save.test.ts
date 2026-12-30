import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseRecipe } from '../domain/recipe-codec';
import { createRecipeSaver, type SaveReply, type SaveRequest, type SaveState } from './recipe-save';

const recipe = parseRecipe(
  JSON.parse(
    readFileSync(new URL('../../../../priv/recipes/ud71_v1.json', import.meta.url), 'utf8')
  )
);

function fixture() {
  let id = 0;
  const requests: { payload: SaveRequest; reply: (value: SaveReply) => void }[] = [];
  const states: SaveState[] = [];
  const saver = createRecipeSaver(
    (payload, reply) => {
      requests.push({ payload, reply });
    },
    (state) => states.push(state),
    { timeoutMs: 10_000, requestId: () => String(++id) }
  );
  return { requests, states, saver };
}

test('retry uses the same identity, while edited data receives a new one', () => {
  const { requests, states, saver } = fixture();
  try {
    saver.save(recipe, 1);
    saver.save(recipe, 1);
    assert.equal(requests.length, 1);
    assert.equal(states.at(-1)?.pending, true);

    requests[0].reply({ ok: false });
    saver.save(recipe, 1);
    assert.deepEqual(requests[0].payload, requests[1].payload);

    requests[1].reply({ ok: false });
    saver.save({ ...recipe, title: 'Edited' }, 1);
    assert.notEqual(requests[2].payload.request_id, requests[1].payload.request_id);
    assert.equal(requests[2].payload.recipe.title, 'Edited');
  } finally {
    saver.dispose();
  }
});

test('successful revision reports saved recipe, then starts a new explicit request', () => {
  const { requests, states, saver } = fixture();
  try {
    saver.save(recipe, 1);
    const saved = { ...recipe, revision: 2 };
    requests[0].reply({ ok: true, recipe: saved });

    assert.deepEqual(states.at(-1)?.saved, saved);
    assert.match(states.at(-1)?.message ?? '', /revision 2/);
    saver.save(saved, 2);
    assert.notEqual(requests[1].payload.request_id, requests[0].payload.request_id);
  } finally {
    saver.dispose();
  }
});

test('dispose ignores late acknowledgements and prevents further saves', () => {
  const { requests, states, saver } = fixture();
  saver.save(recipe, 1);
  saver.dispose();
  requests[0].reply({ ok: true, recipe });
  saver.save(recipe, 1);
  assert.equal(requests.length, 1);
  assert.equal(states.length, 1);
});
