import { decodeLibrary, STORAGE_KEY } from './recipe-repository';
import { decodeJournal, JOURNAL_KEY } from './brew-journal';

const DATABASE = 'coffee-lab.public.lock.v1';
const STORE = 'writes';
const STATE_KEY = 'library';
const CHANGE_EVENT = 'coffee-lab-library-change';
const MIGRATION_GUARD = JSON.stringify({ version: 0, storage: 'indexeddb' });

type StorageAdapter = Pick<Storage, 'getItem' | 'setItem'>;
type LibraryState = Record<string, string | null>;

function unavailable(): Error {
  return new Error(
    'Safe recipe storage is unavailable. Enable browser storage or try another browser.'
  );
}

function readLegacy(): LibraryState {
  const recipes = localStorage.getItem(STORAGE_KEY);
  const journal = localStorage.getItem(JOURNAL_KEY);

  return { [STORAGE_KEY]: recipes, [JOURNAL_KEY]: journal };
}

function migrateLegacy(legacy: LibraryState): LibraryState {
  const recipes = legacy[STORAGE_KEY];
  const journal = legacy[JOURNAL_KEY];

  // Validate both documents before committing either. Keep the original keys
  // intact until the authoritative transaction has committed.
  return {
    [STORAGE_KEY]: recipes === null ? null : JSON.stringify(decodeLibrary(recipes)),
    [JOURNAL_KEY]: journal === null ? null : JSON.stringify(decodeJournal(journal))
  };
}

function protectLegacy(legacy: LibraryState): void {
  // The original documents remain available for recovery. Unsupported format
  // markers stop older clients from silently writing a second library.
  for (const key of [STORAGE_KEY, JOURNAL_KEY]) {
    try {
      const original = legacy[key];
      if (localStorage.getItem(key) !== original) continue;
      if (original !== null) {
        const recoveryKey = `${key}.migration-backup`;
        const recovery = localStorage.getItem(recoveryKey);
        if (recovery !== null && recovery !== original) continue;
        localStorage.setItem(recoveryKey, original);
      }
      localStorage.setItem(key, MIGRATION_GUARD);
    } catch {
      // IndexedDB is already durable. A full or unavailable localStorage
      // must not turn a committed migration into a failed operation.
    }
  }
}

function validateState(value: unknown): LibraryState {
  if (!value || typeof value !== 'object') throw unavailable();

  const entries = value as Record<string, unknown>;
  for (const key of [STORAGE_KEY, JOURNAL_KEY]) {
    if (entries[key] !== null && typeof entries[key] !== 'string') throw unavailable();
  }

  return entries as LibraryState;
}

/**
 * Every read and mutation uses the same durable origin-wide transaction.
 * The operation must be synchronous and must not retain the storage adapter.
 */
export function withLibraryStorage<T>(operation: (storage: StorageAdapter) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    let opening: IDBOpenDBRequest;

    try {
      if (!globalThis.indexedDB) throw unavailable();
      opening = indexedDB.open(DATABASE, 1);
    } catch {
      reject(unavailable());
      return;
    }

    let stopped = false;

    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(STORE);
    };

    opening.onblocked = () => {
      stopped = true;
      reject(new Error('Recipe storage is busy. Close other Coffee Lab tabs and try again.'));
    };

    opening.onerror = () => reject(unavailable());

    opening.onsuccess = () => {
      const database = opening.result;
      if (stopped) {
        database.close();
        return;
      }

      database.onversionchange = () => database.close();

      let transaction: IDBTransaction;
      let result: T;
      let failure: unknown;
      let dirty = false;
      let legacy: LibraryState | undefined;

      try {
        transaction = database.transaction(STORE, 'readwrite');
      } catch {
        database.close();
        reject(unavailable());
        return;
      }

      transaction.oncomplete = () => {
        database.close();
        if (legacy) protectLegacy(legacy);
        if (dirty) notifyChanged();
        resolve(result);
      };

      transaction.onabort = () => {
        database.close();
        reject(
          failure ??
            new Error('Recipe storage was interrupted. Check the library before trying again.')
        );
      };

      const store = transaction.objectStore(STORE);
      const request = store.get(STATE_KEY);

      request.onsuccess = () => {
        try {
          const migrating = request.result === undefined;
          if (migrating) legacy = readLegacy();
          const state = legacy ? migrateLegacy(legacy) : validateState(request.result);
          const adapter: StorageAdapter = {
            getItem: (key) => state[key] ?? null,
            setItem: (key, value) => {
              if (key !== STORAGE_KEY && key !== JOURNAL_KEY) throw unavailable();
              dirty = true;
              state[key] = value;
            }
          };

          result = operation(adapter);

          if (result instanceof Promise) {
            throw new Error('Library operations must finish inside the storage transaction.');
          }

          if (migrating || dirty) store.put(state, STATE_KEY);
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    };
  });
}

function notifyChanged(): void {
  // Notifications are only invalidation hints. Reads always go to IndexedDB.
  try {
    window.dispatchEvent(new Event(CHANGE_EVENT));
    const channel = new BroadcastChannel(CHANGE_EVENT);
    channel.postMessage(null);
    channel.close();
  } catch {
    // Storage has already committed. A notification failure cannot undo it.
  }
}

export function legacyStorageWarning(): string | null {
  try {
    if ([STORAGE_KEY, JOURNAL_KEY].some((key) => localStorage.getItem(key) !== MIGRATION_GUARD)) {
      return 'Previous storage could not be protected. Close other Coffee Lab tabs and export backups before using older versions.';
    }
  } catch {
    return 'Previous storage is inaccessible. Export your current recipe and brew journal backups.';
  }

  return null;
}

export function watchLibraryChanges(refresh: () => void): () => void {
  let channel: BroadcastChannel | undefined;

  try {
    channel = new BroadcastChannel(CHANGE_EVENT);
    channel.onmessage = refresh;
  } catch {
    // Focus refresh remains available on browsers without BroadcastChannel.
  }

  window.addEventListener(CHANGE_EVENT, refresh);
  window.addEventListener('focus', refresh);
  const legacyChanged = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === JOURNAL_KEY || event.key === null) refresh();
  };
  window.addEventListener('storage', legacyChanged);

  return () => {
    channel?.close();
    window.removeEventListener(CHANGE_EVENT, refresh);
    window.removeEventListener('focus', refresh);
    window.removeEventListener('storage', legacyChanged);
  };
}
