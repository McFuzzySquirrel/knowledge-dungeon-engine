import { afterEach, describe, expect, it, vi } from 'vitest';
import { acquireSaveLock, openBrowserStorage } from '../../examples/cozy-world/storage.js';

afterEach(() => vi.unstubAllGlobals());

describe('cozy host storage', () => {
  it('round-trips binary state and leaves the prior save intact on abort', async () => {
    let saved = null;
    let abortNext = false;
    const db = {
      transaction() {
        const tx = {
          error: null,
          objectStore() {
            return {
              get() {
                const request = {};
                queueMicrotask(() => { request.result = structuredClone(saved); tx.oncomplete(); });
                return request;
              },
              put(value) {
                const request = {};
                queueMicrotask(() => {
                  if (abortNext) {
                    abortNext = false;
                    tx.error = new Error('disk full');
                    tx.onabort();
                  } else {
                    saved = structuredClone(value);
                    tx.oncomplete();
                  }
                });
                return request;
              },
            };
          },
        };
        return tx;
      },
      close() {},
    };
    vi.stubGlobal('indexedDB', { open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    } });
    const storage = await openBrowserStorage();
    const original = { version: 1, attachmentBytes: { image: new Uint8Array([0, 255, 7]) } };
    await storage.save(original);
    abortNext = true;
    await expect(storage.save({ version: 2 })).rejects.toThrow('disk full');
    expect(await storage.load()).toEqual(original);
  });

  it('holds the exclusive lock until released and rejects a second owner', async () => {
    let held = false;
    vi.stubGlobal('navigator', { locks: { request: async (_name, _options, callback) => {
      if (held) return callback(null);
      held = true;
      try { return await callback({ name: 'save' }); } finally { held = false; }
    } } });
    const release = await acquireSaveLock();
    await expect(acquireSaveLock()).rejects.toThrow('another tab');
    release();
    await vi.waitFor(() => expect(held).toBe(false));
    const releaseAgain = await acquireSaveLock();
    releaseAgain();
  });

  it('stores assistance separately from engine state', async () => {
    const records = new Map();
    const db = {
      transaction() {
        const tx = {
          objectStore: () => ({
            get(key) {
              const request = {};
              queueMicrotask(() => { request.result = structuredClone(records.get(key)); tx.oncomplete(); });
              return request;
            },
            put(value, key) {
              const request = {};
              queueMicrotask(() => { records.set(key, structuredClone(value)); tx.oncomplete(); });
              return request;
            },
          }),
        };
        return tx;
      },
      close() {},
    };
    vi.stubGlobal('indexedDB', { open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    } });
    const storage = await openBrowserStorage();
    await storage.save({ version: 1 });
    await storage.saveAssistance({ mode: 'gentle', repeatedDraft: 2 });
    expect(await storage.load()).toEqual({ version: 1 });
    expect(await storage.loadAssistance()).toEqual({ mode: 'gentle', repeatedDraft: 2 });
    await storage.close();
  });

  it('restores both records in one transaction and rolls back on abort', async () => {
    const records = new Map([['engine', { version: 1 }], ['assistance', { mode: 'off' }]]);
    let fail = false;
    const db = {
      transaction() {
        const writes = [];
        const tx = {
          error: null,
          objectStore: () => ({ put(value, key) {
            writes.push([key, structuredClone(value)]);
            if (writes.length === 2) queueMicrotask(() => {
              if (fail) { tx.error = new Error('disk full'); tx.onabort(); }
              else { for (const [k, v] of writes) records.set(k, v); tx.oncomplete(); }
            });
            return {};
          } }),
        };
        return tx;
      },
      close() {},
    };
    vi.stubGlobal('indexedDB', { open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    } });
    const storage = await openBrowserStorage();
    fail = true;
    await expect(storage.restore({ version: 2 }, { mode: 'gentle' })).rejects.toThrow('disk full');
    expect(records.get('engine')).toEqual({ version: 1 });
    expect(records.get('assistance')).toEqual({ mode: 'off' });
    fail = false;
    await storage.restore({ version: 2 }, { mode: 'gentle' });
    expect(records.get('engine')).toEqual({ version: 2 });
    expect(records.get('assistance')).toEqual({ mode: 'gentle' });
    await storage.close();
  });

  it('waits for an in-flight transaction before closing', async () => {
    let transaction;
    const db = {
      close: vi.fn(),
      transaction() {
        transaction = { objectStore: () => ({ put: () => ({}) }) };
        return transaction;
      },
    };
    vi.stubGlobal('indexedDB', { open() {
      const request = { result: db };
      queueMicrotask(() => request.onsuccess());
      return request;
    } });
    const storage = await openBrowserStorage();
    const save = storage.save({ version: 1 });
    const closing = storage.close();
    expect(db.close).not.toHaveBeenCalled();
    await expect(storage.load()).rejects.toThrow('closing');
    transaction.oncomplete();
    await save;
    await closing;
    expect(db.close).toHaveBeenCalledOnce();
  });
});
