import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('public/packs/catalog.json schema', () => {
  const catalog = JSON.parse(readFileSync(resolve('public/packs/catalog.json'), 'utf8'));

  it('has top-level metadata and countries list', () => {
    expect(typeof catalog.version).toBe('string');
    expect(typeof catalog.generated).toBe('string');
    expect(catalog.attribution).toContain('OpenStreetMap');
    expect(Array.isArray(catalog.countries)).toBe(true);
    expect(catalog.countries.length).toBeGreaterThan(200);
  });

  it('validates every country entry and available pack fields', () => {
    const shaRe = /^[0-9a-f]{64}$/;

    for (const c of catalog.countries) {
      expect(c.id).toMatch(/^[A-Z]{3}$/);
      expect(typeof c.name).toBe('string');
      expect(Array.isArray(c.bbox)).toBe(true);
      expect(c.bbox).toHaveLength(4);
      expect(['available', 'soon']).toContain(c.status);

      if (c.status === 'available') {
        expect(Array.isArray(c.basemap)).toBe(true);
        expect(c.basemap.length).toBeGreaterThan(0);
        for (const bm of c.basemap) {
          expect(['standard', 'detailed']).toContain(bm.quality);
          expect(bm.file).toMatch(/^\/packs\/basemap-.*\.pmtiles$/);
          expect(bm.bytes).toBeGreaterThan(0);
          expect(bm.maxzoom).toBeGreaterThanOrEqual(10);
          expect(bm.sha256).toMatch(shaRe);
        }
        expect(c.atm).toBeTruthy();
        expect(c.atm.file).toMatch(/^\/packs\/atm-.*\.json$/);
        expect(c.atm.bytes).toBeGreaterThan(0);
        expect(c.atm.count).toBeGreaterThan(0);
        expect(c.atm.sha256).toMatch(shaRe);
      }
    }

    const availableIds = catalog.countries
      .filter((c) => c.status === 'available')
      .map((c) => c.id);
    expect(availableIds).toContain('AZE');
  });
});
