// Builds public/packs/catalog.json listing EVERY country from public/geo/countries.geojson
// with status "available" (packs built) or "soon", plus streaming SHA-256 hashes.
// Usage: node scripts/build-catalog.mjs

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const COUNTRIES_PATH = resolve('public/geo/countries.geojson');
const PACKS_DIR = resolve('public/packs');
const CATALOG_PATH = resolve(PACKS_DIR, 'catalog.json');

// Streaming SHA-256 so large .pmtiles files hash with minimal memory.
function sha256File(filePath) {
  return new Promise((resolvePromise, reject) => {
    const hash = createHash('sha256');
    createReadStream(filePath)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolvePromise(hash.digest('hex')));
  });
}

function computeBbox(geometry) {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  function walk(coords) {
    if (typeof coords[0] === 'number') {
      const [lng, lat] = coords;
      if (lng < west) west = lng;
      if (lng > east) east = lng;
      if (lat < south) south = lat;
      if (lat > north) north = lat;
    } else {
      for (const c of coords) walk(c);
    }
  }
  walk(geometry.coordinates);
  return [
    Number(west.toFixed(3)),
    Number(south.toFixed(3)),
    Number(east.toFixed(3)),
    Number(north.toFixed(3)),
  ];
}

const countriesGeo = JSON.parse(readFileSync(COUNTRIES_PATH, 'utf8'));
const packFiles = existsSync(PACKS_DIR) ? readdirSync(PACKS_DIR) : [];

// Index discovered basemap packs: basemap-{ISO}-z{13|15}-{YYYYMMDD}.pmtiles (or without date)
const basemapsByIso = new Map();
for (const file of packFiles) {
  const m = file.match(/^basemap-([A-Z]{3})-z(\d+)(?:-(\d{8}))?\.pmtiles$/);
  if (!m) continue;
  const [, iso, zStr, buildDate] = m;
  const maxzoom = Number(zStr);
  const quality = maxzoom >= 15 ? 'detailed' : 'standard';
  const fullPath = resolve(PACKS_DIR, file);
  const bytes = statSync(fullPath).size;
  const sha256 = await sha256File(fullPath);

  if (!basemapsByIso.has(iso)) basemapsByIso.set(iso, []);
  basemapsByIso.get(iso).push({
    quality,
    file: `/packs/${file}`,
    bytes,
    maxzoom,
    buildDate: buildDate || 'unknown',
    sha256,
  });
}

// Sort each country's basemaps: standard first, detailed second.
for (const list of basemapsByIso.values()) {
  list.sort((a, b) => a.maxzoom - b.maxzoom);
}

// Index discovered ATM bundles: atm-{ISO}.json
const atmsByIso = new Map();
for (const file of packFiles) {
  const m = file.match(/^atm-([A-Z]{3})\.json$/);
  if (!m) continue;
  const iso = m[1];
  const fullPath = resolve(PACKS_DIR, file);
  const bytes = statSync(fullPath).size;
  const parsed = JSON.parse(readFileSync(fullPath, 'utf8'));
  const sha256 = await sha256File(fullPath);

  atmsByIso.set(iso, {
    file: `/packs/${file}`,
    bytes,
    count: parsed.count || 0,
    generated: parsed.generated || new Date().toISOString(),
    sha256,
  });
}

const version = new Date().toISOString().slice(0, 10);
const countries = [];

for (const feature of countriesGeo.features) {
  const iso = feature.properties.ISO_A3;
  const name = feature.properties.NAME;
  const bbox = computeBbox(feature.geometry);
  const basemap = basemapsByIso.get(iso) || [];
  const atm = atmsByIso.get(iso) || null;
  const status = basemap.length > 0 && atm ? 'available' : 'soon';

  const entry = {
    id: iso,
    name,
    bbox,
    status,
    version,
  };

  if (basemap.length > 0) entry.basemap = basemap;
  if (atm) entry.atm = atm;

  countries.push(entry);
}

countries.sort((a, b) => {
  if (a.status !== b.status) return a.status === 'available' ? -1 : 1;
  return a.name.localeCompare(b.name);
});

const catalog = {
  version,
  generated: new Date().toISOString(),
  attribution: '© OpenStreetMap contributors, Protomaps. Country borders: Natural Earth (public domain).',
  countries,
};

writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');

const available = countries.filter((c) => c.status === 'available');
console.log(`Built public/packs/catalog.json: ${countries.length} total countries, ${available.length} available (${available.map((c) => c.id).join(', ')})`);
for (const c of available) {
  const bms = c.basemap.map((b) => `${b.quality} z${b.maxzoom}: ${(b.bytes / 1024 / 1024).toFixed(1)} MB`).join(', ');
  console.log(`  - ${c.id} (${c.name}): ${c.atm.count} ATMs (${(c.atm.bytes / 1024).toFixed(1)} KB), basemaps: ${bms}`);
}
