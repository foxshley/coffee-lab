import { restoreAttempt } from './log-attempt';
import type { Attempt } from './timer-types';

const DATABASE = 'coffee-lab.server-brew-recovery';
const STORE = 'attempts';
const LEGACY_WARNING =
  'An older pending log could not be linked to this revision. Check brew history, then close this older tab before recording another brew.';

interface Mutation<T> {
  result: T;
  next?: Attempt | null;
}

export interface PendingBrewStore {
  transact<T>(choose: (current: Attempt | null) => Mutation<T>): Promise<T>;
}

export interface PendingBrewRecovery {
  store: PendingBrewStore;
  restored: Attempt | null;
  warning?: string;
  legacyBlocked?: boolean;
}

function unavailable(): Error {
  return new Error('Brew recovery storage is unavailable. No new log was sent.');
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1);
    let blocked = false;

    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
    opening.onerror = () => reject(unavailable());
    opening.onblocked = () => {
      blocked = true;
      reject(unavailable());
    };

    opening.onsuccess = () => {
      const database = opening.result;

      if (blocked) {
        database.close();
        return;
      }

      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

function decode(raw: unknown): Attempt | null {
  if (raw === undefined) return null;

  if (typeof raw !== 'string') throw unavailable();

  return restoreAttempt(raw);
}

export function createPendingBrewStore(scope: string): PendingBrewStore {
  return {
    async transact<T>(choose: (current: Attempt | null) => Mutation<T>): Promise<T> {
      if (!/^[A-Za-z0-9_-]{43}$/.test(scope)) throw unavailable();

      const database = await openDatabase();

      try {
        return await new Promise((resolve, reject) => {
          const transaction = database.transaction(STORE, 'readwrite', { durability: 'strict' });
          const store = transaction.objectStore(STORE);
          const read = store.get(scope);
          let result: T;

          read.onsuccess = () => {
            try {
              const mutation = choose(decode(read.result));
              result = mutation.result;

              if (mutation.next === null) {
                store.delete(scope);
              } else if (mutation.next !== undefined) {
                store.put(JSON.stringify(mutation.next), scope);
              }
            } catch {
              transaction.abort();
            }
          };

          // The caller may send only after the write commits, not when put succeeds.
          transaction.oncomplete = () => resolve(result);
          transaction.onabort = () => reject(unavailable());
        });
      } finally {
        database.close();
      }
    }
  };
}

export async function recoverPendingBrew(
  scope: string,
  oldSessionKey: string
): Promise<PendingBrewRecovery> {
  const store = createPendingBrewStore(scope);

  const legacyPending = hasUnboundLegacyLog(oldSessionKey);

  try {
    const restored = await store.transact((current) => ({ result: current }));

    if (!restored && legacyPending) {
      return {
        store,
        restored: null,
        legacyBlocked: true,
        warning: LEGACY_WARNING
      };
    }

    return { store, restored };
  } catch {
    return {
      store,
      restored: null,
      legacyBlocked: legacyPending,
      warning: legacyPending
        ? LEGACY_WARNING
        : 'Brew recovery storage could not be read. No log was sent.'
    };
  }
}

function hasUnboundLegacyLog(key: string): boolean {
  let raw: string | null;

  try {
    raw = sessionStorage.getItem(key);
  } catch {
    // Some browsers allow IndexedDB while denying session storage.
    return false;
  }

  if (raw === null) return false;

  try {
    // The old session entry cannot prove its owner or database revision.
    // Preserve it verbatim, but never adopt it into the authenticated namespace.
    return !restoreAttempt(raw).confirmed;
  } catch {
    return true;
  }
}
