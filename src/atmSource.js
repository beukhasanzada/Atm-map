// Reference-point Overpass ATM source with expanding ring search and diagnostics.
// Replace this file later if you switch to your own backend API.
//
// Features:
// - Auto mode ("nearest 15"): searches 1 -> 2 -> 5 -> 10 km and stops as soon as >= 15 ATMs
//   are found within the current ring, delivering results progressively after each ring.
// - Fixed modes (1, 2, 5 km): searches that fixed radius (progressive 2 -> 5 km for 5 km).
// - Skips network for any ring that fits completely inside the downloaded region bbox.
// - Races 3 global public Overpass mirrors with Promise.any + AbortController.
// - Validates Overpass `remark` for runtime/timeout errors: still shows valid elements,
//   marks them "possibly incomplete", and never caches incomplete or failed responses.
// - Collects per-mirror failure reasons (HTTP status, timeout, CORS/network, invalid JSON).
// - Includes testMirrors(center) for the Debug panel "Test mirrors" button.

import { haversineMeters } from './geo.js';

export const OVERPASS_MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

export const AUTO_TARGET_COUNT = 15;
export const AUTO_RINGS_KM = [1, 2, 5, 10];

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const CACHE_REUSE_METERS = 150;
const RING_TIMEOUT_MS = 12000; // 12 s timeout per ring attempt (fits maps.mail.ru's 8-11 s latency)
const TOTAL_BUDGET_MS = 20000; // 20 s hard cap so spinner never runs forever
const MAX_RETRIES = 2;
const DB_NAME = 'atm-map-around-cache';
const STORE_NAME = 'queries';

const REMARK_ERROR_RE = /runtime error|timed out/i;

// --- Default IndexedDB cache store (swappable in unit tests) ---------------
export function createIndexedDbCacheStore() {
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
    async getAll() {
      const db = await openDb();
      if (!db) return [];
      return new Promise((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => resolve([]);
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

// --- Pure helpers ----------------------------------------------------------
export function buildCacheKey(center, radiusKm) {
  return `${center.lat.toFixed(3)}:${center.lng.toFixed(3)}:${radiusKm}`;
}

// Fast Overpass QL bounding-box query for nodes + ways (much faster than nwr + around;
// exact circular distance filtering is applied in src/geo.js).
export function buildAroundQuery(center, radiusKm) {
  const dLat = (radiusKm * 1000) / 111320;
  const dLng = (radiusKm * 1000) / (111320 * Math.cos((center.lat * Math.PI) / 180));
  const s = (center.lat - dLat).toFixed(5);
  const w = (center.lng - dLng).toFixed(5);
  const n = (center.lat + dLat).toFixed(5);
  const e = (center.lng + dLng).toFixed(5);
  return `[out:json][timeout:12];(node["amenity"="atm"](${s},${w},${n},${e});way["amenity"="atm"](${s},${w},${n},${e}););out center tags qt;`;
}

export function isCircleInsideBbox(center, radiusKm, bbox) {
  if (!bbox) return false;
  const [[west, south], [east, north]] = bbox;
  const dLat = (radiusKm * 1000) / 111320;
  const dLng = (radiusKm * 1000) / (111320 * Math.cos((center.lat * Math.PI) / 180));
  return (
    center.lat - dLat >= south &&
    center.lat + dLat <= north &&
    center.lng - dLng >= west &&
    center.lng + dLng <= east
  );
}

export function parseOverpassElements(elements) {
  const results = [];

  for (const el of elements) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;

    const tags = el.tags || {};
    const operator = tags.operator?.trim();
    const brand = tags.brand?.trim();
    const rawName = tags.name?.trim();

    const bank = operator || brand || rawName || 'Unknown';
    const name = rawName || (bank !== 'Unknown' ? `${bank} ATM` : 'ATM');
    const openingHours = tags.opening_hours?.trim() || null;
    const is24h = openingHours ? /^24\s*\/\s*7$/i.test(openingHours) : null;

    const atm = {
      osmId: `${el.type}/${el.id}`,
      name,
      bank,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
    };

    if (openingHours !== null) atm.opening_hours = openingHours;
    if (is24h !== null) atm.is24h = is24h;

    results.push(atm);
  }

  return results;
}

function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Aborted'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('Aborted'));
      },
      { once: true }
    );
  });
}

// --- Single mirror query with structured failure classification ------------
async function querySingleMirror(url, query, { fetchFn, signal, timeoutMs, nowFn }) {
  const mirror = new URL(url).hostname;
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (signal?.aborted) {
    controller.abort();
    const err = new Error('Aborted');
    err.mirrorReport = { mirror, reason: 'aborted', ms: 0 };
    throw err;
  }
  signal?.addEventListener('abort', onParentAbort, { once: true });

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const startMs = nowFn();

  try {
    let response;
    try {
      response = await fetchFn(url, {
        method: 'POST',
        body: new URLSearchParams({ data: query }),
        signal: controller.signal,
      });
    } catch (fetchErr) {
      const ms = Math.max(0, nowFn() - startMs);
      let reason = 'CORS or blocked (network error)';
      if (timedOut) {
        reason = 'timeout';
      } else if (signal?.aborted || fetchErr?.name === 'AbortError') {
        reason = 'aborted';
      }
      const err = new Error(`${mirror}: ${reason}`);
      err.mirrorReport = { mirror, reason, ms };
      throw err;
    }

    const ms = Math.max(0, nowFn() - startMs);

    if (!response.ok) {
      const reason = `HTTP ${response.status}`;
      const err = new Error(`${mirror}: ${reason}`);
      err.status = response.status;
      err.mirrorReport = { mirror, reason, ms };
      throw err;
    }

    let text;
    try {
      text = await response.text();
    } catch {
      const reason = timedOut ? 'timeout' : 'CORS or blocked (network error)';
      const err = new Error(`${mirror}: ${reason}`);
      err.mirrorReport = { mirror, reason, ms: Math.max(0, nowFn() - startMs) };
      throw err;
    }

    let data;
    try {
      if (!text.trim().startsWith('{')) throw new Error('Not JSON');
      data = JSON.parse(text);
    } catch {
      const reason = 'invalid JSON / runtime error remark';
      const err = new Error(`${mirror}: ${reason}`);
      err.mirrorReport = { mirror, reason, ms: Math.max(0, nowFn() - startMs) };
      throw err;
    }

    const remark = typeof data.remark === 'string' ? data.remark : '';
    const hasErrorRemark = REMARK_ERROR_RE.test(remark);
    const atms = parseOverpassElements(data.elements || []);
    const totalMs = Math.max(0, nowFn() - startMs);

    // If Overpass returned a runtime/timeout remark with NO valid elements, treat as failed
    // so another mirror in the race can still win.
    if (hasErrorRemark && atms.length === 0) {
      const reason = 'invalid JSON / runtime error remark';
      const err = new Error(`${mirror}: ${reason}`);
      err.mirrorReport = { mirror, reason, ms: totalMs };
      throw err;
    }

    return {
      atms,
      mirror,
      ms: totalMs,
      incomplete: hasErrorRemark, // True when remark says runtime error/timed out but elements exist
      remark,
    };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

// --- Racing Overpass mirrors with independent per-mirror retries -----------
// Each mirror retries fast 429/504 errors on its own without waiting for slow/hung mirrors!
async function fetchRingWithRetry(
  query,
  parentSignal,
  { mirrors, fetchFn, ringTimeoutMs, retryBaseMs, deadlineMs, nowFn }
) {
  const raceControllers = mirrors.map(() => new AbortController());
  const mirrorReportsByHost = new Map();

  const onParentAbort = () => {
    for (const c of raceControllers) c.abort();
  };
  if (parentSignal?.aborted) {
    onParentAbort();
    throw new Error('Aborted');
  }
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const mirrorTasks = mirrors.map(async (url, idx) => {
      const host = new URL(url).hostname;
      let delayMs = retryBaseMs;
      let lastErr;

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        const remainingMs = deadlineMs - nowFn();
        if (remainingMs <= 200 || raceControllers[idx].signal.aborted) {
          const err = lastErr || new Error(`${host}: timeout`);
          if (!mirrorReportsByHost.has(host)) {
            mirrorReportsByHost.set(host, { mirror: host, reason: 'timeout', ms: 0 });
          }
          throw err;
        }

        const attemptTimeout = Math.min(ringTimeoutMs, remainingMs);

        try {
          const res = await querySingleMirror(url, query, {
            fetchFn,
            signal: raceControllers[idx].signal,
            timeoutMs: attemptTimeout,
            nowFn,
          });
          // First valid response wins -> abort all other mirrors immediately!
          raceControllers.forEach((c, i) => {
            if (i !== idx) c.abort();
          });
          return res;
        } catch (err) {
          lastErr = err;
          if (err?.mirrorReport) {
            mirrorReportsByHost.set(host, err.mirrorReport);
          }

          // Don't retry if aborted by winner/parent, or if non-retryable (e.g. broken HTML / CORS).
          if (raceControllers[idx].signal.aborted) throw err;
          const isRetryable = RETRYABLE_STATUSES.has(err?.status) || err?.mirrorReport?.reason === 'timeout';
          if (!isRetryable || attempt === MAX_RETRIES) throw err;

          const waitMs = Math.min(delayMs, Math.max(0, deadlineMs - nowFn() - 500));
          if (waitMs <= 0) throw err;
          await abortableSleep(waitMs, raceControllers[idx].signal);
          delayMs *= 2;
        }
      }

      throw lastErr || new Error(`${host}: failed`);
    });

    return await Promise.any(mirrorTasks);
  } catch (aggErr) {
    const err = new Error('All mirrors failed');
    err.mirrorReports = [...mirrorReportsByHost.values()];
    err.cause = aggErr;
    throw err;
  } finally {
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

// --- Public controller -----------------------------------------------------
export function createOverpassAtmSource({
  preloadedBbox = null,
  getLocalCountInRadius = () => 0,
  mirrors = OVERPASS_MIRRORS,
  fetchFn = (...args) => fetch(...args),
  cacheStore = createIndexedDbCacheStore(),
  nowFn = () => Date.now(),
  ringTimeoutMs = RING_TIMEOUT_MS,
  totalBudgetMs = TOTAL_BUDGET_MS,
  retryBaseMs = 2000,
  targetCount = AUTO_TARGET_COUNT,
  onRingResult,
  onError,
  onLoadingChange,
} = {}) {
  let activeRequestId = 0;
  let activeController = null;
  let enabled = true;

  async function findReusableCache(center, radiusKm) {
    const entries = await cacheStore.getAll();
    const now = nowFn();
    let best = null;
    let bestDist = Infinity;

    for (const entry of entries) {
      if (!entry || now - entry.timestamp > CACHE_TTL_MS) continue;
      if (entry.radiusKm < radiusKm) continue;
      const dist = haversineMeters(center.lat, center.lng, entry.lat, entry.lng);
      if (dist <= CACHE_REUSE_METERS && dist < bestDist) {
        best = entry;
        bestDist = dist;
      }
    }

    return best;
  }

  async function loadForReference(center, radiusMode = 'auto') {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }

    const reqId = ++activeRequestId;
    const isAuto = radiusMode === 'auto';
    const rings = isAuto
      ? AUTO_RINGS_KM
      : radiusMode > 2
        ? [2, radiusMode]
        : [radiusMode];

    if (!enabled) {
      onLoadingChange?.(false);
      let chosenKm = rings[rings.length - 1];
      if (isAuto) {
        for (const r of rings) {
          chosenKm = r;
          if (getLocalCountInRadius(center, r) >= targetCount) break;
        }
      }
      const localCount = getLocalCountInRadius(center, chosenKm);
      onRingResult?.({
        atms: [],
        replace: true,
        ringKm: chosenKm,
        done: true,
        incomplete: false,
        ringLog: {
          radiusKm: chosenKm,
          ms: 0,
          count: localCount,
          source: 'local file (offline)',
        },
      });
      return;
    }

    const controller = new AbortController();
    activeController = controller;
    const startTotalMs = nowFn();
    const deadlineMs = startTotalMs + totalBudgetMs;

    const budgetTimer = setTimeout(() => controller.abort(), totalBudgetMs);
    onLoadingChange?.(true);

    const foundByOsmId = new Map();
    let deliveredAnyRing = false;

    function countWithinRing(ringKm) {
      const maxMeters = ringKm * 1000;
      let count = getLocalCountInRadius(center, ringKm);
      for (const atm of foundByOsmId.values()) {
        if (haversineMeters(center.lat, center.lng, atm.lat, atm.lng) <= maxMeters) {
          count++;
        }
      }
      return count;
    }

    try {
      for (let i = 0; i < rings.length; i++) {
        if (reqId !== activeRequestId) return;

        const ringKm = rings[i];
        const isFirst = !deliveredAnyRing;
        const isLast = i === rings.length - 1;

        // 1. Inside downloaded region bbox -> local file only.
        if (isCircleInsideBbox(center, ringKm, preloadedBbox)) {
          const localCount = getLocalCountInRadius(center, ringKm);
          const metTarget = isAuto && localCount >= targetCount;
          deliveredAnyRing = true;

          onRingResult?.({
            atms: [],
            replace: isFirst,
            ringKm,
            done: metTarget || isLast,
            incomplete: false,
            ringLog: {
              radiusKm: ringKm,
              ms: 0,
              count: localCount,
              source: 'local file',
            },
          });

          if (metTarget) return;
          continue;
        }

        // 2. Check 150 m IndexedDB cache.
        const cacheStart = nowFn();
        const cached = await findReusableCache(center, ringKm);
        if (reqId !== activeRequestId) return;

        if (cached) {
          for (const atm of cached.atms) foundByOsmId.set(atm.osmId, atm);
          const inRingCount = countWithinRing(ringKm);
          const metTarget = isAuto && inRingCount >= targetCount;
          deliveredAnyRing = true;

          onRingResult?.({
            atms: cached.atms,
            replace: isFirst,
            ringKm,
            done: metTarget || isLast,
            incomplete: false,
            ringLog: {
              radiusKm: ringKm,
              ms: Math.max(0, nowFn() - cacheStart),
              count: inRingCount,
              source: 'cache',
            },
          });

          if (metTarget) return;
          continue;
        }

        // 3. Query Overpass mirrors.
        const query = buildAroundQuery(center, ringKm);
        const ringStartMs = nowFn();
        let res;
        try {
          res = await fetchRingWithRetry(query, controller.signal, {
            mirrors,
            fetchFn,
            ringTimeoutMs,
            retryBaseMs,
            deadlineMs,
            nowFn,
          });
        } catch (err) {
          if (reqId !== activeRequestId) return;
          const mirrorReports = err?.mirrorReports || [];
          console.warn(
            `Overpass ${ringKm} km ring failed on all mirrors:`,
            mirrorReports.map((m) => `${m.mirror}: ${m.reason} (${m.ms} ms)`).join(' | ')
          );
          onError?.({
            failedRingKm: ringKm,
            hadEarlierResults: deliveredAnyRing,
            message: 'Could not search a larger area.',
            mirrorReports,
            ringLog: {
              radiusKm: ringKm,
              ms: Math.max(0, nowFn() - ringStartMs),
              count: 0,
              source: 'failed (all mirrors)',
              mirrorReports,
            },
          });
          return;
        }

        if (reqId !== activeRequestId) return;

        // Only cache COMPLETE responses (never cache if remark had runtime error / timed out).
        if (!res.incomplete) {
          await cacheStore.put({
            key: buildCacheKey(center, ringKm),
            lat: center.lat,
            lng: center.lng,
            radiusKm: ringKm,
            timestamp: nowFn(),
            atms: res.atms,
          });
        }

        if (reqId !== activeRequestId) return;

        for (const atm of res.atms) foundByOsmId.set(atm.osmId, atm);
        const inRingCount = countWithinRing(ringKm);
        const metTarget = isAuto && inRingCount >= targetCount;
        deliveredAnyRing = true;

        const sourceLabel = res.incomplete
          ? `${res.mirror} (possibly incomplete)`
          : res.mirror;

        onRingResult?.({
          atms: res.atms,
          replace: isFirst,
          ringKm,
          done: metTarget || isLast,
          incomplete: res.incomplete,
          ringLog: {
            radiusKm: ringKm,
            ms: res.ms,
            count: inRingCount,
            source: sourceLabel,
            incomplete: res.incomplete,
          },
        });

        if (metTarget) return;
      }
    } finally {
      clearTimeout(budgetTimer);
      if (reqId === activeRequestId) {
        activeController = null;
        onLoadingChange?.(false);
      }
    }
  }

  // Diagnostic tool: sends a tiny 1 km query to each mirror separately and reports status + ms.
  async function testMirrors(center) {
    const query = buildAroundQuery(center, 1);
    const checks = mirrors.map(async (url) => {
      try {
        const res = await querySingleMirror(url, query, {
          fetchFn,
          signal: null,
          timeoutMs: ringTimeoutMs,
          nowFn,
        });
        return {
          mirror: res.mirror,
          ok: !res.incomplete,
          status: res.incomplete ? 'OK (possibly incomplete)' : `OK (${res.atms.length} ATMs)`,
          ms: res.ms,
        };
      } catch (err) {
        const r = err?.mirrorReport || {
          mirror: new URL(url).hostname,
          reason: err?.message || 'error',
          ms: 0,
        };
        return {
          mirror: r.mirror,
          ok: false,
          status: r.reason,
          ms: r.ms,
        };
      }
    });

    return Promise.all(checks);
  }

  function setEnabled(nextEnabled) {
    enabled = nextEnabled;
    if (!enabled && activeController) {
      activeController.abort();
      activeController = null;
      activeRequestId++;
    }
  }

  async function clearCache() {
    await cacheStore.clear();
  }

  return {
    loadForReference,
    testMirrors,
    setEnabled,
    clearCache,
  };
}
