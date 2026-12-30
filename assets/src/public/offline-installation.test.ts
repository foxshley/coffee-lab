import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { watchOffline, type OfflineState } from './offline-installation';

class Worker extends EventTarget {
  state: ServiceWorkerState = 'installing';

  transition(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class Registration extends EventTarget {
  installing: Worker | null = null;
  waiting: Worker | null = null;

  install(worker: Worker) {
    this.installing = worker;
    this.dispatchEvent(new Event('updatefound'));
  }
}

function browser(controller: Worker | null = null) {
  const registration = new Registration();
  const serviceWorker = Object.assign(new EventTarget(), {
    controller,
    register: async () => registration,
    ready: Promise.resolve(registration)
  });

  return {
    registration,
    serviceWorker,
    claim(worker: Worker) {
      serviceWorker.controller = worker;
      serviceWorker.dispatchEvent(new Event('controllerchange'));
    }
  };
}

function watch(serviceWorker: unknown) {
  const states: OfflineState[] = [];
  const stop = watchOffline(serviceWorker as ServiceWorkerContainer | undefined, (state) =>
    states.push(state)
  );
  return { states, stop };
}

test('initial install does not prompt to update', async () => {
  const environment = browser();
  const { states, stop } = watch(environment.serviceWorker);

  await tick();
  const first = new Worker();
  environment.registration.install(first);
  first.transition('installed');
  environment.claim(first);

  assert.equal(states.at(-1)?.status, 'Ready offline');
  assert.ok(states.every((state) => state.update === 'none'));
  stop();
});

test('a waiting replacement is detected when opening a new tab', async () => {
  const environment = browser(new Worker());
  environment.registration.waiting = new Worker();

  const { states, stop } = watch(environment.serviceWorker);
  await tick();

  assert.equal(states.at(-1)?.update, 'waiting');
  stop();
});

test('a new installation prompts only after it is ready and cleanup cancels later events', async () => {
  const environment = browser(new Worker());
  const { states, stop } = watch(environment.serviceWorker);
  await tick();

  const replacement = new Worker();
  environment.registration.install(replacement);
  assert.equal(states.at(-1)?.update, 'none');

  replacement.transition('installed');
  assert.equal(states.at(-1)?.update, 'waiting');

  environment.claim(replacement);
  assert.equal(states.at(-1)?.update, 'active');

  const count = states.length;
  stop();
  environment.claim(new Worker());
  replacement.transition('redundant');
  assert.equal(states.length, count);
});

test('unavailable service workers and registration errors are reported without discarding an active cache', async () => {
  const missing = watch(undefined);
  assert.equal(missing.states.at(-1)?.status, 'Offline installation unavailable');

  const fresh = browser();
  fresh.serviceWorker.register = async () => {
    throw new Error('Blocked');
  };
  const rejected = watch(fresh.serviceWorker);
  await tick();
  assert.equal(rejected.states.at(-1)?.status, 'Offline installation unavailable');

  const cached = browser(new Worker());
  cached.serviceWorker.register = fresh.serviceWorker.register;
  const retained = watch(cached.serviceWorker);
  await tick();
  assert.equal(retained.states.at(-1)?.status, 'Ready offline');

  missing.stop();
  rejected.stop();
  retained.stop();
});
