import { describe, expect, it } from 'vitest';
import { getTilesForRadius, latLngToTile, normalizeBankKey, tileKey } from './tileMath.js';

describe('latLngToTile', () => {
  it('computes Web Mercator z11 tile for Baku center', () => {
    const t = latLngToTile(40.3777, 49.8516, 11);
    expect(t).toEqual({ z: 11, x: 1307, y: 772 });
    expect(tileKey(t.z, t.x, t.y)).toBe('11/1307/772');
  });

  it('computes Web Mercator z11 tile for Istanbul', () => {
    const t = latLngToTile(41.0422, 28.9498, 11);
    expect(t.z).toBe(11);
    expect(t.x).toBe(1188);
    expect(t.y).toBe(767);
  });

  it('clamps extreme latitudes safely', () => {
    const north = latLngToTile(89.9, 0, 11);
    const south = latLngToTile(-89.9, 0, 11);
    expect(north.y).toBe(0);
    expect(south.y).toBe(2047);
  });
});

describe('getTilesForRadius', () => {
  it('includes the center tile and grows with radius', () => {
    const center = { lat: 41.0422, lng: 28.9498 };
    const centerTile = latLngToTile(center.lat, center.lng, 11);
    const small = getTilesForRadius(center, 1, 11);
    const large = getTilesForRadius(center, 20, 11);

    expect(small.some((t) => t.key === tileKey(11, centerTile.x, centerTile.y))).toBe(true);
    expect(large.length).toBeGreaterThan(small.length);
  });
});

describe('normalizeBankKey', () => {
  it('prefers wikidata IDs when present', () => {
    expect(normalizeBankKey({ brandWikidata: 'q12345', bank: 'Garanti' })).toBe('Q12345');
    expect(normalizeBankKey({ operatorWikidata: 'Q999', bank: 'ABB' })).toBe('Q999');
  });

  it('normalizes accents, Turkish/Azerbaijani letters, and strips atm/bankasi', () => {
    expect(normalizeBankKey({ bank: 'Garanti Bankası ATM' })).toBe('garanti');
    expect(normalizeBankKey({ bank: 'PAŞA Bank' })).toBe('pasa bank');
    expect(normalizeBankKey({ bank: 'Rabitəbank' })).toBe('rabitebank');
    expect(normalizeBankKey({ bank: 'İş Bankası' })).toBe('is');
    expect(normalizeBankKey({ bank: 'Unknown' })).toBe('unknown');
  });
});
