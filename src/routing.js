// Walking route helper:
// - Online: queries the free FOSSGIS public Valhalla server (prototype/dev use, max 1 req/s).
// - Offline (or if Valhalla fails): falls back to a straight line with distance, walk time, and bearing.

import { bearingDegrees, compassLabel, haversineMeters } from './geo.js';

const VALHALLA_URL = 'https://valhalla1.openstreetmap.de/route';
const WALK_SPEED_MPS = 1.33; // Average walking speed (~4.8 km/h) for offline estimates.

// Decodes Valhalla's precision-6 encoded polyline into [[lng, lat], ...] coordinates.
function decodePolyline6(encoded) {
  const coords = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e6, lat / 1e6]);
  }

  return coords;
}

// Builds a simple straight-line route for offline guidance.
function buildStraightLineRoute(from, to) {
  const distanceMeters = haversineMeters(from.lat, from.lng, to.lat, to.lng);
  const durationSeconds = distanceMeters / WALK_SPEED_MPS;
  const bearingDeg = bearingDegrees(from.lat, from.lng, to.lat, to.lng);

  return {
    mode: 'offline',
    distanceMeters,
    durationSeconds,
    bearingDeg,
    compass: compassLabel(bearingDeg),
    geometry: {
      type: 'LineString',
      coordinates: [
        [from.lng, from.lat],
        [to.lng, to.lat],
      ],
    },
  };
}

// Gets a walking route from { lat, lng } to { lat, lng }.
// Automatically falls back to straight-line guidance if offline or if the server is unreachable.
export async function getWalkingRoute(from, to, { isOnline = navigator.onLine } = {}) {
  if (!isOnline) {
    return buildStraightLineRoute(from, to);
  }

  try {
    const response = await fetch(VALHALLA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [
          { lat: from.lat, lon: from.lng },
          { lat: to.lat, lon: to.lng },
        ],
        costing: 'pedestrian',
        units: 'kilometers',
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`Valhalla HTTP ${response.status}`);
    }

    const data = await response.json();
    const leg = data?.trip?.legs?.[0];
    const summary = data?.trip?.summary;
    if (!leg?.shape || !summary) {
      throw new Error('Unexpected Valhalla response');
    }

    return {
      mode: 'online',
      distanceMeters: summary.length * 1000,
      durationSeconds: summary.time,
      geometry: {
        type: 'LineString',
        coordinates: decodePolyline6(leg.shape),
      },
    };
  } catch {
    // Server unreachable, timed out, or no internet -> fall back to straight-line guidance.
    return buildStraightLineRoute(from, to);
  }
}
