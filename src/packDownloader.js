// Chunked HTTP Range pack downloader & pack manager:
// - Pre-checks free storage (quota - usage >= 1.2x pack size), calls navigator.storage.persist()
//   on the first download, and warns on cellular / saveData connections.
// - Downloads ATM bundle + chunked PMTiles basemap (4 MB chunks) with combined progress %, speed,
//   pause, resume, cancel, and resume-after-reload.
// - Verifies byte size, PMTiles v3 header magic, and incremental SHA-256 via @noble/hashes.
// - Supports removePack() and checkPackUpdates().

import { sha256 } from '@noble/hashes/sha2.js';

export const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks

// Verifies PMTiles v3 header magic: ASCII "PMTiles" + version byte 0x03.
export function hasPmtilesMagic(bytes) {
  if (!bytes || bytes.length < 8) return false;
  return (
    bytes[0] === 0x50 && // P
    bytes[1] === 0x4d && // M
    bytes[2] === 0x54 && // T
    bytes[3] === 0x69 && // i
    bytes[4] === 0x6c && // l
    bytes[5] === 0x65 && // e
    bytes[6] === 0x73 && // s
    bytes[7] === 0x03 // version 3
  );
}

export function bytesToHex(uint8Array) {
  let hex = '';
  for (let i = 0; i < uint8Array.length; i++) {
    hex += uint8Array[i].toString(16).padStart(2, '0');
  }
  return hex;
}

// Compares installed completed packs against catalog.json to detect available updates.
export function checkPackUpdates(installedMetas, catalog) {
  const byId = new Map((catalog?.countries || []).map((c) => [c.id, c]));
  const updates = new Map();

  for (const meta of installedMetas || []) {
    if (!meta || meta.state !== 'completed') continue;
    const cat = byId.get(meta.id);
    if (!cat || cat.status !== 'available') continue;

    const matchingBasemap = (cat.basemap || []).find((b) => b.quality === meta.quality);
    const versionChanged = Boolean(cat.version && meta.version && cat.version !== meta.version);
    const shaChanged = Boolean(matchingBasemap?.sha256 && meta.sha256 && matchingBasemap.sha256 !== meta.sha256);

    updates.set(meta.id, {
      id: meta.id,
      updateAvailable: versionChanged || shaChanged,
      installedVersion: meta.version,
      latestVersion: cat.version,
    });
  }

  return updates;
}

function formatMB(bytes) {
  return (bytes / (1024 * 1024)).toFixed(1);
}

export function createPackDownloader({
  storage,
  fetchFn = (...args) => fetch(...args),
  chunkSize = CHUNK_SIZE,
  getConnectionInfo = () => globalThis.navigator?.connection || null,
  nowFn = () => Date.now(),
  onProgress,
  onStateChange,
  onWarning,
} = {}) {
  const activeJobs = new Map(); // countryId -> { controller, action: null | 'pause' | 'cancel', opfsFile }
  let persistRequested = false;

  async function hashOpfsFileIncremental(filename, totalBytes) {
    const hasher = sha256.create();
    let pos = 0;
    while (pos < totalBytes) {
      const len = Math.min(chunkSize, totalBytes - pos);
      const slice = await storage.readSlice(filename, pos, len);
      const view = new Uint8Array(slice);
      if (view.byteLength === 0) break;
      hasher.update(view);
      pos += view.byteLength;
    }
    return bytesToHex(hasher.digest());
  }

  function emitProgress(meta, speedBps = 0) {
    const total = meta.totalBytes || 1;
    const percent = Math.min(100, Math.round((meta.bytesWritten / total) * 100));
    onProgress?.({
      id: meta.id,
      state: meta.state,
      bytesWritten: meta.bytesWritten,
      totalBytes: meta.totalBytes,
      percent,
      speedBps,
    });
  }

  async function saveAndEmitState(meta, speedBps = 0) {
    await storage.putPackMeta({ ...meta });
    onStateChange?.({ ...meta });
    emitProgress(meta, speedBps);
  }

  async function downloadPack(countryEntry, { quality = 'standard' } = {}) {
    if (!countryEntry || !countryEntry.atm || !countryEntry.basemap?.length) {
      throw new Error(`No downloadable pack available for ${countryEntry?.id || 'unknown'}`);
    }

    const countryId = countryEntry.id;
    if (activeJobs.has(countryId)) {
      throw new Error(`Download already in progress for ${countryId}`);
    }

    const basemap =
      countryEntry.basemap.find((b) => b.quality === quality) || countryEntry.basemap[0];
    const atmInfo = countryEntry.atm;
    const totalBytes = atmInfo.bytes + basemap.bytes;
    const opfsFile = basemap.file.split('/').pop();

    // Check existing metadata for resume (including resume after page reload).
    const existing = await storage.getPackMeta(countryId);
    const canResume = Boolean(
      existing &&
        existing.opfsFile === opfsFile &&
        existing.sha256 === basemap.sha256 &&
        (existing.state === 'paused' || existing.state === 'downloading' || existing.state === 'error')
    );

    let atmDone = canResume ? Boolean(existing.atmDone) : false;
    let basemapOffset = 0;

    if (canResume) {
      const actualSize = await storage.getFileSize(opfsFile);
      basemapOffset = Math.min(existing.basemapBytesWritten || 0, actualSize, basemap.bytes);
    } else if (existing?.opfsFile) {
      // Switching quality or re-downloading a different build -> remove old OPFS file first.
      await storage.deleteFile(existing.opfsFile);
    }

    // 1. Check free space: require >= 1.2x remaining/total pack size.
    const remainingBytes = (atmDone ? 0 : atmInfo.bytes) + Math.max(0, basemap.bytes - basemapOffset);
    const requiredFree = Math.ceil(remainingBytes * 1.2);
    const { free } = await storage.getStorageEstimate();
    if (Number.isFinite(free) && free < requiredFree) {
      throw new Error(
        `Not enough storage space: need ${formatMB(requiredFree)} MB free, only ${formatMB(free)} MB available.`
      );
    }

    // 2. Request persistent storage on first download.
    if (!persistRequested) {
      persistRequested = true;
      await storage.requestPersist();
    }

    // 3. Warn if on cellular or data-saver connection.
    const conn = getConnectionInfo?.();
    if (conn && (conn.saveData === true || conn.type === 'cellular')) {
      onWarning?.({
        countryId,
        reason: 'cellular',
        message: 'You are on a cellular or data-saver connection. Offline packs may use mobile data.',
      });
    }

    const controller = new AbortController();
    const job = { controller, action: null, opfsFile };
    activeJobs.set(countryId, job);

    let meta = {
      id: countryId,
      name: countryEntry.name,
      quality: basemap.quality,
      maxzoom: basemap.maxzoom,
      opfsFile,
      state: 'downloading',
      atmDone,
      atmBytes: atmInfo.bytes,
      basemapTotalBytes: basemap.bytes,
      basemapBytesWritten: basemapOffset,
      bytesWritten: (atmDone ? atmInfo.bytes : 0) + basemapOffset,
      totalBytes,
      etag: canResume ? existing.etag || null : null,
      sha256: basemap.sha256 || null,
      buildDate: basemap.buildDate || null,
      version: countryEntry.version || null,
      downloadedAt: null,
      error: null,
    };

    try {
      await saveAndEmitState(meta, 0);

      // --- Step A: Download & store country ATM bundle --------------------
      if (!atmDone) {
        const atmRes = await fetchFn(atmInfo.file, { signal: controller.signal });
        if (!atmRes.ok) {
          throw new Error(`ATM bundle download failed: HTTP ${atmRes.status}`);
        }
        const atmBuf = await atmRes.arrayBuffer();
        const atmBytesArr = new Uint8Array(atmBuf);

        if (atmInfo.bytes && atmBytesArr.byteLength !== atmInfo.bytes) {
          throw new Error(
            `ATM bundle size mismatch: expected ${atmInfo.bytes}, got ${atmBytesArr.byteLength}`
          );
        }
        if (atmInfo.sha256) {
          const actualAtmSha = bytesToHex(sha256(atmBytesArr));
          if (actualAtmSha !== atmInfo.sha256) {
            throw new Error('ATM bundle SHA-256 checksum mismatch');
          }
        }

        const bundleJson = JSON.parse(new TextDecoder().decode(atmBytesArr));
        await storage.putAtmBundle({ ...bundleJson, country: countryId });

        atmDone = true;
        meta.atmDone = true;
        meta.bytesWritten = atmInfo.bytes + basemapOffset;
        await saveAndEmitState(meta, 0);
      }

      // --- Step B: Chunked HTTP Range download of PMTiles basemap --------
      const dlStartMs = nowFn();
      const startOffset = basemapOffset;

      while (basemapOffset < basemap.bytes) {
        if (job.action === 'pause' || job.action === 'cancel' || controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const end = Math.min(basemapOffset + chunkSize - 1, basemap.bytes - 1);
        const res = await fetchFn(basemap.file, {
          headers: { Range: `bytes=${basemapOffset}-${end}` },
          signal: controller.signal,
        });

        if (res.status !== 206 && !(res.status === 200 && basemapOffset === 0)) {
          throw new Error(`Basemap download failed: HTTP ${res.status}`);
        }

        const etagHeader = res.headers?.get?.('etag');
        if (etagHeader) meta.etag = etagHeader;

        const chunkBuf = await res.arrayBuffer();
        const chunkBytes = new Uint8Array(chunkBuf);
        if (chunkBytes.byteLength === 0) {
          throw new Error('Server returned empty chunk during basemap download');
        }

        const expectedMax = basemap.bytes - basemapOffset;
        if (chunkBytes.byteLength > expectedMax) {
          throw new Error(
            `Size mismatch: received ${chunkBytes.byteLength} bytes, expected at most ${expectedMax}`
          );
        }

        await storage.writeChunk(opfsFile, basemapOffset, chunkBytes);
        basemapOffset += chunkBytes.byteLength;

        const elapsedSec = Math.max(0.05, (nowFn() - dlStartMs) / 1000);
        const speedBps = Math.round((basemapOffset - startOffset) / elapsedSec);

        meta.basemapBytesWritten = basemapOffset;
        meta.bytesWritten = atmInfo.bytes + basemapOffset;
        await saveAndEmitState(meta, speedBps);
      }

      // Flush & close sync write handle before verifying / reading slices.
      await storage.closeFile(opfsFile);

      // --- Step C: Verify byte size, PMTiles header magic, and SHA-256 ---
      meta.state = 'verifying';
      await saveAndEmitState(meta, 0);

      const actualSize = await storage.getFileSize(opfsFile);
      if (actualSize !== basemap.bytes) {
        throw new Error(`Size mismatch: expected ${basemap.bytes} bytes, got ${actualSize}`);
      }

      const headerBuf = await storage.readSlice(opfsFile, 0, 16);
      if (!hasPmtilesMagic(new Uint8Array(headerBuf))) {
        throw new Error('Invalid PMTiles header magic');
      }

      if (basemap.sha256) {
        const digest = await hashOpfsFileIncremental(opfsFile, basemap.bytes);
        if (digest !== basemap.sha256) {
          throw new Error('SHA-256 checksum mismatch');
        }
      }

      meta.state = 'completed';
      meta.downloadedAt = new Date(nowFn()).toISOString();
      meta.error = null;
      await saveAndEmitState(meta, 0);

      return { ...meta };
    } catch (err) {
      await storage.closeFile(opfsFile);

      if (job.action === 'pause') {
        meta.state = 'paused';
        meta.error = null;
        await saveAndEmitState(meta, 0);
        return { ...meta };
      }

      if (job.action === 'cancel') {
        await storage.deleteFile(opfsFile);
        await storage.deleteAtmBundle(countryId);
        await storage.deletePackMeta(countryId);
        onStateChange?.({ id: countryId, state: 'cancelled' });
        return { id: countryId, state: 'cancelled' };
      }

      // Real failure (network error, size mismatch, invalid magic, SHA-256 mismatch):
      // Remove corrupt OPFS file if verification failed or server sent bad chunks.
      if (meta.state === 'verifying' || /mismatch|header|empty chunk/i.test(err?.message || '')) {
        await storage.deleteFile(opfsFile);
        meta.basemapBytesWritten = 0;
        meta.bytesWritten = meta.atmDone ? atmInfo.bytes : 0;
      }

      meta.state = 'error';
      meta.error = err?.message || String(err);
      await saveAndEmitState(meta, 0);
      throw err;
    } finally {
      activeJobs.delete(countryId);
    }
  }

  async function pause(countryId) {
    const job = activeJobs.get(countryId);
    if (!job) return false;
    job.action = 'pause';
    job.controller.abort();
    return true;
  }

  function resume(countryId, countryEntry, opts) {
    return downloadPack(countryEntry, opts);
  }

  async function cancel(countryId) {
    const job = activeJobs.get(countryId);
    if (job) {
      job.action = 'cancel';
      job.controller.abort();
      return true;
    }

    // Also allow cancelling when already paused (no active job running).
    const existing = await storage.getPackMeta(countryId);
    if (existing) {
      if (existing.opfsFile) await storage.deleteFile(existing.opfsFile);
      await storage.deleteAtmBundle(countryId);
      await storage.deletePackMeta(countryId);
      onStateChange?.({ id: countryId, state: 'cancelled' });
      return true;
    }
    return false;
  }

  async function removePack(countryId) {
    if (activeJobs.has(countryId)) {
      await cancel(countryId);
      return;
    }
    const existing = await storage.getPackMeta(countryId);
    if (existing?.opfsFile) {
      await storage.deleteFile(existing.opfsFile);
    }
    await storage.deleteAtmBundle(countryId);
    await storage.deletePackMeta(countryId);
    onStateChange?.({ id: countryId, state: 'removed' });
  }

  function getInstalledPacks() {
    return storage.getAllPackMeta();
  }

  return {
    downloadPack,
    pause,
    resume,
    cancel,
    removePack,
    getInstalledPacks,
  };
}
