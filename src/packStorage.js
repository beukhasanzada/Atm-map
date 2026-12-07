// Offline pack storage layer:
// - Capability detection (secure context, navigator.storage, OPFS).
// - Large .pmtiles files stored in OPFS via Web Worker (FileSystemSyncAccessHandle),
//   with automatic fallback to fileHandle.createWritable({ keepExistingData: true }).
// - Pack metadata and country ATM bundles stored in IndexedDB (never localStorage).

const IDB_NAME = 'atm-map-packs-db';
const IDB_VERSION = 1;
const STORE_PACKS = 'packs';
const STORE_BUNDLES = 'atmBundles';
const OPFS_DIR_NAME = 'packs';

// 3a. Feature detection for secure context + OPFS + StorageManager.
export function checkOfflineCapabilities(env = globalThis) {
  const isSecure = Boolean(env.isSecureContext);
  const storage = env.navigator?.storage;
  const hasOpfs = Boolean(storage && typeof storage.getDirectory === 'function');
  const hasEstimate = Boolean(storage && typeof storage.estimate === 'function');
  const hasPersist = Boolean(storage && typeof storage.persist === 'function');

  if (!isSecure || !hasOpfs) {
    return {
      supported: false,
      isSecureContext: isSecure,
      hasOpfs,
      hasEstimate,
      hasPersist,
      reason: 'Offline packs need HTTPS or localhost',
    };
  }

  return {
    supported: true,
    isSecureContext: isSecure,
    hasOpfs,
    hasEstimate,
    hasPersist,
    reason: null,
  };
}

// --- IndexedDB helpers -----------------------------------------------------
function createPacksIdb() {
  let dbPromise = null;

  function openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PACKS)) {
          db.createObjectStore(STORE_PACKS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_BUNDLES)) {
          db.createObjectStore(STORE_BUNDLES, { keyPath: 'country' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    return dbPromise;
  }

  async function runTx(storeName, mode, fn) {
    const db = await openDb();
    if (!db) return null;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      if (req && typeof req === 'object' && 'onsuccess' in req) {
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      } else {
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
      }
    });
  }

  return {
    getPackMeta: (id) => runTx(STORE_PACKS, 'readonly', (s) => s.get(id)),
    getAllPackMeta: async () => (await runTx(STORE_PACKS, 'readonly', (s) => s.getAll())) || [],
    putPackMeta: (meta) => runTx(STORE_PACKS, 'readwrite', (s) => s.put(meta)),
    deletePackMeta: (id) => runTx(STORE_PACKS, 'readwrite', (s) => s.delete(id)),

    getAtmBundle: (country) => runTx(STORE_BUNDLES, 'readonly', (s) => s.get(country)),
    getAllAtmBundles: async () =>
      (await runTx(STORE_BUNDLES, 'readonly', (s) => s.getAll())) || [],
    putAtmBundle: (bundle) => runTx(STORE_BUNDLES, 'readwrite', (s) => s.put(bundle)),
    deleteAtmBundle: (country) => runTx(STORE_BUNDLES, 'readwrite', (s) => s.delete(country)),
  };
}

// --- OPFS file store (Worker SyncAccessHandle + createWritable fallback) ---
function createOpfsFileStore() {
  let worker = null;
  let workerUnavailable = false;
  let nextMsgId = 1;
  const pending = new Map();

  function getWorker() {
    if (workerUnavailable || typeof Worker === 'undefined') return null;
    if (worker) return worker;

    try {
      worker = new Worker(new URL('./opfsWriter.worker.js', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event) => {
        const { id, ok, result, error } = event.data;
        const p = pending.get(id);
        if (!p) return;
        pending.delete(id);
        if (ok) p.resolve(result);
        else p.reject(new Error(error));
      };
      worker.onerror = () => {
        workerUnavailable = true;
        for (const p of pending.values()) p.reject(new Error('OPFS worker error'));
        pending.clear();
      };
      return worker;
    } catch {
      workerUnavailable = true;
      return null;
    }
  }

  function callWorker(op, payload, transfer = []) {
    const w = getWorker();
    if (!w) return Promise.reject(new Error('NO_WORKER'));

    return new Promise((resolve, reject) => {
      const id = nextMsgId++;
      pending.set(id, { resolve, reject });
      w.postMessage({ id, op, ...payload }, transfer);
    });
  }

  async function getPacksDir() {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
  }

  async function writeChunkFallback(filename, offset, uint8Array) {
    const dir = await getPacksDir();
    const fileHandle = await dir.getFileHandle(filename, { create: true });
    if (typeof fileHandle.createWritable !== 'function') {
      throw new Error('Browser does not support OPFS file writing');
    }
    const writable = await fileHandle.createWritable({ keepExistingData: true });
    await writable.seek(offset);
    await writable.write(uint8Array);
    await writable.close();
  }

  return {
    async writeChunk(filename, offset, uint8Array) {
      const copy = new Uint8Array(uint8Array);
      if (!workerUnavailable) {
        try {
          await callWorker('write', { filename, offset, data: copy }, [copy.buffer]);
          return;
        } catch (err) {
          if (err.message === 'NO_SYNC_ACCESS_HANDLE' || err.message === 'NO_WORKER') {
            workerUnavailable = true;
          } else {
            throw err;
          }
        }
      }
      await writeChunkFallback(filename, offset, uint8Array);
    },

    async closeFile(filename) {
      if (!workerUnavailable && worker) {
        try {
          await callWorker('close', { filename });
        } catch {
          // Ignore close errors.
        }
      }
    },

    async getFileSize(filename) {
      if (!workerUnavailable && worker) {
        try {
          return await callWorker('size', { filename });
        } catch {
          // Fall through to direct OPFS read.
        }
      }
      const dir = await getPacksDir();
      try {
        const handle = await dir.getFileHandle(filename, { create: false });
        const file = await handle.getFile();
        return file.size;
      } catch {
        return 0;
      }
    },

    async readSlice(filename, offset, length) {
      const dir = await getPacksDir();
      const handle = await dir.getFileHandle(filename, { create: false });
      const file = await handle.getFile();
      return file.slice(offset, offset + length).arrayBuffer();
    },

    async deleteFile(filename) {
      if (!workerUnavailable && worker) {
        try {
          await callWorker('delete', { filename });
          return;
        } catch {
          // Fall through to direct delete.
        }
      }
      const dir = await getPacksDir();
      try {
        await dir.removeEntry(filename);
      } catch {
        // Ignore if file already missing.
      }
    },
  };
}

// --- Combined pack storage facade ------------------------------------------
export function createPackStorage() {
  const idb = createPacksIdb();
  const opfs = createOpfsFileStore();
  // In-memory index of downloaded country ATM bundles: country -> bundle object.
  const bundleCache = new Map();

  async function hydrateBundles() {
    const all = await idb.getAllAtmBundles();
    bundleCache.clear();
    for (const b of all) {
      if (b?.country) bundleCache.set(b.country, b);
    }
    return all;
  }

  // Looks up a tile key (e.g. "11/1307/772") across all downloaded country ATM bundles.
  async function getTileFromDownloadedBundles(tileKey) {
    if (bundleCache.size === 0) {
      await hydrateBundles();
    }
    const byId = new Map();
    let found = false;
    for (const bundle of bundleCache.values()) {
      const list = bundle?.tiles?.[tileKey];
      if (Array.isArray(list)) {
        found = true;
        for (const atm of list) {
          if (atm?.id != null) byId.set(String(atm.id), atm);
        }
      }
    }
    return found ? [...byId.values()] : null;
  }

  return {
    // OPFS file operations
    writeChunk: opfs.writeChunk,
    closeFile: opfs.closeFile,
    getFileSize: opfs.getFileSize,
    readSlice: opfs.readSlice,
    deleteFile: opfs.deleteFile,

    // Storage quota & persistence
    async getStorageEstimate() {
      if (!navigator.storage?.estimate) {
        return { quota: Infinity, usage: 0, free: Infinity };
      }
      const { quota = 0, usage = 0 } = await navigator.storage.estimate();
      return { quota, usage, free: Math.max(0, quota - usage) };
    },
    async requestPersist() {
      if (!navigator.storage?.persist) return false;
      try {
        return await navigator.storage.persist();
      } catch {
        return false;
      }
    },

    // Pack metadata (IndexedDB)
    getPackMeta: idb.getPackMeta,
    getAllPackMeta: idb.getAllPackMeta,
    putPackMeta: idb.putPackMeta,
    deletePackMeta: idb.deletePackMeta,

    // Country ATM bundles (IndexedDB + fast memory mirror)
    hydrateBundles,
    getTileFromDownloadedBundles,
    getAtmBundle: idb.getAtmBundle,
    getAllAtmBundles: idb.getAllAtmBundles,
    async putAtmBundle(bundle) {
      await idb.putAtmBundle(bundle);
      if (bundle?.country) bundleCache.set(bundle.country, bundle);
    },
    async deleteAtmBundle(country) {
      await idb.deleteAtmBundle(country);
      bundleCache.delete(country);
    },
  };
}
