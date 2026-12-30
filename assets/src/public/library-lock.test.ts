import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withLibraryLock } from './library-lock';

test('unavailable IndexedDB fails before executing a potentially competing write', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
  let called = false;

  try {
    await assert.rejects(
      withLibraryLock(() => {
        called = true;
      }),
      /Safe recipe storage is unavailable/
    );
    assert.equal(called, false);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'indexedDB', descriptor);
    else Reflect.deleteProperty(globalThis, 'indexedDB');
  }
});
