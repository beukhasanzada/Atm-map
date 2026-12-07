// Custom PMTiles Source reading byte slices directly from OPFS files,
// plus offline multi-country MapLibre style builder (world-low + downloaded packs).

import { PMTiles } from 'pmtiles';
import { layers, namedTheme } from 'protomaps-themes-base';

const WORLD_SPLIT_ZOOM = 5;

// Implements the pmtiles `Source` interface: { getKey(), getBytes(offset, length, signal) }.
export class OpfsPmtilesSource {
  constructor(key, filename, storage) {
    this.key = key;
    this.filename = filename;
    this.storage = storage;
  }

  getKey() {
    return this.key;
  }

  async getBytes(offset, length, signal) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const data = await this.storage.readSlice(this.filename, offset, length);
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return { data };
  }
}

export function buildOpfsPackKey(countryId, filename) {
  return `opfs-pack/${countryId}/${filename}`;
}

export function registerOpfsPackWithProtocol(protocol, packMeta, storage) {
  const key = buildOpfsPackKey(packMeta.id, packMeta.opfsFile);
  const source = new OpfsPmtilesSource(key, packMeta.opfsFile, storage);
  protocol.add(new PMTiles(source));
  return key;
}

export function unregisterOpfsPackFromProtocol(protocol, key) {
  if (protocol?.tiles && key) {
    protocol.tiles.delete(key);
  }
}

const LOCAL_ASSET_CACHE = 'atm-map-local-assets';

// Pre-warms sprites and common glyph ranges in Cache API while online so offline
// MapLibre styles never abort on sprite/font loads when offline (before a service worker).
export async function warmOfflineAssets(origin) {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(LOCAL_ASSET_CACHE);
    const paths = [
      '/sprites/light.json',
      '/sprites/light.png',
      '/sprites/light@2x.json',
      '/sprites/light@2x.png',
    ];
    for (const font of ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic']) {
      for (const range of ['0-255.pbf', '256-511.pbf', '512-767.pbf', '1024-1279.pbf']) {
        paths.push(`/fonts/${encodeURIComponent(font)}/${range}`);
      }
    }

    await Promise.all(
      paths.map(async (p) => {
        const url = `${origin}${p}`;
        if (await cache.match(url)) return;
        const res = await fetch(url);
        if (res.ok) await cache.put(url, res);
      })
    );
  } catch {
    // Non-fatal if Cache API or network is unavailable.
  }
}

// Registers `local-asset://` protocol backed by Cache API -> network fallback.
export function registerLocalAssetProtocol(maplibregl, origin) {
  maplibregl.addProtocol('local-asset', async (params, abortController) => {
    const relPath = params.url.replace(/^local-asset:\/+/, '');
    const httpUrl = `${origin}/${relPath}`;

    let response = null;
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(LOCAL_ASSET_CACHE);
        response = await cache.match(httpUrl);
      } catch {
        // Ignore cache read error.
      }
    }

    if (!response && navigator.onLine) {
      try {
        const netRes = await fetch(httpUrl, { signal: abortController?.signal });
        if (netRes.ok) {
          if (typeof caches !== 'undefined') {
            try {
              const cache = await caches.open(LOCAL_ASSET_CACHE);
              await cache.put(httpUrl, netRes.clone());
            } catch {
              // Ignore cache write error.
            }
          }
          response = netRes;
        }
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
      }
    }

    if (!response) {
      if (params.type === 'json') return { data: {} };
      return { data: new ArrayBuffer(0) };
    }

    if (params.type === 'json') {
      return { data: await response.json() };
    }
    if (params.type === 'string') {
      return { data: await response.text() };
    }
    return { data: await response.arrayBuffer() };
  });
}

// Builds the offline MapLibre style:
// - `world-low.pmtiles` for zoom < 5 (maxzoom <= 5)
// - One vector source per downloaded OPFS country pack (layers suffixed by `-{ID}`, minzoom >= 5)
// - Falls back to `/tiles/baku.pmtiles` only if no OPFS country packs are downloaded yet.
export function createOfflinePackStyle({
  origin,
  assetPrefix = origin,
  worldPmtilesUrl = '/tiles/world-low.pmtiles',
  downloadedPacks = [],
  fallbackBakuUrl = '/tiles/baku.pmtiles',
} = {}) {
  const attribution =
    '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, ' +
    '<a href="https://protomaps.com">Protomaps</a>';

  const lightTheme = namedTheme('light');
  const allWorldLayers = layers('world', lightTheme, 'en');
  const backgroundLayer = allWorldLayers.find((l) => l.type === 'background');

  // World basemap layers: strictly below zoom 5 so they never overlap country pack layers.
  const worldLayers = allWorldLayers
    .filter((l) => l.type !== 'background' && (l.minzoom ?? 0) < WORLD_SPLIT_ZOOM)
    .map((l) => ({
      ...l,
      id: `world-${l.id}`,
      maxzoom: Math.min(l.maxzoom ?? WORLD_SPLIT_ZOOM, WORLD_SPLIT_ZOOM),
    }));

  const sources = {
    world: {
      type: 'vector',
      url: `pmtiles://${origin}${worldPmtilesUrl}`,
      attribution,
    },
  };

  const countryLayers = [];

  if (downloadedPacks.length > 0) {
    for (const pack of downloadedPacks) {
      const sourceName = `pack-${pack.id}`;
      const protocolKey = pack.protocolKey || buildOpfsPackKey(pack.id, pack.opfsFile);

      sources[sourceName] = {
        type: 'vector',
        url: `pmtiles://${protocolKey}`,
        attribution,
      };

      const packLayers = layers(sourceName, lightTheme, 'en')
        .filter((l) => l.type !== 'background' && (l.maxzoom ?? 24) > WORLD_SPLIT_ZOOM)
        .map((l) => ({
          ...l,
          id: `${l.id}-${pack.id}`,
          minzoom: Math.max(l.minzoom ?? 0, WORLD_SPLIT_ZOOM),
        }));

      countryLayers.push(...packLayers);
    }
  } else if (fallbackBakuUrl) {
    sources.region = {
      type: 'vector',
      url: `pmtiles://${origin}${fallbackBakuUrl}`,
      attribution,
    };

    const bakuLayers = layers('region', lightTheme, 'en')
      .filter((l) => l.type !== 'background' && (l.maxzoom ?? 24) > WORLD_SPLIT_ZOOM)
      .map((l) => ({
        ...l,
        id: `${l.id}-fallback`,
        minzoom: Math.max(l.minzoom ?? 0, WORLD_SPLIT_ZOOM),
      }));

    countryLayers.push(...bakuLayers);
  }

  return {
    version: 8,
    glyphs: `${assetPrefix}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${assetPrefix}/sprites/light`,
    sources,
    layers: [backgroundLayer, ...worldLayers, ...countryLayers],
  };
}
