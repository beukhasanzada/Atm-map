import { describe, expect, it, vi } from 'vitest';
import { createOverpassAtmSource } from './atmSource.js';

const BAKU_BBOX = [
  [49.7, 40.3],
  [50.1, 40.52],
];
const BAKU_CENTER = { lat: 40.3777, lng: 49.8516 };
const ISTANBUL_TAKSIM = { lat: 41.0369, lng: 28.985 };
const ANKARA_CENTER = { lat: 39.9208, lng: 32.8541 };

function createMemoryCacheStore() {
  const map = new Map();
  return {
    async getAll() {
      return [...map.values()];
    },
    async put(entry) {
      map.set(entry.key, entry);
    },
    async clear() {
      map.clear();
    },
    size() {
      return map.size;
    },
  };
}

function makeOkResponse(elements) {
  return {
    ok: true,
    status: 200,
    async text() {
      return JSON.stringify({ elements });
    },
  };
}

// Helper to generate N fake Overpass ATM nodes near a center point.
function makeNodes(center, count, startId = 1, offsetDeg = 0.001) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({
      type: 'node',
      id: startId + i,
      lat: center.lat + (i % 5) * offsetDeg * 0.2,
      lon: center.lng + Math.floor(i / 5) * offsetDeg * 0.2,
      tags: { operator: `Bank ${i}` },
    });
  }
  return out;
}

// Extracts the ring radius (in km) from a bbox query string `(s,w,n,e)`.
function extractRingKm(bodyStr) {
  const q = decodeURIComponent(bodyStr);
  const m = q.match(/\((-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+),(-?\d+\.\d+)\)/);
  const south = Number(m[1]);
  const north = Number(m[3]);
  return Math.round(((north - south) * 111.32) / 2);
}

describe('createOverpassAtmSource (expanding rings)', () => {
  it('stops expanding in Auto mode as soon as >= 15 ATMs are found (stop condition)', async () => {
    const requestedRadii = [];
    const fetchFn = vi.fn((url, opts) => {
      const km = extractRingKm(opts.body.toString());
      requestedRadii.push(km);

      // 1 km returns 5 ATMs (< 15); 2 km returns 18 ATMs (>= 15) -> must stop at 2 km!
      const count = km <= 1 ? 5 : 18;
      return Promise.resolve(makeOkResponse(makeNodes(ISTANBUL_TAKSIM, count, 100)));
    });

    const ringsDelivered = [];
    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      mirrors: ['https://maps.mail.ru/osm/tools/overpass/api/interpreter'],
      fetchFn,
      cacheStore: createMemoryCacheStore(),
      onRingResult: (r) => ringsDelivered.push(r),
    });

    await source.loadForReference(ISTANBUL_TAKSIM, 'auto');

    expect(requestedRadii).toEqual([1, 2]);
    expect(ringsDelivered.map((r) => r.ringKm)).toEqual([1, 2]);
    expect(ringsDelivered[0].done).toBe(false);
    expect(ringsDelivered[1].done).toBe(true);
    expect(ringsDelivered[1].ringLog.count).toBeGreaterThanOrEqual(15);
  });

  it('expands all the way to 10 km in sparse areas with fewer than 15 ATMs', async () => {
    const requestedRadii = [];
    const fetchFn = vi.fn((url, opts) => {
      const km = extractRingKm(opts.body.toString());
      requestedRadii.push(km);

      // Sparse area: 1 km -> 2, 2 km -> 4, 5 km -> 7, 10 km -> 11 (always < 15).
      const countByKm = { 1: 2, 2: 4, 5: 7, 10: 11 };
      return Promise.resolve(
        makeOkResponse(makeNodes(ANKARA_CENTER, countByKm[km] || 0, 500))
      );
    });

    const ringsDelivered = [];
    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      mirrors: ['https://overpass-api.de/api/interpreter'],
      fetchFn,
      cacheStore: createMemoryCacheStore(),
      onRingResult: (r) => ringsDelivered.push(r),
    });

    await source.loadForReference(ANKARA_CENTER, 'auto');

    expect(requestedRadii).toEqual([1, 2, 5, 10]);
    expect(ringsDelivered.map((r) => r.ringKm)).toEqual([1, 2, 5, 10]);
    expect(ringsDelivered.at(-1).done).toBe(true);
  });

  it('falls back to earlier ring results on failure and never caches the failed ring', async () => {
    const cacheStore = createMemoryCacheStore();
    const fetchFn = vi.fn((url, opts) => {
      const km = extractRingKm(opts.body.toString());

      // 1 km succeeds with 6 ATMs; 2 km fails with HTTP 504 on all retries.
      if (km === 1) {
        return Promise.resolve(makeOkResponse(makeNodes(ISTANBUL_TAKSIM, 6, 700)));
      }
      return Promise.resolve({ ok: false, status: 504, async text() { return 'Timeout'; } });
    });

    const ringsDelivered = [];
    const errors = [];
    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      mirrors: ['https://overpass-api.de/api/interpreter'],
      fetchFn,
      cacheStore,
      retryBaseMs: 1,
      onRingResult: (r) => ringsDelivered.push(r),
      onError: (e) => errors.push(e),
    });

    await source.loadForReference(ISTANBUL_TAKSIM, 'auto');

    // Earlier 1 km results were delivered and kept; 2 km reported a clear error.
    expect(ringsDelivered).toHaveLength(1);
    expect(ringsDelivered[0].ringKm).toBe(1);
    expect(ringsDelivered[0].atms).toHaveLength(6);

    expect(errors).toHaveLength(1);
    expect(errors[0].failedRingKm).toBe(2);
    expect(errors[0].hadEarlierResults).toBe(true);
    expect(errors[0].message).toContain('Could not search a larger area');

    // Only the successful 1 km ring is cached (never the failed 2 km ring).
    expect(cacheStore.size()).toBe(1);
  });

  it('sends NO network request inside the downloaded Baku bbox when local ATMs meet target', async () => {
    const fetchFn = vi.fn();
    const ringsDelivered = [];

    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      getLocalCountInRadius: () => 22,
      fetchFn,
      cacheStore: createMemoryCacheStore(),
      onRingResult: (r) => ringsDelivered.push(r),
    });

    await source.loadForReference(BAKU_CENTER, 'auto');

    expect(fetchFn).not.toHaveBeenCalled();
    expect(ringsDelivered).toHaveLength(1);
    expect(ringsDelivered[0].ringKm).toBe(1);
    expect(ringsDelivered[0].ringLog.source).toBe('local file');
  });

  it('discards stale responses when the reference point changes mid-flight', async () => {
    let resolveOld;
    const oldPromise = new Promise((resolve) => {
      resolveOld = resolve;
    });

    const fetchFn = vi.fn((url, opts) => {
      const bodyStr = decodeURIComponent(opts.body.toString());
      if (bodyStr.includes('41.02')) return oldPromise;
      return Promise.resolve(makeOkResponse(makeNodes(ANKARA_CENTER, 16, 900)));
    });

    const ringsDelivered = [];
    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      mirrors: ['https://overpass-api.de/api/interpreter'],
      fetchFn,
      cacheStore: createMemoryCacheStore(),
      onRingResult: (r) => ringsDelivered.push(r),
    });

    const p1 = source.loadForReference(ISTANBUL_TAKSIM, 1);
    const p2 = source.loadForReference(ANKARA_CENTER, 1);
    await p2;

    resolveOld(makeOkResponse(makeNodes(ISTANBUL_TAKSIM, 16, 1)));
    await p1;

    expect(ringsDelivered).toHaveLength(1);
    expect(ringsDelivered[0].atms[0].osmId).toBe('node/900');
  });

  it('reuses cached ring results within 150 m without a network request', async () => {
    const cacheStore = createMemoryCacheStore();
    const fetchFn = vi.fn(() =>
      Promise.resolve(makeOkResponse(makeNodes(ISTANBUL_TAKSIM, 20, 300)))
    );

    const ringsDelivered = [];
    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      mirrors: ['https://maps.mail.ru/osm/tools/overpass/api/interpreter'],
      fetchFn,
      cacheStore,
      onRingResult: (r) => ringsDelivered.push(r),
    });

    // First call hits Overpass (1 km already has 20 >= 15 -> stops at 1 km).
    await source.loadForReference(ISTANBUL_TAKSIM, 'auto');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // Move ~80 m away -> served from cache, 0 new network calls.
    await source.loadForReference({ lat: 41.0375, lng: 28.9855 }, 'auto');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(ringsDelivered.at(-1).ringLog.source).toBe('cache');
  });

  it('collects per-mirror failure reasons (HTTP status, CORS/network error, invalid JSON)', async () => {
    const fetchFn = vi.fn((url) => {
      if (url.includes('overpass-api.de')) {
        return Promise.resolve({ ok: false, status: 504, async text() { return 'Gateway Timeout'; } });
      }
      if (url.includes('maps.mail.ru')) {
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      return Promise.resolve({ ok: true, status: 200, async text() { return '<html>not json</html>'; } });
    });

    const errors = [];
    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      mirrors: [
        'https://overpass-api.de/api/interpreter',
        'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
        'https://overpass.private.coffee/api/interpreter',
      ],
      fetchFn,
      cacheStore: createMemoryCacheStore(),
      retryBaseMs: 1,
      onError: (e) => errors.push(e),
    });

    await source.loadForReference(ISTANBUL_TAKSIM, 1);

    expect(errors).toHaveLength(1);
    const byMirror = Object.fromEntries(errors[0].mirrorReports.map((m) => [m.mirror, m.reason]));
    expect(byMirror['overpass-api.de']).toBe('HTTP 504');
    expect(byMirror['maps.mail.ru']).toBe('CORS or blocked (network error)');
    expect(byMirror['overpass.private.coffee']).toBe('invalid JSON / runtime error remark');
  });

  it('shows valid elements from a remark runtime error but marks possibly incomplete and never caches', async () => {
    const cacheStore = createMemoryCacheStore();
    const fetchFn = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            remark: 'runtime error: Query timed out in "query" at line 1 after 10 seconds.',
            elements: makeNodes(ISTANBUL_TAKSIM, 4, 800),
          });
        },
      })
    );

    const ringsDelivered = [];
    const source = createOverpassAtmSource({
      preloadedBbox: BAKU_BBOX,
      mirrors: ['https://overpass-api.de/api/interpreter'],
      fetchFn,
      cacheStore,
      onRingResult: (r) => ringsDelivered.push(r),
    });

    await source.loadForReference(ISTANBUL_TAKSIM, 1);

    expect(ringsDelivered).toHaveLength(1);
    expect(ringsDelivered[0].atms).toHaveLength(4);
    expect(ringsDelivered[0].incomplete).toBe(true);
    expect(ringsDelivered[0].ringLog.source).toContain('possibly incomplete');
    // Incomplete responses must NEVER be cached.
    expect(cacheStore.size()).toBe(0);
  });
});
