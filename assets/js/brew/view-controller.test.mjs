import assert from 'node:assert/strict';
import test from 'node:test';
import { createViewController } from './view-controller.mjs';

function setup(initialView = '3d', fail3D = false) {
  const calls = [];
  const factory = (mode) => () => {
    calls.push('create:' + mode);
    if (mode === '3d' && fail3D) throw new Error('No WebGL');
    return { dispose: () => calls.push('dispose:' + mode) };
  };
  const view = createViewController({
    initialView,
    create3D: factory('3d'),
    create2D: factory('2d')
  });

  return { view, calls };
}

test('3D is the default and selecting 2D disposes the 3D resources', () => {
  const { view, calls } = setup();
  view.configure(false);
  view.select('2d');
  view.configure(false);
  view.configure(false);

  assert.equal(view.mode, '2d');
  assert.deepEqual(calls, ['create:3d', 'dispose:3d', 'create:2d']);

  view.select('3d');
  view.configure(false);

  assert.deepEqual(calls.slice(-2), ['dispose:2d', 'create:3d']);
});

test('a lightweight preference never creates a WebGL renderer', () => {
  const { view, calls } = setup('2d');
  view.configure(false);

  assert.deepEqual(calls, ['create:2d']);
});

test('unavailable 3D falls back to 2D and does not repeatedly try WebGL', () => {
  const { view, calls } = setup('3d', true);
  view.configure(false);
  view.configure(false);

  assert.equal(view.mode, '2d');
  assert.equal(view.unavailable('3d'), true);
  assert.deepEqual(calls, ['create:3d', 'create:2d']);
});

test('context loss preserves preference and restores the original view when possible', () => {
  const { view, calls } = setup();
  view.configure(false);
  view.fail('3d');
  view.configure(false);
  view.restore('3d');
  view.configure(false);

  assert.equal(view.mode, '3d');
  assert.deepEqual(calls, ['create:3d', 'dispose:3d', 'create:2d', 'dispose:2d', 'create:3d']);
});

test('reduced motion uses the step guide without allocating either renderer', () => {
  const { view, calls } = setup('2d');

  assert.equal(view.configure(true), null);
  assert.deepEqual(calls, []);

  view.configure(false);
  view.configure(true);
  view.dispose();

  assert.deepEqual(calls, ['create:2d', 'dispose:2d']);
});
