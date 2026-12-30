import assert from 'node:assert/strict';
import test from 'node:test';
import { createRecipeIdentity, recipeSlug } from './recipe-identity';
import { requestId } from '../domain/request-id';

test('a recipe name produces a valid bounded slug even without ASCII letters', () => {
  assert.equal(recipeSlug('Café du matin', 'abc123'), 'cafe-du-matin-abc123');
  assert.equal(recipeSlug('珈琲 ☕', 'xyz789'), 'recipe-xyz789');
  assert.match(recipeSlug('A'.repeat(120), 'abc123'), /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(recipeSlug('A'.repeat(120), 'abc123').length, 80);
});

test('automatic identity is stable across retry until save succeeds or name changes', () => {
  const identity = createRecipeIdentity();
  const first = identity.forTitle('My Coffee');
  assert.match(first, /^my-coffee-[a-f0-9]{32}$/);
  assert.equal(identity.forTitle('My Coffee'), first);

  const renamed = identity.forTitle('A Different Coffee');
  assert.notEqual(renamed, first);
  assert.equal(identity.forTitle('A Different Coffee'), renamed);

  identity.clear();
  assert.notEqual(identity.forTitle('A Different Coffee'), renamed);
});

test('secure UUID fallback works when randomUUID is absent on local HTTP', () => {
  const source = {
    getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto)
  };

  const first = requestId(source);
  assert.match(first, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.notEqual(requestId(source), first);
  assert.match(recipeSlug('Local brew', first), /^local-brew-[a-f0-9]{32}$/);
});
