// Fetches real ATMs in Baku from OpenStreetMap (Overpass API) and saves data/atms.json.
// Run with: node scripts/fetch-atms.mjs

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Same bounding box as public/tiles/baku.pmtiles:
// [west, south, east, north] -> Overpass expects (south, west, north, east).
const BBOX = {
  south: 40.3,
  west: 49.7,
  north: 40.52,
  east: 50.1,
};

// Public Overpass servers (falls back only if the first is temporarily busy).
const OVERPASS_URLS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Ask Overpass for all nodes and ways tagged amenity=atm inside Baku's bbox.
// "out center" gives a single center point (lat/lon) for way (building/area) ATMs.
const query = `
[out:json][timeout:30];
(
  node["amenity"="atm"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
  way["amenity"="atm"](${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east});
);
out center;
`.trim();

let data = null;
let lastError = null;

for (const url of OVERPASS_URLS) {
  console.log(`Querying ${url} for ATMs in Baku...`);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'User-Agent': 'atm-map-baku/0.1 (local learning project; single Overpass query)',
      },
      body: new URLSearchParams({ data: query }),
    });

    if (!response.ok) {
      lastError = new Error(`HTTP ${response.status} ${response.statusText} from ${url}`);
      console.warn(`Server busy (${response.status}), trying next mirror...`);
      continue;
    }

    const text = await response.text();
    if (!text.trim().startsWith('{')) {
      lastError = new Error(`Non-JSON response from ${url}: ${text.slice(0, 600)}`);
      console.warn(`Unexpected response from ${url}, trying next mirror...\n${text.slice(0, 600)}`);
      continue;
    }

    data = JSON.parse(text);
    break;
  } catch (err) {
    lastError = err;
    console.warn(`Request failed (${err.message}), trying next mirror...`);
  }
}

if (!data) {
  throw lastError || new Error('All Overpass API endpoints failed.');
}
const elements = data.elements || [];

// Convert raw OSM elements into our clean ATM format.
const atms = [];
let nextId = 1;

for (const el of elements) {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  if (typeof lat !== 'number' || typeof lng !== 'number') continue;

  const tags = el.tags || {};
  const operator = tags.operator?.trim();
  const brand = tags.brand?.trim();
  const rawName = tags.name?.trim();

  // Pick bank from operator -> brand -> name, otherwise "Unknown".
  const bank = operator || brand || rawName || 'Unknown';
  const name = rawName || (bank !== 'Unknown' ? `${bank} ATM` : 'ATM');

  const openingHours = tags.opening_hours?.trim() || null;
  const is24h = openingHours ? /^24\s*\/\s*7$/i.test(openingHours) : null;

  const atm = {
    id: nextId++,
    osmId: `${el.type}/${el.id}`,
    name,
    bank,
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
  };

  if (openingHours !== null) {
    atm.opening_hours = openingHours;
  }
  if (is24h !== null) {
    atm.is24h = is24h;
  }

  atms.push(atm);
}

// Save to data/atms.json relative to the project root.
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outputPath = resolve(projectRoot, 'data/atms.json');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify(atms, null, 2) + '\n', 'utf8');

const withBank = atms.filter((a) => a.bank !== 'Unknown').length;
const withHours = atms.filter((a) => a.opening_hours).length;
const open24h = atms.filter((a) => a.is24h === true).length;

console.log(`Saved ${atms.length} ATMs to data/atms.json`);
console.log(`- With bank name: ${withBank}`);
console.log(`- With opening hours: ${withHours} (24/7: ${open24h})`);
