// Pure Web Mercator tile math and bankKey normalization.
// Shared between the data pipeline, the web app, and Vitest unit tests.

export function tileKey(z, x, y) {
  return `${z}/${x}/${y}`;
}

// Converts (lat, lng) in degrees to Web Mercator slippy tile { z, x, y }.
export function latLngToTile(lat, lng, zoom) {
  const n = 2 ** zoom;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = (clampedLat * Math.PI) / 180;

  let x = Math.floor(((lng + 180) / 360) * n);
  let y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );

  // Clamp to valid [0, n - 1] bounds.
  x = ((x % n) + n) % n;
  y = Math.max(0, Math.min(n - 1, y));

  return { z: zoom, x, y };
}

// Returns all Web Mercator tiles at `zoom` intersecting a circle of `radiusKm` around `center`.
export function getTilesForRadius(center, radiusKm, zoom) {
  const dLat = (radiusKm * 1000) / 111320;
  const cosLat = Math.max(0.01, Math.cos((center.lat * Math.PI) / 180));
  const dLng = (radiusKm * 1000) / (111320 * cosLat);

  const north = Math.min(85.05112878, center.lat + dLat);
  const south = Math.max(-85.05112878, center.lat - dLat);
  const west = Math.max(-180, center.lng - dLng);
  const east = Math.min(180, center.lng + dLng);

  const topLeft = latLngToTile(north, west, zoom);
  const bottomRight = latLngToTile(south, east, zoom);

  const tiles = [];
  for (let x = topLeft.x; x <= bottomRight.x; x++) {
    for (let y = topLeft.y; y <= bottomRight.y; y++) {
      tiles.push({ z: zoom, x, y, key: tileKey(zoom, x, y) });
    }
  }
  return tiles;
}

// Normalizes a bank name/wikidata into a canonical grouping key (`bankKey`).
// Prefers brand:wikidata or operator:wikidata when available.
export function normalizeBankKey({ brandWikidata, operatorWikidata, bank, name } = {}) {
  const wd = (brandWikidata || operatorWikidata || '').trim();
  if (/^Q\d+$/i.test(wd)) return wd.toUpperCase();

  const raw = (bank || name || '').trim();
  if (!raw || raw.toLowerCase() === 'unknown' || raw.toLowerCase() === 'atm') {
    return 'unknown';
  }

  // Handle Turkish/Azerbaijani special letters before NFD stripping.
  const cleaned = raw
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ə/g, 'e')
    .replace(/ə/g, 'e')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(atm|bankasi|bankası)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  return cleaned || 'unknown';
}
