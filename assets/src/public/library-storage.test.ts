import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withLibraryStorage } from './library-storage';

test('unavailable IndexedDB fails before executing a potentially competing write', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
  let called = false;

  try {
    await assert.rejects(
      withLibraryStorage(() => {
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
