// Processes Natural Earth 50m admin-0 countries into:
// 1. public/geo/countries.geojson (compact, < 3 MB, properties: ISO_A3, NAME, LABEL_X, LABEL_Y)
// 2. data-pipeline/regions/<ISO_A3>.geojson (individual country polygons for pmtiles --region)

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const INPUT = resolve('data-pipeline/raw/ne_50m_admin_0_countries.geojson');
const OUTPUT = resolve('public/geo/countries.geojson');
const REGIONS_DIR = resolve('data-pipeline/regions');

const TARGET_REGIONS = new Set(['AZE', 'TUR']);

// Round coordinates to 3 decimal places (~110 m, ideal for zoom <= 4 world overlay).
function roundCoords(coords) {
  if (typeof coords[0] === 'number') {
    return [Number(coords[0].toFixed(3)), Number(coords[1].toFixed(3))];
  }
  return coords.map(roundCoords);
}

// Compute simple bounding-box center of the largest ring as fallback if LABEL_X/Y missing.
function fallbackLabelPoint(geometry) {
  const rings =
    geometry.type === 'Polygon'
      ? [geometry.coordinates[0]]
      : geometry.coordinates.map((poly) => poly[0]);

  let largest = rings[0];
  for (const ring of rings) {
    if (ring.length > largest.length) largest = ring;
  }

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of largest) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [Number(((minX + maxX) / 2).toFixed(3)), Number(((minY + maxY) / 2).toFixed(3))];
}

// Natural Earth sometimes sets ISO_A3 = "-99" (e.g. France, Norway); fall back to ISO_A3_EH / ADM0_A3.
function pickIsoA3(props) {
  for (const key of ['ISO_A3', 'ISO_A3_EH', 'ADM0_A3']) {
    const val = props[key];
    if (typeof val === 'string' && /^[A-Z]{3}$/.test(val)) return val;
  }
  return null;
}

const raw = JSON.parse(readFileSync(INPUT, 'utf8'));
mkdirSync(resolve('public/geo'), { recursive: true });
mkdirSync(REGIONS_DIR, { recursive: true });

const features = [];
const seenIso = new Set();

for (const f of raw.features) {
  if (!f.geometry || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) {
    continue;
  }

  const iso = pickIsoA3(f.properties || {});
  if (!iso || seenIso.has(iso)) continue;
  seenIso.add(iso);

  const name = f.properties.NAME || f.properties.ADMIN || iso;
  let labelX = Number(f.properties.LABEL_X);
  let labelY = Number(f.properties.LABEL_Y);
  if (!Number.isFinite(labelX) || !Number.isFinite(labelY)) {
    [labelX, labelY] = fallbackLabelPoint(f.geometry);
  } else {
    labelX = Number(labelX.toFixed(3));
    labelY = Number(labelY.toFixed(3));
  }

  const simplifiedGeom = {
    type: f.geometry.type,
    coordinates: roundCoords(f.geometry.coordinates),
  };

  features.push({
    type: 'Feature',
    id: iso,
    properties: {
      ISO_A3: iso,
      NAME: name,
      LABEL_X: labelX,
      LABEL_Y: labelY,
    },
    geometry: simplifiedGeom,
  });

  if (TARGET_REGIONS.has(iso)) {
    // Save full-precision geometry for pmtiles --region extraction.
    writeFileSync(
      resolve(REGIONS_DIR, `${iso}.geojson`),
      JSON.stringify({ type: 'Feature', properties: { ISO_A3: iso, NAME: name }, geometry: f.geometry }),
      'utf8'
    );
  }
}

const outJson = JSON.stringify({ type: 'FeatureCollection', features });
writeFileSync(OUTPUT, outJson, 'utf8');

const sizeMB = (Buffer.byteLength(outJson, 'utf8') / 1024 / 1024).toFixed(2);
console.log(`Wrote ${features.length} countries to public/geo/countries.geojson (${sizeMB} MB)`);
