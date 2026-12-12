const DATABASE = 'knowledge-dungeon-cozy-world';
const STORE = 'state';

export async function openBrowserStorage() {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The save database is open in another tab.'));
  });

  let closing = false;
  const pending = new Set();
  function transaction(mode, operation) {
    if (closing) return Promise.reject(new Error('The save database is closing.'));
    const result = new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      let request;
      try { request = operation(tx.objectStore(STORE)); }
      catch (error) { tx.abort(); reject(error); return; }
      tx.oncomplete = () => resolve(request.result ?? null);
      tx.onabort = () => reject(tx.error ?? request.error ?? new Error('Save transaction was aborted.'));
    });
    pending.add(result);
    result.then(() => pending.delete(result), () => pending.delete(result));
    return result;
  }

  return {
    load: () => transaction('readonly', (store) => store.get('engine')),
    save: (state) => transaction('readwrite', (store) => store.put(state, 'engine')),
    loadAssistance: () => transaction('readonly', (store) => store.get('assistance')),
    saveAssistance: (settings) => transaction('readwrite', (store) => store.put(settings, 'assistance')),
    restore: (state, settings) => transaction('readwrite', (store) => {
      store.put(state, 'engine');
      return store.put(settings, 'assistance');
    }),
    async close() {
      closing = true;
      await Promise.allSettled([...pending]);
      db.close();
    },
  };
}

// Keep a single engine instance in charge of the local save across browser tabs.
export async function acquireSaveLock() {
  if (!navigator.locks) throw new Error('This browser does not support the save lock needed to prevent conflicting tabs.');
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  return new Promise((resolve, reject) => {
    navigator.locks.request(DATABASE, { ifAvailable: true }, async (lock) => {
      if (!lock) {
        reject(new Error('The game is already open in another tab. Close it before playing here.'));
        return;
      }
      resolve(release);
      await held;
    }).catch(reject);
  });
}
