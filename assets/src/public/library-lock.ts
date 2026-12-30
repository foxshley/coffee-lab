const LOCK_DATABASE = 'coffee-lab.public.lock.v1';
const LOCK_STORE = 'writes';
const LOCK_KEY = 'recipes';
const LEGACY_WEB_LOCK = 'coffee-lab.public.recipes.v1';

function unavailable(): Error {
  return new Error(
    'Safe recipe storage is unavailable. Enable browser storage or try another browser.'
  );
}

/**
 * Every write uses the same origin-wide IndexedDB transaction, including on
 * insecure LAN origins where Web Locks may not exist. The transaction owns
 * only the mutex. Recipe contents remain in the existing localStorage format.
 */
function withTransaction<T>(operation: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    let opening: IDBOpenDBRequest;

    try {
      if (!globalThis.indexedDB) throw unavailable();
      opening = globalThis.indexedDB.open(LOCK_DATABASE, 1);
    } catch {
      reject(unavailable());
      return;
    }

    let stopped = false;

    opening.onupgradeneeded = () => {
      opening.result.createObjectStore(LOCK_STORE);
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

      // Closing promptly lets a future database upgrade proceed in another tab.
      database.onversionchange = () => database.close();

      let transaction: IDBTransaction;
      let result: T;
      let failure: unknown;

      try {
        transaction = database.transaction(LOCK_STORE, 'readwrite');
      } catch {
        database.close();
        reject(unavailable());
        return;
      }

      transaction.oncomplete = () => {
        database.close();
        resolve(result);
      };

      transaction.onabort = () => {
        database.close();
        reject(
          failure ??
            new Error('Recipe storage was interrupted. Check the library before trying again.')
        );
      };

      // A read request starts the exclusive transaction. Its success handler
      // must perform the synchronous localStorage read/modify/write before
      // returning control to the browser, which releases the transaction.
      const lock = transaction.objectStore(LOCK_STORE).get(LOCK_KEY);

      lock.onsuccess = () => {
        try {
          result = operation();
        } catch (error) {
          failure = error;
          transaction.abort();
        }
      };
    };
  });
}

/**
 * Also honor the previous release's Web Lock when available. During a hard
 * reload, an old tab can still run the previous bundle. New callers always
 * acquire the IDB mutex, so callers without Web Locks remain serialized.
 */
export function withLibraryLock<T>(operation: () => T): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks
    ? locks.request(LEGACY_WEB_LOCK, () => withTransaction(operation))
    : withTransaction(operation);
}
