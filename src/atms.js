// Active ATM store & helpers (static tiles + downloaded country bundles + local fallback).
// Geo math lives in src/geo.js; tile math and bankKey normalization live in src/tileMath.js.
import fallbackLocalRaw from '../data/atms.json';
import { filterByRadius, sortByDistance } from './geo.js';
import { normalizeBankKey } from './tileMath.js';

// Normalize legacy data/atms.json once as an offline fallback before country packs are downloaded.
const FALLBACK_LOCAL_ATMS = fallbackLocalRaw.map((a) => ({
  id: a.osmId ? a.osmId.replace('node/', 'n').replace('way/', 'w') : `local-${a.id}`,
  lat: a.lat,
  lng: a.lng,
  name: a.name,
  bank: a.bank,
  bankKey: normalizeBankKey({ bank: a.bank, name: a.name }),
  ...(a.opening_hours ? { opening_hours: a.opening_hours } : {}),
  ...(typeof a.is24h === 'boolean' ? { is24h: a.is24h } : {}),
}));

const activeById = new Map();

export function getFallbackLocalAtms() {
  return FALLBACK_LOCAL_ATMS;
}

// Replaces the active ATM store with a fresh set of ATMs (deduped by id).
export function replaceActiveAtms(list = []) {
  activeById.clear();
  for (const raw of list) {
    if (!raw || !raw.id) continue;
    const bankKey = raw.bankKey || normalizeBankKey({ bank: raw.bank, name: raw.name });
    activeById.set(String(raw.id), { ...raw, id: String(raw.id), bankKey });
  }
}

export function getActiveAtms() {
  return [...activeById.values()];
}

export function getAtmById(id) {
  return activeById.get(String(id)) || null;
}

export function formatDistance(meters) {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatWalkTime(seconds) {
  const mins = Math.round(seconds / 60);
  if (mins < 1) return '< 1 min';
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h} h ${m} min` : `${h} h`;
}

// Groups ATMs by canonical `bankKey`, picking the most common display name per key.
export function getBankList(atmList) {
  const groups = new Map(); // bankKey -> { count, labelCounts: Map<string, number> }

  for (const atm of atmList) {
    const key = atm.bankKey || normalizeBankKey({ bank: atm.bank, name: atm.name });
    let g = groups.get(key);
    if (!g) {
      g = { key, count: 0, labelCounts: new Map() };
      groups.set(key, g);
    }
    g.count++;
    const label = atm.bank || 'Unknown';
    g.labelCounts.set(label, (g.labelCounts.get(label) || 0) + 1);
  }

  return [...groups.values()]
    .map((g) => {
      let bestLabel = 'Unknown';
      let bestCount = -1;
      for (const [lbl, cnt] of g.labelCounts.entries()) {
        if (cnt > bestCount) {
          bestLabel = lbl;
          bestCount = cnt;
        }
      }
      return { key: g.key, name: bestLabel, count: g.count };
    })
    .sort((a, b) => {
      if (a.key === 'unknown') return 1;
      if (b.key === 'unknown') return -1;
      return b.count - a.count;
    });
}

// Filters ATMs by `bankKey` ('ALL' means no bank filter) and optional 24/7 toggle.
export function filterAtms(atmList, { bankKey = 'ALL', only24h = false } = {}) {
  return atmList.filter((atm) => {
    const key = atm.bankKey || normalizeBankKey({ bank: atm.bank, name: atm.name });
    if (bankKey !== 'ALL' && key !== bankKey) return false;
    if (only24h && atm.is24h !== true) return false;
    return true;
  });
}

// Applies radius + bankKey + 24/7 filters and sorts ascending by distance from `center`.
export function getAtmsInRadius(
  atmList,
  center,
  radiusKm,
  { bankKey = 'ALL', only24h = false } = {}
) {
  const inRadius = filterByRadius(atmList, center, radiusKm);
  const filtered = filterAtms(inRadius, { bankKey, only24h });
  return sortByDistance(filtered, center);
}

export function toAtmGeoJson(atmList) {
  return {
    type: 'FeatureCollection',
    features: atmList.map((atm) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [atm.lng, atm.lat] },
      properties: {
        id: atm.id,
        name: atm.name,
        bank: atm.bank,
        bankKey: atm.bankKey,
        opening_hours: atm.opening_hours || '',
        is24h: atm.is24h === true,
      },
    })),
  };
}
