// Streaming .osm.pbf ATM extractor (2-pass, low RAM, Windows-friendly).
// Usage: node data-pipeline/extract-atms.mjs --country=AZE --pbf=data-pipeline/raw/azerbaijan-latest.osm.pbf
//
// Extracts:
//   - amenity=atm (nodes and ways, using way center)
//   - amenity=bank with atm=yes (nodes and ways, using way center)
// Outputs:
//   - public/atm-tiles/{z}/{x}/{y}.json (z11, subdivided to z13 if > 1500 ATMs)
//   - public/atm-tiles/index.json
//   - public/packs/atm-{COUNTRY}.json

import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import parseOSM from 'osm-pbf-parser';
import through from 'through2';
import { latLngToTile, normalizeBankKey, tileKey } from '../src/tileMath.js';

const BASE_ZOOM = 11;
const SUB_ZOOM = 13;
const SUBDIVIDE_THRESHOLD = 1500;

// Parse CLI flags: --country=AZE --pbf=...
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...rest] = a.replace(/^--/, '').split('=');
    return [k, rest.join('=')];
  })
);

const COUNTRY = (args.country || '').toUpperCase();
const PBF_PATH = resolve(args.pbf || '');

if (!COUNTRY || !PBF_PATH || !existsSync(PBF_PATH)) {
  console.error('Usage: node data-pipeline/extract-atms.mjs --country=AZE --pbf=path/to/file.osm.pbf');
  process.exit(1);
}

function isAtmTags(tags) {
  if (!tags) return false;
  if (tags.amenity === 'atm') return true;
  if (tags.amenity === 'bank' && tags.atm === 'yes') return true;
  return false;
}

function buildAtmRecord(typeChar, osmId, lat, lng, tags) {
  const operator = tags.operator?.trim();
  const brand = tags.brand?.trim();
  const rawName = tags.name?.trim();
  const bank = operator || brand || rawName || 'Unknown';
  const name = rawName || (bank !== 'Unknown' ? `${bank} ATM` : 'ATM');
  const bankKey = normalizeBankKey({
    brandWikidata: tags['brand:wikidata'],
    operatorWikidata: tags['operator:wikidata'],
    bank,
    name,
  });

  const rec = {
    id: `${typeChar}${osmId}`,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    name,
    bank,
    bankKey,
  };

  const hours = tags.opening_hours?.trim();
  if (hours) {
    rec.opening_hours = hours;
    rec.is24h = /^24\s*\/\s*7$/i.test(hours);
  }

  if (tags.cash_in === 'yes') rec.cashIn = true;
  else if (tags.cash_in === 'no') rec.cashIn = false;

  return rec;
}

// Helper to stream-parse a PBF file with a handler called on each batch of items.
function streamPbf(pbfPath, onBatch) {
  return new Promise((resolvePromise, reject) => {
    const parser = parseOSM();
    const stream = createReadStream(pbfPath);

    stream
      .on('error', reject)
      .pipe(parser)
      .on('error', reject)
      .pipe(
        through.obj((items, _enc, next) => {
          onBatch(items);
          next();
        })
      )
      .on('finish', resolvePromise)
      .on('error', reject);
  });
}

// --- Pass 1: collect ATM nodes + ATM ways (and their node IDs) -------------
console.log(`[${COUNTRY}] Pass 1: streaming ${PBF_PATH}...`);
const t0 = Date.now();
const atms = [];
const pendingWays = [];
const neededNodeIds = new Set();
let seenItems = 0;

await streamPbf(PBF_PATH, (items) => {
  for (const item of items) {
    seenItems++;
    if (seenItems % 2_000_000 === 0) {
      console.log(
        `[${COUNTRY}] Pass 1 progress: ${(seenItems / 1_000_000).toFixed(1)}M elements, ${atms.length} ATM nodes, ${pendingWays.length} ATM ways`
      );
    }

    if (item.type === 'node' && isAtmTags(item.tags)) {
      atms.push(buildAtmRecord('n', item.id, item.lat, item.lon, item.tags));
    } else if (item.type === 'way' && isAtmTags(item.tags) && Array.isArray(item.refs) && item.refs.length > 0) {
      pendingWays.push({ id: item.id, refs: item.refs, tags: item.tags });
      for (const ref of item.refs) neededNodeIds.add(ref);
    }
  }
});

console.log(
  `[${COUNTRY}] Pass 1 done in ${((Date.now() - t0) / 1000).toFixed(1)}s: ${atms.length} ATM nodes, ${pendingWays.length} ATM ways (${neededNodeIds.size} way nodes to resolve)`
);

// --- Pass 2: resolve coordinates for way nodes only ------------------------
if (pendingWays.length > 0) {
  const t1 = Date.now();
  const nodeCoords = new Map();
  let pass2Items = 0;

  await streamPbf(PBF_PATH, (items) => {
    for (const item of items) {
      pass2Items++;
      if (pass2Items % 3_000_000 === 0) {
        console.log(
          `[${COUNTRY}] Pass 2 progress: ${(pass2Items / 1_000_000).toFixed(1)}M elements, resolved ${nodeCoords.size}/${neededNodeIds.size} way nodes`
        );
      }
      if (item.type === 'node' && neededNodeIds.has(item.id)) {
        nodeCoords.set(item.id, [item.lat, item.lon]);
      }
    }
  });

  let resolvedWays = 0;
  for (const w of pendingWays) {
    let sumLat = 0;
    let sumLng = 0;
    let count = 0;
    for (const ref of w.refs) {
      const c = nodeCoords.get(ref);
      if (c) {
        sumLat += c[0];
        sumLng += c[1];
        count++;
      }
    }
    if (count > 0) {
      atms.push(buildAtmRecord('w', w.id, sumLat / count, sumLng / count, w.tags));
      resolvedWays++;
    }
  }

  console.log(
    `[${COUNTRY}] Pass 2 done in ${((Date.now() - t1) / 1000).toFixed(1)}s: resolved ${resolvedWays}/${pendingWays.length} ATM ways`
  );
}

// --- Split into Web Mercator tiles (z11, subdivide to z13 if > 1500) -------
const z11Buckets = new Map();
for (const atm of atms) {
  const t = latLngToTile(atm.lat, atm.lng, BASE_ZOOM);
  const k = tileKey(t.z, t.x, t.y);
  let bucket = z11Buckets.get(k);
  if (!bucket) {
    bucket = [];
    z11Buckets.set(k, bucket);
  }
  bucket.push(atm);
}

const countryTiles = {};
let subdividedCount = 0;

for (const [k11, bucket] of z11Buckets.entries()) {
  if (bucket.length > SUBDIVIDE_THRESHOLD) {
    subdividedCount++;
    for (const atm of bucket) {
      const t13 = latLngToTile(atm.lat, atm.lng, SUB_ZOOM);
      const k13 = tileKey(t13.z, t13.x, t13.y);
      if (!countryTiles[k13]) countryTiles[k13] = [];
      countryTiles[k13].push(atm);
    }
  } else {
    countryTiles[k11] = bucket;
  }
}

// --- Write public/atm-tiles/{z}/{x}/{y}.json (merging border tiles by id) --
const TILES_ROOT = resolve('public/atm-tiles');
mkdirSync(TILES_ROOT, { recursive: true });

let totalTileBytes = 0;
let largestTile = { key: null, rawBytes: 0, gzBytes: 0, count: 0 };

for (const [key, list] of Object.entries(countryTiles)) {
  const filePath = resolve(TILES_ROOT, `${key}.json`);
  mkdirSync(dirname(filePath), { recursive: true });

  // Merge with existing tile if another country touches the same border tile.
  let merged = list;
  if (existsSync(filePath)) {
    const existing = JSON.parse(readFileSync(filePath, 'utf8'));
    const byId = new Map();
    for (const a of existing) byId.set(a.id, a);
    for (const a of list) byId.set(a.id, a);
    merged = [...byId.values()];
  }

  const json = JSON.stringify(merged);
  writeFileSync(filePath, json, 'utf8');

  const rawBytes = Buffer.byteLength(json, 'utf8');
  totalTileBytes += rawBytes;
  if (rawBytes > largestTile.rawBytes) {
    largestTile = {
      key,
      rawBytes,
      gzBytes: gzipSync(json).length,
      count: merged.length,
    };
  }
}

// --- Write country offline ATM bundle: public/packs/atm-{COUNTRY}.json -----
const PACKS_DIR = resolve('public/packs');
mkdirSync(PACKS_DIR, { recursive: true });

const generated = new Date().toISOString();
const bundle = {
  country: COUNTRY,
  generated,
  count: atms.length,
  tiles: countryTiles,
};
const bundleJson = JSON.stringify(bundle);
const bundlePath = resolve(PACKS_DIR, `atm-${COUNTRY}.json`);
writeFileSync(bundlePath, bundleJson, 'utf8');

// --- Update public/atm-tiles/index.json ------------------------------------
const indexPath = resolve(TILES_ROOT, 'index.json');
let indexData = {
  generated,
  source: 'OpenStreetMap via Geofabrik extracts',
  odbl: '© OpenStreetMap contributors (ODbL: https://www.openstreetmap.org/copyright)',
  countries: [],
  counts: {},
  tiles: [],
};
if (existsSync(indexPath)) {
  indexData = JSON.parse(readFileSync(indexPath, 'utf8'));
}

const countrySet = new Set(indexData.countries || []);
countrySet.add(COUNTRY);
const tileSet = new Set(indexData.tiles || []);
for (const key of Object.keys(countryTiles)) tileSet.add(key);

indexData.generated = generated;
indexData.countries = [...countrySet].sort();
indexData.counts = { ...(indexData.counts || {}), [COUNTRY]: atms.length };
indexData.tiles = [...tileSet].sort();

writeFileSync(indexPath, JSON.stringify(indexData, null, 2) + '\n', 'utf8');

// --- Print statistics ------------------------------------------------------
const bundleRawKB = (Buffer.byteLength(bundleJson, 'utf8') / 1024).toFixed(1);
const bundleGzKB = (gzipSync(bundleJson).length / 1024).toFixed(1);

console.log(`\n=== ${COUNTRY} ATM Statistics ===`);
console.log(`- Total ATMs: ${atms.length}`);
console.log(`- Tile count: ${Object.keys(countryTiles).length} (subdivided z11->z13: ${subdividedCount})`);
console.log(`- Total tile JSON size: ${(totalTileBytes / 1024).toFixed(1)} KB`);
console.log(
  `- Largest tile: ${largestTile.key} (${largestTile.count} ATMs, ${(largestTile.rawBytes / 1024).toFixed(1)} KB raw / ${(largestTile.gzBytes / 1024).toFixed(1)} KB gzipped)`
);
console.log(`- Country bundle: public/packs/atm-${COUNTRY}.json (${bundleRawKB} KB raw / ${bundleGzKB} KB gzipped)\n`);
