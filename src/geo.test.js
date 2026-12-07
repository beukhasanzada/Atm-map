import { describe, expect, it } from 'vitest';
import {
  createCircleGeoJson,
  filterByRadius,
  findCountryAtPoint,
  haversineMeters,
  sortByDistance,
} from './geo.js';

const BAKU_CENTER = { lat: 40.3777, lng: 49.8516 };
const ISTANBUL_TAKSIM = { lat: 41.0369, lng: 28.985 };

const SAMPLE_ATMS = [
  // Baku ATMs
  { id: 1, name: 'Baku Center ATM', bank: 'ABB', lat: 40.378, lng: 49.852 },
  { id: 2, name: 'Baku 3 km ATM', bank: 'Kapital Bank', lat: 40.4047, lng: 49.8516 },
  { id: 3, name: 'Baku 8 km ATM', bank: 'Unibank', lat: 40.4497, lng: 49.8516 },
  // Istanbul ATMs
  { id: 4, name: 'Taksim ATM', bank: 'Ziraat', lat: 41.0375, lng: 28.986 },
  { id: 5, name: 'Galata ATM', bank: 'Garanti', lat: 41.0256, lng: 28.9744 },
  { id: 6, name: 'Kadikoy ATM (~7 km)', bank: 'Isbank', lat: 40.9903, lng: 29.029 },
];

describe('haversineMeters', () => {
  it('returns 0 for identical coordinates', () => {
    expect(haversineMeters(40.3777, 49.8516, 40.3777, 49.8516)).toBe(0);
  });

  it('computes Baku to Istanbul distance (~1760 km)', () => {
    const km =
      haversineMeters(
        BAKU_CENTER.lat,
        BAKU_CENTER.lng,
        ISTANBUL_TAKSIM.lat,
        ISTANBUL_TAKSIM.lng
      ) / 1000;
    expect(km).toBeGreaterThan(1700);
    expect(km).toBeLessThan(1820);
  });
});

describe('filterByRadius', () => {
  it('excludes all Baku ATMs when the reference point is in Istanbul', () => {
    const insideIstanbul = filterByRadius(SAMPLE_ATMS, ISTANBUL_TAKSIM, 5);
    const ids = insideIstanbul.map((a) => a.id);

    expect(ids).toContain(4); // Taksim ATM (~0.1 km)
    expect(ids).toContain(5); // Galata ATM (~1.5 km)
    expect(ids).not.toContain(1); // Baku
    expect(ids).not.toContain(2); // Baku
    expect(ids).not.toContain(3); // Baku
    expect(ids).not.toContain(6); // Kadikoy (~7 km > 5 km)
  });

  it('excludes ATMs outside the chosen radius', () => {
    const within2km = filterByRadius(SAMPLE_ATMS, BAKU_CENTER, 2);
    expect(within2km.map((a) => a.id)).toEqual([1]);

    const within5km = filterByRadius(SAMPLE_ATMS, BAKU_CENTER, 5);
    expect(within5km.map((a) => a.id)).toEqual([1, 2]);

    const within10km = filterByRadius(SAMPLE_ATMS, BAKU_CENTER, 10);
    expect(within10km.map((a) => a.id)).toEqual([1, 2, 3]);
  });
});

describe('sortByDistance', () => {
  it('sorts ATMs closest-first without mutating the input array', () => {
    const subset = [SAMPLE_ATMS[2], SAMPLE_ATMS[0], SAMPLE_ATMS[1]];
    const originalOrder = subset.map((a) => a.id);

    const sorted = sortByDistance(subset, BAKU_CENTER);
    expect(sorted.map((a) => a.id)).toEqual([1, 2, 3]);
    expect(subset.map((a) => a.id)).toEqual(originalOrder);
    expect(sorted[0].distance).toBeLessThan(sorted[1].distance);
    expect(sorted[1].distance).toBeLessThan(sorted[2].distance);
  });
});

describe('createCircleGeoJson', () => {
  it('creates a closed GeoJSON Polygon with the requested number of steps', () => {
    const geo = createCircleGeoJson(BAKU_CENTER, 5, 32);
    const ring = geo.features[0].geometry.coordinates[0];
    expect(ring.length).toBe(33);
    expect(ring[0][0]).toBeCloseTo(ring[32][0], 6);
    expect(ring[0][1]).toBeCloseTo(ring[32][1], 6);
  });
});

describe('findCountryAtPoint', () => {
  const sampleCountries = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { ISO_A3: 'AZE', NAME: 'Azerbaijan' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [44.7, 38.4],
              [50.4, 38.4],
              [50.4, 41.9],
              [44.7, 41.9],
              [44.7, 38.4],
            ],
          ],
        },
      },
      {
        type: 'Feature',
        properties: { ISO_A3: 'TUR', NAME: 'Turkey' },
        geometry: {
          type: 'MultiPolygon',
          coordinates: [
            [
              [
                [26.0, 36.0],
                [44.6, 36.0],
                [44.6, 42.1],
                [26.0, 42.1],
                [26.0, 36.0],
              ],
            ],
          ],
        },
      },
    ],
  };

  it('finds Polygon and MultiPolygon countries and returns null outside all polygons', () => {
    expect(findCountryAtPoint(sampleCountries, 40.3777, 49.8516)).toEqual({
      iso: 'AZE',
      name: 'Azerbaijan',
    });
    expect(findCountryAtPoint(sampleCountries, 41.0422, 28.9498)).toEqual({
      iso: 'TUR',
      name: 'Turkey',
    });
    expect(findCountryAtPoint(sampleCountries, 0, -30)).toBeNull();
  });
});
