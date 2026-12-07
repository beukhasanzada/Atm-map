import { sha256 } from '@noble/hashes/sha2.js';
import { describe, expect, it, vi } from 'vitest';
import {
  createOfflinePackStyle,
  OpfsPmtilesSource,
  registerOpfsPackWithProtocol,
} from './opfsPmtilesSource.js';
import {
  bytesToHex,
  checkPackUpdates,
  createPackDownloader,
  hasPmtilesMagic,
} from './packDownloader.js';
import { checkOfflineCapabilities } from './packStorage.js';

// Builds a fake PMTiles v3 binary buffer of `size` bytes with valid "PMTiles\x03" magic.
function makeFakePmtilesBytes(size = 100) {
  const buf = new Uint8Array(size);
  // "PMTiles" + 0x03
  buf.set([0x50, 0x4d, 0x54, 0x69, 0x6c, 0x65, 0x73, 0x03], 0);
  for (let i = 8; i < size; i++) {
    buf[i] = (i * 31) & 0xff;
  }
  return buf;
}

function makeFakeCatalogEntry(pmtilesBytes, { version = '2026-12-05', id = 'AZE' } = {}) {
  const bundleObj = {
    country: id,
    generated: '2026-12-05T00:00:00Z',
    count: 1,
    tiles: {
      '11/1307/772': [{ id: 'n1', lat: 40.3777, lng: 49.8516, name: 'Test ATM', bank: 'ABB', bankKey: 'abb' }],
    },
  };
  const atmBytes = new TextEncoder().encode(JSON.stringify(bundleObj));
  const atmSha = bytesToHex(sha256(atmBytes));
  const bmSha = bytesToHex(sha256(pmtilesBytes));

  return {
    atmBytes,
    pmtilesBytes,
    entry: {
      id,
      name: id === 'AZE' ? 'Azerbaijan' : 'Turkey',
      status: 'available',
      version,
      basemap: [
        {
          quality: 'standard',
          file: `/packs/basemap-${id}-z13-20261203.pmtiles`,
          bytes: pmtilesBytes.byteLength,
          maxzoom: 13,
          buildDate: '20261203',
          sha256: bmSha,
        },
      ],
      atm: {
        file: `/packs/atm-${id}.json`,
        bytes: atmBytes.byteLength,
        count: 1,
        generated: bundleObj.generated,
        sha256: atmSha,
      },
    },
  };
}

// In-memory mock implementing the createPackStorage() interface.
function createMockStorage({ freeBytes = 50 * 1024 * 1024 } = {}) {
  const files = new Map(); // filename -> Uint8Array
  const packs = new Map(); // countryId -> meta
  const bundles = new Map(); // countryId -> bundle
  let persistCalls = 0;

  return {
    files,
    packs,
    bundles,
    getPersistCalls: () => persistCalls,

    async writeChunk(filename, offset, uint8Array) {
      const existing = files.get(filename) || new Uint8Array(0);
      const neededLen = Math.max(existing.byteLength, offset + uint8Array.byteLength);
      const next = new Uint8Array(neededLen);
      next.set(existing, 0);
      next.set(uint8Array, offset);
      files.set(filename, next);
    },
    async closeFile() {},
    async getFileSize(filename) {
      return files.get(filename)?.byteLength || 0;
    },
    async readSlice(filename, offset, length) {
      const f = files.get(filename);
      if (!f) throw new Error(`File missing: ${filename}`);
      return f.slice(offset, offset + length).buffer;
    },
    async deleteFile(filename) {
      files.delete(filename);
    },
    async getStorageEstimate() {
      return { quota: freeBytes, usage: 0, free: freeBytes };
    },
    async requestPersist() {
      persistCalls++;
      return true;
    },
    async getPackMeta(id) {
      return packs.get(id) ? { ...packs.get(id) } : null;
    },
    async getAllPackMeta() {
      return [...packs.values()].map((m) => ({ ...m }));
    },
    async putPackMeta(meta) {
      packs.set(meta.id, { ...meta });
    },
    async deletePackMeta(id) {
      packs.delete(id);
    },
    async getAtmBundle(country) {
      return bundles.get(country) || null;
    },
    async putAtmBundle(bundle) {
      bundles.set(bundle.country, bundle);
    },
    async deleteAtmBundle(country) {
      bundles.delete(country);
    },
  };
}

// Builds a mocked fetch supporting HTTP Range requests (206 Partial Content).
function createMockFetch(atmBytes, pmtilesBytes, { onRangeChunk, overrideSize } = {}) {
  return vi.fn(async (url, opts = {}) => {
    if (url.endsWith('.json')) {
      return {
        ok: true,
        status: 200,
        async arrayBuffer() {
          return atmBytes.slice().buffer;
        },
      };
    }

    if (url.endsWith('.pmtiles')) {
      const rangeHeader = opts.headers?.Range || '';
      const m = rangeHeader.match(/bytes=(\d+)-(\d+)/);
      const start = m ? Number(m[1]) : 0;
      const end = m ? Number(m[2]) : pmtilesBytes.byteLength - 1;

      if (onRangeChunk) {
        await onRangeChunk({ start, end, signal: opts.signal });
      }

      if (opts.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const slice =
        typeof overrideSize === 'number'
          ? pmtilesBytes.slice(start, Math.min(end + 1, overrideSize))
          : pmtilesBytes.slice(start, end + 1);

      return {
        ok: true,
        status: 206,
        headers: new Map([['etag', '"mock-etag"']]),
        async arrayBuffer() {
          return slice.buffer;
        },
      };
    }

    return { ok: false, status: 404 };
  });
}

describe('checkOfflineCapabilities', () => {
  it('returns unsupported message when not in a secure context or OPFS missing', () => {
    const insecure = checkOfflineCapabilities({
      isSecureContext: false,
      navigator: { storage: { getDirectory: () => {} } },
    });
    expect(insecure.supported).toBe(false);
    expect(insecure.reason).toBe('Offline packs need HTTPS or localhost');

    const noOpfs = checkOfflineCapabilities({
      isSecureContext: true,
      navigator: { storage: {} },
    });
    expect(noOpfs.supported).toBe(false);
    expect(noOpfs.reason).toBe('Offline packs need HTTPS or localhost');

    const ok = checkOfflineCapabilities({
      isSecureContext: true,
      navigator: {
        storage: { getDirectory: () => {}, estimate: () => {}, persist: () => {} },
      },
    });
    expect(ok.supported).toBe(true);
    expect(ok.reason).toBeNull();
  });
});

describe('createPackDownloader', () => {
  it('downloads ATM bundle + chunked PMTiles, verifies magic & SHA-256, and persists', async () => {
    const pmBytes = makeFakePmtilesBytes(100);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes);
    const storage = createMockStorage();
    const fetchFn = createMockFetch(atmBytes, pmBytes);
    const progressEvents = [];

    const downloader = createPackDownloader({
      storage,
      fetchFn,
      chunkSize: 32, // 4 chunks (32, 32, 32, 4)
      getConnectionInfo: () => ({ type: 'wifi', saveData: false }),
      onProgress: (p) => progressEvents.push(p),
    });

    const result = await downloader.downloadPack(entry, { quality: 'standard' });

    expect(result.state).toBe('completed');
    expect(storage.getPersistCalls()).toBe(1);
    expect(progressEvents.at(-1).percent).toBe(100);
    expect(await storage.getFileSize(result.opfsFile)).toBe(100);
    expect(storage.bundles.get('AZE').count).toBe(1);
    expect(hasPmtilesMagic(pmBytes)).toBe(true);
  });

  it('warns when navigator.connection is cellular or saveData', async () => {
    const pmBytes = makeFakePmtilesBytes(64);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes);
    const storage = createMockStorage();
    const warnings = [];

    const downloader = createPackDownloader({
      storage,
      fetchFn: createMockFetch(atmBytes, pmBytes),
      chunkSize: 64,
      getConnectionInfo: () => ({ type: 'cellular', saveData: true }),
      onWarning: (w) => warnings.push(w),
    });

    await downloader.downloadPack(entry);
    expect(warnings).toHaveLength(1);
    expect(warnings[0].reason).toBe('cellular');
  });

  it('rejects immediately without network calls when free space < 1.2x pack size', async () => {
    const pmBytes = makeFakePmtilesBytes(1000);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes);
    const storage = createMockStorage({ freeBytes: 900 }); // < 1.2 * (1000 + atm)
    const fetchFn = createMockFetch(atmBytes, pmBytes);

    const downloader = createPackDownloader({ storage, fetchFn, chunkSize: 256 });
    await expect(downloader.downloadPack(entry)).rejects.toThrow(/Not enough storage space/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('pauses mid-download and resumes from the next chunk without re-fetching earlier chunks', async () => {
    const pmBytes = makeFakePmtilesBytes(100);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes);
    const storage = createMockStorage();
    const requestedRanges = [];

    let downloader;
    let pausedOnce = false;
    const fetchFn = createMockFetch(atmBytes, pmBytes, {
      onRangeChunk: async ({ start, end }) => {
        requestedRanges.push(`${start}-${end}`);
        // Pause once right after the first chunk completes (during second chunk request).
        if (!pausedOnce && start === 40) {
          pausedOnce = true;
          await downloader.pause('AZE');
        }
      },
    });

    downloader = createPackDownloader({
      storage,
      fetchFn,
      chunkSize: 40, // chunks: 0-39, 40-79, 80-99
    });

    const pausedMeta = await downloader.downloadPack(entry);
    expect(pausedMeta.state).toBe('paused');
    expect(pausedMeta.basemapBytesWritten).toBe(40);
    expect(await storage.getFileSize(pausedMeta.opfsFile)).toBe(40);

    // Resume: must ask for 40-79 and 80-99, never 0-39 again!
    const completedMeta = await downloader.resume('AZE', entry);
    expect(completedMeta.state).toBe('completed');
    expect(requestedRanges).toEqual(['0-39', '40-79', '40-79', '80-99']);
  });

  it('resumes after a simulated page reload using persisted IndexedDB + OPFS state', async () => {
    const pmBytes = makeFakePmtilesBytes(90);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes);
    const storage = createMockStorage();

    // First session pauses after chunk 0 (0-29).
    let d1;
    const fetch1 = createMockFetch(atmBytes, pmBytes, {
      onRangeChunk: async ({ start }) => {
        if (start === 30) await d1.pause('AZE');
      },
    });
    d1 = createPackDownloader({ storage, fetchFn: fetch1, chunkSize: 30 });
    const paused = await d1.downloadPack(entry);
    expect(paused.state).toBe('paused');

    // Simulate page reload: brand-new downloader sharing the same storage!
    const reloadedRanges = [];
    const fetch2 = createMockFetch(atmBytes, pmBytes, {
      onRangeChunk: async ({ start, end }) => {
        reloadedRanges.push(`${start}-${end}`);
      },
    });
    const d2 = createPackDownloader({ storage, fetchFn: fetch2, chunkSize: 30 });

    const installed = await d2.getInstalledPacks();
    expect(installed).toHaveLength(1);
    expect(installed[0].bytesWritten).toBe(entry.atm.bytes + 30);

    const finished = await d2.resume('AZE', entry);
    expect(finished.state).toBe('completed');
    // Did NOT re-download ATM JSON or chunk 0-29!
    expect(reloadedRanges).toEqual(['30-59', '60-89']);
  });

  it('deletes partial OPFS file, ATM bundle, and metadata on cancel', async () => {
    const pmBytes = makeFakePmtilesBytes(100);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes);
    const storage = createMockStorage();

    let downloader;
    const fetchFn = createMockFetch(atmBytes, pmBytes, {
      onRangeChunk: async ({ start }) => {
        if (start === 40) await downloader.cancel('AZE');
      },
    });

    downloader = createPackDownloader({ storage, fetchFn, chunkSize: 40 });
    const res = await downloader.downloadPack(entry);

    expect(res.state).toBe('cancelled');
    expect(storage.files.size).toBe(0);
    expect(storage.bundles.size).toBe(0);
    expect(storage.packs.size).toBe(0);
  });

  it('rejects and deletes corrupt OPFS file on size mismatch', async () => {
    const pmBytes = makeFakePmtilesBytes(100);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes);
    const storage = createMockStorage();
    // Server claims 100 bytes in catalog but only sends 80 bytes -> empty chunk / size mismatch.
    const fetchFn = createMockFetch(atmBytes, pmBytes, { overrideSize: 80 });

    const downloader = createPackDownloader({ storage, fetchFn, chunkSize: 50 });
    await expect(downloader.downloadPack(entry)).rejects.toThrow();

    expect(storage.files.size).toBe(0);
    const meta = await storage.getPackMeta('AZE');
    expect(meta.state).toBe('error');
  });

  it('removes installed pack cleanly and detects catalog version updates', async () => {
    const pmBytes = makeFakePmtilesBytes(64);
    const { atmBytes, entry } = makeFakeCatalogEntry(pmBytes, { version: '2026-12-04' });
    const storage = createMockStorage();

    const downloader = createPackDownloader({
      storage,
      fetchFn: createMockFetch(atmBytes, pmBytes),
      chunkSize: 64,
    });

    await downloader.downloadPack(entry);
    const newerCatalog = {
      version: '2026-12-10',
      countries: [{ ...entry, version: '2026-12-10' }],
    };
    const updates = checkPackUpdates(await downloader.getInstalledPacks(), newerCatalog);
    expect(updates.get('AZE').updateAvailable).toBe(true);

    await downloader.removePack('AZE');
    expect(storage.files.size).toBe(0);
    expect(storage.bundles.size).toBe(0);
    expect(storage.packs.size).toBe(0);
  });
});

describe('OpfsPmtilesSource & createOfflinePackStyle', () => {
  it('reads byte slices from OPFS and registers with pmtiles Protocol', async () => {
    const storage = createMockStorage();
    const pmBytes = makeFakePmtilesBytes(64);
    await storage.writeChunk('basemap-AZE-z13-20261203.pmtiles', 0, pmBytes);

    const mockProtocol = { tiles: new Map(), add(p) { this.tiles.set(p.source.getKey(), p); } };
    const key = registerOpfsPackWithProtocol(
      mockProtocol,
      { id: 'AZE', opfsFile: 'basemap-AZE-z13-20261203.pmtiles' },
      storage
    );

    const source = new OpfsPmtilesSource(key, 'basemap-AZE-z13-20261203.pmtiles', storage);
    const slice = await source.getBytes(0, 8);
    expect(hasPmtilesMagic(new Uint8Array(slice.data))).toBe(true);
    expect(mockProtocol.tiles.has(key)).toBe(true);
  });

  it('builds non-overlapping world-low (maxzoom <= 5) + multi-country (minzoom >= 5) style', () => {
    const style = createOfflinePackStyle({
      origin: 'http://localhost:5173',
      downloadedPacks: [
        { id: 'AZE', opfsFile: 'basemap-AZE-z13-20261203.pmtiles' },
        { id: 'TUR', opfsFile: 'basemap-TUR-z13-20261203.pmtiles' },
      ],
    });

    expect(style.sources.world.url).toBe('pmtiles://http://localhost:5173/tiles/world-low.pmtiles');
    expect(style.sources['pack-AZE'].url).toBe('pmtiles://opfs-pack/AZE/basemap-AZE-z13-20261203.pmtiles');
    expect(style.sources['pack-TUR'].url).toBe('pmtiles://opfs-pack/TUR/basemap-TUR-z13-20261203.pmtiles');

    const worldLayers = style.layers.filter((l) => l.id.startsWith('world-'));
    const azeLayers = style.layers.filter((l) => l.id.endsWith('-AZE'));
    const turLayers = style.layers.filter((l) => l.id.endsWith('-TUR'));

    expect(worldLayers.length).toBeGreaterThan(0);
    expect(azeLayers.length).toBeGreaterThan(0);
    expect(turLayers.length).toBeGreaterThan(0);

    for (const l of worldLayers) expect(l.maxzoom).toBeLessThanOrEqual(5);
    for (const l of [...azeLayers, ...turLayers]) expect(l.minzoom).toBeGreaterThanOrEqual(5);
  });
});
