import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { PendingBrewStore } from './pending-brew-storage';
import { createTimerController } from './timer-controller';
import type { Attempt, BrewLogPayload } from './timer-types';

function fixture() {
  let saved: Attempt | null = null;
  let identity = 0;
  let now = 0;
  let denied = false;
  let replyLost = true;
  const sent: BrewLogPayload[] = [];

  const store: PendingBrewStore = {
    async transact(choose) {
      // Cross-tab IndexedDB transactions serialize the synchronous decision.
      if (denied) throw new Error('Storage denied');
      const { result, next } = choose(saved);
      if (next !== undefined) saved = structuredClone(next);

      return result;
    }
  };

  const open = () =>
    createTimerController({
      recipe: { recipe_slug: 'test-brew', revision: 1, coffee_g: 6, pours: [] },
      canSave: true,
      recovery: { store, restored: saved },
      environment: {
        monotonicNow: () => now,
        wallClockNow: () => '2026-12-31T07:00:00Z',
        requestId: () => `test-${++identity}`,
        after: () => () => {},
        storage: {
          getItem: () => {
            throw new Error('Unexpected session read');
          },
          setItem: () => {
            throw new Error('Unexpected session write');
          },
          removeItem: () => {
            throw new Error('Unexpected session remove');
          }
        }
      },
      async send(payload) {
        assert.deepEqual(saved?.payload, payload);
        sent.push(payload);
        if (replyLost) throw new Error('Reply dropped');

        return { ok: true, extraction_yield: null };
      }
    });

  return {
    open,
    wait: () => {
      now += 1500;
    },
    sent,
    allowReply: () => {
      replyLost = false;
    },
    denyStorage: () => {
      denied = true;
    }
  };
}

test('closing a tab after an uncertain save does not resend or change its payload', async () => {
  const f = fixture();
  const first = f.open();

  first.toggle();
  f.wait();
  first.finish();
  first.setMeasurement('beverage_g', '57.25');
  await first.submit();
  first.dispose();

  assert.equal(f.sent.length, 1);
  const reopened = f.open();
  assert.equal(reopened.snapshot().saveLabel, 'Retry same log');
  assert.equal(reopened.snapshot().measurements.beverage_g, '57.25');
  assert.equal(f.sent.length, 1, 'opening a new tab does not automatically resubmit');

  f.allowReply();
  await reopened.submit();
  assert.deepEqual(f.sent[0], f.sent[1]);
  assert.match(reopened.snapshot().status, /Saved actual brew/);
  await reopened.reset();
  assert.equal(f.open().snapshot().logVisible, false);
});

test('two independent tabs cannot overwrite each other’s pending observation', async () => {
  const f = fixture();
  const first = f.open();
  const second = f.open();

  for (const [tab, grams] of [
    [first, '50'],
    [second, '55']
  ] as const) {
    tab.toggle();
    f.wait();
    tab.finish();
    tab.setMeasurement('beverage_g', grams);
  }

  await Promise.all([first.submit(), second.submit()]);
  assert.equal(f.sent.length, 1);
  assert.equal(f.sent[0].beverage_g, '50');
  assert.equal(second.snapshot().measurements.beverage_g, '55');
  assert.match(second.snapshot().status, /Another tab/);
});

test('an old tab cannot resurrect an attempt after another tab settles and clears it', async () => {
  const f = fixture();
  const stale = f.open();
  stale.toggle();
  f.wait();
  stale.finish();
  await stale.submit();

  f.allowReply();
  const second = f.open();
  await second.submit();
  await second.reset();
  await stale.submit();

  assert.equal(f.sent.length, 2);
  assert.match(stale.snapshot().status, /Another tab/);
});

test('a denied IndexedDB transaction leaves the measured draft unsent', async () => {
  const f = fixture();
  const timer = f.open();
  timer.toggle();
  f.wait();
  timer.finish();
  timer.setMeasurement('beverage_g', '48.2');
  f.denyStorage();

  await timer.submit();

  assert.equal(f.sent.length, 0);
  assert.equal(timer.snapshot().measurements.beverage_g, '48.2');
  assert.match(timer.snapshot().status, /No log was sent/);
});
