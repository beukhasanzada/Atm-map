// Static ATM tile loader (replaces public Overpass as the default ATM source).
// Fetches Web Mercator z11/z13 JSON tiles from ATM_TILES_BASE_URL ("/atm-tiles") in parallel,
// checks downloaded offline country bundles first, then IndexedDB cache, then HTTP.
//
// Old Overpass code in src/atmSource.js is kept behind ENABLE_OVERPASS_FALLBACK = false.

import { filterByRadius } from './geo.js';
import { getTilesForRadius } from './tileMath.js';

export const ATM_TILES_BASE_URL = '/atm-tiles';
export const ENABLE_OVERPASS_FALLBACK = false;
export const AUTO_RINGS_KM = [1, 2, 5, 10, 20];
export const AUTO_TARGET_COUNT = 15;

const DB_NAME = 'atm-map-static-tiles-cache';
const STORE_NAME = 'tiles';
const TILE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// --- IndexedDB tile cache (swappable in Vitest) ----------------------------
export function createTileIdbCache() {
  let dbPromise = null;

  function openDb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    return dbPromise;
  }

  return {
    async get(key) {
      const db = await openDb();
      if (!db) return null;
      return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    },
    async put(entry) {
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(entry);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    },
    async clear() {
      const db = await openDb();
      if (!db) return;
      return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    },
  };
}

// --- Public static tile source ---------------------------------------------
export function createStaticAtmSource({
  baseUrl = ATM_TILES_BASE_URL,
  fetchFn = (...args) => fetch(...args),
  tileCache = createTileIdbCache(),
  // Optional Phase 3 hook: (tileKey) => Promise<Array | null> from downloaded country ATM bundles.
  getBundleTile = async () => null,
  // Optional fallback local tiles (e.g. data/atms.json) if offline and no bundle downloaded yet.
  getFallbackLocalAtms = () => [],
  nowFn = () => Date.now(),
  targetCount = AUTO_TARGET_COUNT,
  onResult,
  onLoadingChange,
} = {}) {
  let online = true;
  let activeRequestId = 0;
  let indexTileSet = null; // Set of known non-empty tile keys from index.json
  const memTileCache = new Map(); // Fast in-memory session cache: key -> atms[]

  async function ensureIndex() {
    if (indexTileSet) return indexTileSet;
    if (!online) return null;

    try {
      const res = await fetchFn(`${baseUrl}/index.json`);
      if (!res.ok) return null;
      const data = await res.json();
      indexTileSet = new Set(data.tiles || []);
      return indexTileSet;
    } catch {
      return null;
    }
  }

  // Loads a single tile key from: 1) downloaded country bundle -> 2) memory/IDB cache -> 3) HTTP.
  async function loadTile(key) {
    // 1. Downloaded offline country bundle (Phase 3) takes priority.
    const bundleAtms = await getBundleTile(key);
    if (Array.isArray(bundleAtms)) {
      return { atms: bundleAtms, origin: 'bundle', exists: true };
    }

    // Offline: only use downloaded bundles (never hit network).
    if (!online) {
      return { atms: [], origin: 'offline', exists: false };
    }

    // 2. Fast in-memory cache.
    if (memTileCache.has(key)) {
      return { atms: memTileCache.get(key), origin: 'cache', exists: true };
    }

    // 3. IndexedDB tile cache.
    const cached = await tileCache.get(key);
    if (cached && nowFn() - cached.timestamp <= TILE_TTL_MS) {
      memTileCache.set(key, cached.atms);
      return { atms: cached.atms, origin: 'cache', exists: true };
    }

    // 4. Check index.json to avoid unnecessary 404 requests for empty tiles.
    if (indexTileSet && !indexTileSet.has(key)) {
      return { atms: [], origin: 'empty', exists: false };
    }

    // 5. Fetch static JSON tile over HTTP (browser HTTP cache also applies).
    try {
      const res = await fetchFn(`${baseUrl}/${key}.json`);
      if (res.status === 404) {
        return { atms: [], origin: 'empty', exists: false };
      }
      if (!res.ok) {
        return { atms: [], origin: 'error', exists: false };
      }
      const atms = await res.json();
      memTileCache.set(key, atms);
      await tileCache.put({ key, timestamp: nowFn(), atms });
      return { atms, origin: 'network', exists: true };
    } catch {
      return { atms: [], origin: 'error', exists: false };
    }
  }

  // Resolves intersecting z11 (and any z13 subdivided) tile keys for (center, radiusKm).
  function getKeysForRadius(center, radiusKm) {
    const z11 = getTilesForRadius(center, radiusKm, 11).map((t) => t.key);
    const z13 = indexTileSet
      ? getTilesForRadius(center, radiusKm, 13)
          .map((t) => t.key)
          .filter((k) => indexTileSet.has(k))
      : [];
    return [...new Set([...z11, ...z13])];
  }

  // Loads ATMs around `center` for `radiusMode` ('auto' | 1 | 2 | 5 | 10 | 20).
  async function loadForReference(center, radiusMode = 'auto') {
    const reqId = ++activeRequestId;
    const t0 = nowFn();
    onLoadingChange?.(true);

    try {
      await ensureIndex();
      if (reqId !== activeRequestId) return;

      const isAuto = radiusMode === 'auto';
      const rings = isAuto ? AUTO_RINGS_KM : [Number(radiusMode)];

      const byId = new Map();
      const loadedKeys = new Set();
      const originCounts = { bundle: 0, cache: 0, network: 0 };
      let anyTileExisted = false;
      let chosenKm = rings[rings.length - 1];

      for (const ringKm of rings) {
        if (reqId !== activeRequestId) return;
        chosenKm = ringKm;

        const keys = getKeysForRadius(center, ringKm).filter((k) => !loadedKeys.has(k));
        if (keys.length > 0) {
          const results = await Promise.all(keys.map((k) => loadTile(k)));
          if (reqId !== activeRequestId) return;

          for (let i = 0; i < keys.length; i++) {
            loadedKeys.add(keys[i]);
            const r = results[i];
            if (r.exists) anyTileExisted = true;
            if (r.origin === 'bundle') originCounts.bundle++;
            else if (r.origin === 'cache') originCounts.cache++;
            else if (r.origin === 'network') originCounts.network++;

            for (const atm of r.atms) {
              byId.set(atm.id, atm);
            }
          }
        }

        // If offline and no downloaded bundle covered this area, include fallback local ATMs.
        if (!online && !anyTileExisted) {
          for (const atm of getFallbackLocalAtms()) {
            byId.set(atm.id, atm);
          }
        }

        const inRing = filterByRadius([...byId.values()], center, ringKm);
        if (isAuto && inRing.length >= targetCount) {
          break;
        }
      }

      if (reqId !== activeRequestId) return;

      const allLoaded = [...byId.values()];
      const inRadius = filterByRadius(allLoaded, center, chosenKm);
      const ms = Math.max(0, nowFn() - t0);

      // Determine primary source label for debug panel.
      const sourceParts = [];
      if (originCounts.bundle > 0) sourceParts.push(`bundle:${originCounts.bundle}`);
      if (originCounts.cache > 0) sourceParts.push(`cache:${originCounts.cache}`);
      if (originCounts.network > 0) sourceParts.push(`network:${originCounts.network}`);
      const sourceSummary =
        sourceParts.length > 0
          ? sourceParts.join(', ')
          : online
            ? 'no tiles'
            : 'local fallback';

      onResult?.({
        atms: allLoaded,
        ringKm: chosenKm,
        noTileData: online && !anyTileExisted && inRadius.length === 0,
        meta: {
          radiusKm: chosenKm,
          ms,
          count: inRadius.length,
          tilesLoaded: originCounts.bundle + originCounts.cache + originCounts.network,
          source: sourceSummary,
          origins: originCounts,
        },
      });
    } finally {
      if (reqId === activeRequestId) {
        onLoadingChange?.(false);
      }
    }
  }

  function setOnline(isOnline) {
    online = isOnline;
  }

  async function clearCache() {
    memTileCache.clear();
    indexTileSet = null;
    await tileCache.clear();
  }

  return {
    loadForReference,
    setOnline,
    clearCache,
  };
}
