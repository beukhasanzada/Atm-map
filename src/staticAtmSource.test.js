import { describe, expect, it, vi } from 'vitest';
import { createStaticAtmSource } from './staticAtmSource.js';

const ISTANBUL = { lat: 41.0422, lng: 28.9498 };
const OCEAN = { lat: 0, lng: -30 };

function createMemoryTileCache() {
  const map = new Map();
  return {
    async get(key) {
      return map.get(key) || null;
    },
    async put(entry) {
      map.set(entry.key, entry);
    },
    async clear() {
      map.clear();
    },
  };
}

describe('createStaticAtmSource', () => {
  it('fetches static tiles, caches them, and returns results without Overpass', async () => {
    const fetchFn = vi.fn(async (url) => {
      if (url.endsWith('/index.json')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { tiles: ['11/1188/767'] };
          },
        };
      }
      if (url.endsWith('/11/1188/767.json')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return [
              { id: 'n1', lat: 41.0425, lng: 28.95, name: 'Garanti ATM', bank: 'Garanti', bankKey: 'garanti' },
              { id: 'n2', lat: 41.043, lng: 28.951, name: 'Akbank ATM', bank: 'Akbank', bankKey: 'akbank' },
            ];
          },
        };
      }
      return { ok: false, status: 404 };
    });

    const results = [];
    const source = createStaticAtmSource({
      fetchFn,
      tileCache: createMemoryTileCache(),
      onResult: (r) => results.push(r),
    });

    // Uncached load -> fetches index.json + tile 11/1188/767.
    await source.loadForReference(ISTANBUL, 5);
    expect(results).toHaveLength(1);
    expect(results[0].atms).toHaveLength(2);
    expect(results[0].noTileData).toBe(false);
    expect(results[0].meta.origins.network).toBe(1);

    // Second load -> served from cache with zero new tile fetches!
    const callsBefore = fetchFn.mock.calls.length;
    await source.loadForReference(ISTANBUL, 5);
    expect(fetchFn.mock.calls.length).toBe(callsBefore);
    expect(results[1].meta.origins.cache).toBe(1);
    expect(results[1].meta.origins.network).toBe(0);
  });

  it('reads downloaded country bundle before hitting network', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      status: 200,
      async json() {
        return { tiles: ['11/1188/767'] };
      },
    }));

    const getBundleTile = vi.fn(async (key) =>
      key === '11/1188/767'
        ? [{ id: 'n99', lat: 41.0422, lng: 28.9498, name: 'Bundle ATM', bank: 'Ziraat', bankKey: 'ziraat' }]
        : null
    );

    const results = [];
    const source = createStaticAtmSource({
      fetchFn,
      tileCache: createMemoryTileCache(),
      getBundleTile,
      onResult: (r) => results.push(r),
    });

    await source.loadForReference(ISTANBUL, 1);
    expect(results[0].atms).toHaveLength(1);
    expect(results[0].meta.origins.bundle).toBe(1);
    expect(results[0].meta.origins.network).toBe(0);
  });

  it('reports noTileData when no static tiles exist for an area', async () => {
    const fetchFn = vi.fn(async (url) => {
      if (url.endsWith('/index.json')) {
        return { ok: true, status: 200, async json() { return { tiles: ['11/1188/767'] }; } };
      }
      return { ok: false, status: 404 };
    });

    const results = [];
    const source = createStaticAtmSource({
      fetchFn,
      tileCache: createMemoryTileCache(),
      onResult: (r) => results.push(r),
    });

    await source.loadForReference(OCEAN, 5);
    expect(results[0].noTileData).toBe(true);
    expect(results[0].atms).toHaveLength(0);
  });
});
