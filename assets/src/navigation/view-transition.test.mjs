import assert from 'node:assert/strict';
import { test } from 'node:test';
import { focusRouteHeading } from './view-transition.ts';

test('a deferred route heading focus cannot override a newer interaction or route', () => {
  const body = {};
  const saveSummary = {};
  let activeElement = body;
  let callback;
  let tabindex;
  let hidden = false;
  const heading = {
    closest: () => (hidden ? heading : null),
    hasAttribute: () => tabindex !== undefined,
    setAttribute: (name, value) => {
      assert.equal(name, 'tabindex');
      tabindex = value;
    },
    focus: (options) => {
      assert.deepEqual(options, { preventScroll: true });
      activeElement = heading;
    }
  };
  let currentHeading = heading;
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const previousFrame = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');

  try {
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        querySelector: () => currentHeading,
        get activeElement() {
          return activeElement;
        }
      }
    });
    Object.defineProperty(globalThis, 'requestAnimationFrame', {
      configurable: true,
      value: (update) => {
        callback = update;
      }
    });

    focusRouteHeading();
    callback();
    assert.equal(activeElement, heading, 'ordinary route navigation focuses its heading');
    assert.equal(tabindex, '-1');

    activeElement = body;
    focusRouteHeading();
    activeElement = saveSummary;
    callback();
    assert.equal(activeElement, saveSummary, 'late route focus preserves restored drawer focus');

    activeElement = body;
    focusRouteHeading();
    currentHeading = {};
    callback();
    assert.equal(activeElement, body, 'stale navigation does not focus a replacement route');

    currentHeading = heading;
    focusRouteHeading();
    hidden = true;
    callback();
    assert.equal(activeElement, body, 'a hidden or inert heading cannot receive route focus');
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
    if (previousFrame) Object.defineProperty(globalThis, 'requestAnimationFrame', previousFrame);
    else delete globalThis.requestAnimationFrame;
  }
});
