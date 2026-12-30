import assert from 'node:assert/strict';
import test from 'node:test';
import { mountRecipeSave } from './recipe-save.mjs';

class Element extends EventTarget {
  constructor(value = '') {
    super();
    this.value = value;
    this.textContent = '';
    this.disabled = false;
    this.children = [];
  }

  click() {
    this.dispatchEvent(new Event('click'));
  }

  append(node) {
    this.children.push(node);
  }

  focus() {}
}

function setup(canSave = true) {
  const abort = new AbortController();
  const elements = new Map(
    [
      '#brew-save-new',
      '#brew-save-revision',
      '#brew-save-status',
      '#brew-new-slug',
      '#brew-current-revision'
    ].map((selector) => [selector, new Element()])
  );

  const root = {
    dataset: { canSave: String(canSave) },
    querySelector: (selector) => elements.get(selector),
    ownerDocument: { createElement: () => new Element() }
  };

  let recipe = { recipe_slug: 'test-brew', revision: 2, title: 'Test brew', coffee_g: 15 };
  const form = { inert: false };
  const draft = { form, read: () => ({ ...recipe }) };
  const requests = [];
  const saved = [];

  const controller = mountRecipeSave(root, {
    signal: abort.signal,
    draft,
    readModelOverrides: () => ({}),
    getRecipe: () => recipe,
    saveRecipe(payload, reply) {
      requests.push({ payload, reply });
    },
    onSaved(newRecipe) {
      recipe = newRecipe;
      saved.push(newRecipe);
    }
  });

  controller.syncRevision(recipe);

  return {
    elements,
    form,
    requests,
    saved,
    updateRecipe: (changes) => {
      recipe = { ...recipe, ...changes };
    },
    dispose: () => {
      controller.dispose();
      abort.abort();
    }
  };
}

test('a failed save retries the exact same request and a changed draft gets a new identity', () => {
  const fixture = setup();
  try {
    const revise = fixture.elements.get('#brew-save-revision');

    revise.click();
    assert.equal(fixture.form.inert, true);
    assert.equal(fixture.requests[0].payload.expected_revision, 2);

    fixture.requests[0].reply({ ok: false });
    assert.equal(fixture.form.inert, false);

    revise.click();
    assert.deepEqual(fixture.requests[1].payload, fixture.requests[0].payload);

    fixture.requests[1].reply({ ok: false });
    fixture.updateRecipe({ coffee_g: 16 });
    revise.click();

    assert.notEqual(fixture.requests[2].payload.request_id, fixture.requests[1].payload.request_id);
    assert.equal(fixture.requests[2].payload.recipe.coffee_g, 16);
  } finally {
    fixture.dispose();
  }
});

test('a new recipe uses revision zero and the confirmed revision history link', () => {
  const fixture = setup();

  try {
    fixture.elements.get('#brew-new-slug').value = 'new-brew';
    fixture.elements.get('#brew-save-new').click();

    const { payload, reply } = fixture.requests[0];
    assert.equal(payload.recipe.recipe_slug, 'new-brew');
    assert.equal(payload.expected_revision, 0);

    const saved = { ...payload.recipe, revision: 1 };
    reply({ ok: true, recipe: saved });

    assert.deepEqual(fixture.saved, [saved]);
    assert.equal(fixture.form.inert, false);
    assert.equal(
      fixture.elements.get('#brew-save-status').children[0].href,
      '/recipes/new-brew?revision=1'
    );
  } finally {
    fixture.dispose();
  }
});

test('a read-only view cannot send a recipe save', () => {
  const fixture = setup(false);

  try {
    fixture.elements.get('#brew-save-new').click();
    fixture.elements.get('#brew-save-revision').click();

    assert.equal(fixture.requests.length, 0);
    assert.equal(fixture.elements.get('#brew-save-new').disabled, true);
  } finally {
    fixture.dispose();
  }
});
