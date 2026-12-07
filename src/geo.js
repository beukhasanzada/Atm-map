// Pure geographic math helpers (no DOM or MapLibre dependencies, easy to unit-test).

const EARTH_RADIUS_M = 6371000;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function toDeg(rad) {
  return (rad * 180) / Math.PI;
}

// Returns the great-circle distance in meters between two lat/lng points (Haversine formula).
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(a));
}

// Returns a new array containing only ATMs within `radiusKm` of `center` ({ lat, lng }).
// Each returned item includes its `distance` in meters.
export function filterByRadius(atms, center, radiusKm) {
  const maxMeters = radiusKm * 1000;
  const result = [];

  for (const atm of atms) {
    const distance = haversineMeters(center.lat, center.lng, atm.lat, atm.lng);
    if (distance <= maxMeters) {
      result.push({ ...atm, distance });
    }
  }

  return result;
}

// Returns a new array of ATMs sorted ascending by distance from `center` ({ lat, lng }).
// Does not mutate the original array.
export function sortByDistance(atms, center) {
  return atms
    .map((atm) => ({
      ...atm,
      distance:
        typeof atm.distance === 'number'
          ? atm.distance
          : haversineMeters(center.lat, center.lng, atm.lat, atm.lng),
    }))
    .sort((a, b) => a.distance - b.distance);
}

// Returns the compass bearing in degrees (0 = North, 90 = East, 180 = South, 270 = West).
export function bearingDegrees(lat1, lng1, lat2, lng2) {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLng = toRad(lng2 - lng1);

  const y = Math.sin(dLng) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng);

  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Turns a bearing in degrees into a short compass label (N, NE, E, ...).
export function compassLabel(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}

// Builds a GeoJSON Polygon approximating a circle of `radiusKm` around `center` ({ lat, lng }).
export function createCircleGeoJson(center, radiusKm, steps = 64) {
  const coords = [];
  const latRad = toRad(center.lat);
  const radiusMeters = radiusKm * 1000;
  const latMetersPerDeg = 111320;
  const lngMetersPerDeg = 111320 * Math.cos(latRad);

  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const dLat = (radiusMeters * Math.sin(angle)) / latMetersPerDeg;
    const dLng = (radiusMeters * Math.cos(angle)) / lngMetersPerDeg;
    coords.push([center.lng + dLng, center.lat + dLat]);
  }

  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [coords],
        },
        properties: { radiusKm },
      },
    ],
  };
}

// Ray-casting point-in-polygon check for a single linear ring [[lng, lat], ...].
export function pointInRing(lng, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersects =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

function pointInPolygonCoords(lng, lat, polygonCoords) {
  if (!polygonCoords?.length || !pointInRing(lng, lat, polygonCoords[0])) {
    return false;
  }
  // Exclude points inside interior holes.
  for (let i = 1; i < polygonCoords.length; i++) {
    if (pointInRing(lng, lat, polygonCoords[i])) return false;
  }
  return true;
}

// Finds which country feature in countriesGeoJson contains (lat, lng).
export function findCountryAtPoint(countriesGeoJson, lat, lng) {
  if (!countriesGeoJson?.features) return null;

  for (const feature of countriesGeoJson.features) {
    const geom = feature.geometry;
    if (!geom) continue;

    let match = false;
    if (geom.type === 'Polygon') {
      match = pointInPolygonCoords(lng, lat, geom.coordinates);
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        if (pointInPolygonCoords(lng, lat, poly)) {
          match = true;
          break;
        }
      }
    }

    if (match) {
      return {
        iso: feature.properties?.ISO_A3 || feature.id,
        name: feature.properties?.NAME || feature.properties?.ISO_A3 || 'Unknown',
      };
    }
  }

  return null;
}
