// Web Worker for fast OPFS writes using FileSystemSyncAccessHandle.
// Main thread sends chunk writes with byte offsets; worker keeps the handle open
// during active downloads and closes it on pause/finish/cancel so reads are unlocked.

const PACKS_DIR = 'packs';
const openHandles = new Map(); // filename -> FileSystemSyncAccessHandle

async function getPacksDir() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(PACKS_DIR, { create: true });
}

async function getSyncHandle(filename) {
  let handle = openHandles.get(filename);
  if (handle) return handle;

  const dir = await getPacksDir();
  const fileHandle = await dir.getFileHandle(filename, { create: true });
  if (typeof fileHandle.createSyncAccessHandle !== 'function') {
    throw new Error('NO_SYNC_ACCESS_HANDLE');
  }
  handle = await fileHandle.createSyncAccessHandle();
  openHandles.set(filename, handle);
  return handle;
}

function closeSyncHandle(filename) {
  const handle = openHandles.get(filename);
  if (!handle) return;
  try {
    handle.flush();
    handle.close();
  } finally {
    openHandles.delete(filename);
  }
}

self.onmessage = async (event) => {
  const { id, op, filename, offset, data } = event.data;

  try {
    if (op === 'write') {
      const handle = await getSyncHandle(filename);
      const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
      const written = handle.write(bytes, { at: offset });
      self.postMessage({ id, ok: true, result: written });
      return;
    }

    if (op === 'close') {
      closeSyncHandle(filename);
      self.postMessage({ id, ok: true, result: true });
      return;
    }

    if (op === 'size') {
      const existing = openHandles.get(filename);
      if (existing) {
        self.postMessage({ id, ok: true, result: existing.getSize() });
        return;
      }
      const dir = await getPacksDir();
      try {
        const fileHandle = await dir.getFileHandle(filename, { create: false });
        const file = await fileHandle.getFile();
        self.postMessage({ id, ok: true, result: file.size });
      } catch {
        self.postMessage({ id, ok: true, result: 0 });
      }
      return;
    }

    if (op === 'delete') {
      closeSyncHandle(filename);
      const dir = await getPacksDir();
      try {
        await dir.removeEntry(filename);
      } catch {
        // Ignore if file already doesn't exist.
      }
      self.postMessage({ id, ok: true, result: true });
      return;
    }

    throw new Error(`Unknown OPFS worker op: ${op}`);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
