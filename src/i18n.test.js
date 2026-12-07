import { describe, expect, it } from 'vitest';
import {
  formatDistanceLocalized,
  formatWalkTimeLocalized,
  loadPrefs,
  PREFS_KEY,
  savePrefs,
  t,
  TRANSLATIONS,
} from './i18n.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

describe('i18n dictionaries', () => {
  it('en, az, and ru share the exact same translation keys', () => {
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    const azKeys = Object.keys(TRANSLATIONS.az).sort();
    const ruKeys = Object.keys(TRANSLATIONS.ru).sort();

    expect(azKeys).toEqual(enKeys);
    expect(ruKeys).toEqual(enKeys);
  });

  it('interpolates parameters and formats units per language', () => {
    expect(t('en', 'atms_within_dock', { count: 12, radius: 2, unit: t('en', 'unit_km') })).toBe(
      '12 ATMs · 2 km'
    );
    expect(t('az', 'atms_within_dock', { count: 12, radius: 2, unit: t('az', 'unit_km') })).toBe(
      '12 bankomat · 2 km'
    );
    expect(t('ru', 'atms_within_dock', { count: 12, radius: 2, unit: t('ru', 'unit_km') })).toBe(
      '12 банкоматов · 2 км'
    );

    expect(formatDistanceLocalized(240, 'en')).toBe('240 m');
    expect(formatDistanceLocalized(240, 'ru')).toBe('240 м');
    expect(formatWalkTimeLocalized(180, 'en')).toBe('3 min');
    expect(formatWalkTimeLocalized(180, 'az')).toBe('3 dəq');
    expect(formatWalkTimeLocalized(180, 'ru')).toBe('3 мин');
  });
});

describe('atm_map_prefs persistence', () => {
  it('returns default swiss + en when storage is empty or malformed', () => {
    const storage = createMemoryStorage();
    expect(loadPrefs(storage)).toEqual({ theme: 'swiss', lang: 'en' });

    storage.setItem(PREFS_KEY, '{invalid-json');
    expect(loadPrefs(storage)).toEqual({ theme: 'swiss', lang: 'en' });

    storage.setItem(PREFS_KEY, JSON.stringify({ theme: 'unknown', lang: 'fr' }));
    expect(loadPrefs(storage)).toEqual({ theme: 'swiss', lang: 'en' });
  });

  it('persists and merges theme and lang updates under atm_map_prefs', () => {
    const storage = createMemoryStorage();
    savePrefs({ theme: 'night' }, storage);
    expect(loadPrefs(storage)).toEqual({ theme: 'night', lang: 'en' });

    savePrefs({ lang: 'az' }, storage);
    expect(loadPrefs(storage)).toEqual({ theme: 'night', lang: 'az' });
    expect(JSON.parse(storage.getItem(PREFS_KEY))).toEqual({ theme: 'night', lang: 'az' });
  });
});
