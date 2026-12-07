// --- Imports ---------------------------------------------------------------
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

import { Protocol } from 'pmtiles';

import './style.css';
import {
  getActiveAtms,
  getAtmById,
  getAtmsInRadius,
  getBankList,
  getFallbackLocalAtms,
  replaceActiveAtms,
  toAtmGeoJson,
} from './atms.js';
import { createCircleGeoJson, filterByRadius, findCountryAtPoint, haversineMeters } from './geo.js';
import { t } from './i18n.js';
import {
  classifyGeolocationError,
  debounce,
  getGeolocationErrorKey,
} from './mobileHelpers.js';
import {
  hideNativeSplash,
  requestPlatformPosition,
  syncNativeStatusBar,
} from './nativeBridge.js';
import {
  createOfflinePackStyle,
  registerLocalAssetProtocol,
  registerOpfsPackWithProtocol,
  unregisterOpfsPackFromProtocol,
  warmOfflineAssets,
} from './opfsPmtilesSource.js';
import { checkPackUpdates, createPackDownloader } from './packDownloader.js';
import { checkOfflineCapabilities, createPackStorage } from './packStorage.js';
import { getWalkingRoute } from './routing.js';
import {
  ATM_TILES_BASE_URL,
  createStaticAtmSource,
  ENABLE_OVERPASS_FALLBACK,
} from './staticAtmSource.js';
import { createUI } from './ui.js';
import { createWorldOverlay } from './worldOverlay.js';

// --- Settings & Regions ----------------------------------------------------
const BAKU_CENTER = [49.8516, 40.3777];
const ONLINE_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const WORLD_PMTILES = '/tiles/world-low.pmtiles';
const DETAIL_MIN_ZOOM = 6;
const DRAG_DEBOUNCE_MS = 300;
const LIST_PAGE_SIZE = 30;
const LONG_PRESS_MS = 550;
const LONG_PRESS_MOVE_PX = 10;

const REGIONS = {
  baku: {
    id: 'baku',
    name: 'Baku',
    bbox: [
      [49.7, 40.3],
      [50.1, 40.52],
    ],
    pmtiles: '/tiles/baku.pmtiles',
  },
};

const ACTIVE_REGION = REGIONS.baku;

// --- 1. Single source of truth ---------------------------------------------
const state = {
  referencePoint: {
    lat: BAKU_CENTER[1],
    lng: BAKU_CENTER[0],
    mode: 'gps', // 'gps' | 'test'
  },
  radiusMode: 'auto', // 'auto' | 1 | 2 | 5 | 10 | 20
  radiusKm: 1,
};

let currentMode = navigator.onLine ? 'online' : 'offline';
let selectedBankKey = 'ALL';
let only24h = false;
let visibleLimit = LIST_PAGE_SIZE;
let realGpsLocation = null;
let isPlacingTestLocation = false;
let selectedAtm = null;
let activeRoute = null;
let lastMeta = null;
let noTileData = false;
let noOfflineData = false;
let myLocationMarker = null;
let testLocationMarker = null;
let dragDebounceTimer = null;

// Phase 3 & 4 pack manager + overlay state
const offlineCapabilities = checkOfflineCapabilities();
const packStorage = createPackStorage();
const registeredPacks = new Map(); // countryId -> { ...meta, protocolKey }
const installedMetasMap = new Map(); // countryId -> meta
const downloadProgressMap = new Map(); // countryId -> { state, bytesWritten, totalBytes, percent, speedBps }
let packCatalog = null;
let packUpdates = new Map();
let openCountryIso = null;
let selectedCountryQuality = 'standard';
let offlineSearchQuery = '';
let gpsSuggestionChecked = false;

function isInsideBbox(lng, lat, [[west, south], [east, north]]) {
  return lng >= west && lng <= east && lat >= south && lat <= north;
}

function getOfflineBadgeLabel() {
  if (registeredPacks.size > 0) {
    const names = [...registeredPacks.values()].map((p) => p.name || p.id).join(', ');
    return `Offline - ${names}`;
  }
  return `Offline - ${ACTIVE_REGION.name}`;
}

function isReferenceInsideDownloadedPacks(ref) {
  if (registeredPacks.size === 0) {
    return isInsideBbox(ref.lng, ref.lat, ACTIVE_REGION.bbox);
  }
  for (const pack of registeredPacks.values()) {
    const cat = packCatalog?.countries?.find((c) => c.id === pack.id);
    const bbox = cat?.bbox;
    if (
      Array.isArray(bbox) &&
      bbox.length === 4 &&
      ref.lng >= bbox[0] &&
      ref.lng <= bbox[2] &&
      ref.lat >= bbox[1] &&
      ref.lat <= bbox[3]
    ) {
      return true;
    }
  }
  return false;
}

// --- 2. Register PMTiles + local-asset protocols & build offline style ---
const pmtilesProtocol = new Protocol();
maplibregl.addProtocol('pmtiles', pmtilesProtocol.tile);
registerLocalAssetProtocol(maplibregl, window.location.origin);

function buildCurrentOfflineStyle() {
  const downloaded = [...registeredPacks.values()];
  return createOfflinePackStyle({
    origin: window.location.origin,
    assetPrefix: 'local-asset:/',
    worldPmtilesUrl: WORLD_PMTILES,
    downloadedPacks: downloaded,
    fallbackBakuUrl: downloaded.length === 0 ? ACTIVE_REGION.pmtiles : null,
  });
}

// --- 3. Create the map -----------------------------------------------------
function prefersReducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

const map = new maplibregl.Map({
  container: 'map',
  style: currentMode === 'online' ? ONLINE_STYLE : buildCurrentOfflineStyle(),
  center: BAKU_CENTER,
  zoom: 12,
  minZoom: 1,
  touchZoomRotate: true,
  dragRotate: true,
  attributionControl: false,
});

function moveMapTo(options) {
  if (prefersReducedMotion()) {
    map.jumpTo({ center: options.center, zoom: options.zoom, padding: options.padding });
  } else {
    map.flyTo(options);
  }
}

function easeMapTo(options) {
  if (prefersReducedMotion()) {
    map.jumpTo({ center: options.center, zoom: options.zoom });
  } else {
    map.easeTo(options);
  }
}

function fitMapBounds(bounds, options) {
  map.fitBounds(bounds, prefersReducedMotion() ? { ...options, duration: 0 } : options);
}

map.addControl(new maplibregl.AttributionControl({ compact: false }), 'bottom-right');

// --- 4. Wire up the UI -----------------------------------------------------
const ui = createUI({
  onMyLocation: () => handleMyLocationClick(),
  onToggleTestPlacement: () => setTestPlacement(!isPlacingTestLocation),
  onUseRealGps: () => handleUseRealGps(),
  onClearCache: () => handleClearCache(),
  onRetrySearch: () => startSearch(),
  onShowMore: () => {
    visibleLimit += LIST_PAGE_SIZE;
    refreshViews();
  },
  onSelectRadiusMode: (mode) => {
    state.radiusMode = mode;
    state.radiusKm = mode === 'auto' ? 1 : mode;
    visibleLimit = LIST_PAGE_SIZE;
    startSearch();
  },
  onSelectBank: (bankKey) => {
    selectedBankKey = bankKey;
    visibleLimit = LIST_PAGE_SIZE;
    refreshViews();
  },
  onToggle24h: (enabled) => {
    only24h = enabled;
    visibleLimit = LIST_PAGE_SIZE;
    refreshViews();
  },
  onSelectAtm: (atm) => selectAtm(atm),
  onFocusAtm: (atm) => focusAtmOnMap(atm),
  onRouteAtm: (atm) => {
    selectAtm(atm);
    requestRoute();
  },
  onCloseDetail: () => closeDetail(),
  onRequestRoute: () => requestRoute(),
  onClearRoute: () => clearRoute(),
  onOpenOfflinePanel: () => refreshOfflinePanel(),
  onToggleOverlay: (visible) => worldOverlay.setVisible(visible),
  onSearchOfflineCountries: (q) => {
    offlineSearchQuery = q;
    refreshOfflinePanel();
  },
  onSelectOfflineCountry: (iso) => openCountrySheet(iso),
  onCloseCountry: () => {
    openCountryIso = null;
    ui.showListView();
  },
  onSelectCountryQuality: (iso, quality) => {
    selectedCountryQuality = quality;
    if (openCountryIso === iso) refreshOpenCountrySheet();
  },
  onDownloadPack: (iso, quality) => handleStartDownload(iso, quality),
  onPausePack: (iso) => packDownloader.pause(iso),
  onResumePack: (iso, quality) => handleStartDownload(iso, quality, { isResume: true }),
  onCancelPack: (iso) => packDownloader.cancel(iso),
  onDeletePack: (iso) => handleDeletePack(iso),
  onDeleteAllPacks: () => handleDeleteAllPacks(),
  onSuggestDownload: (iso) => {
    openCountrySheet(iso);
    handleStartDownload(iso, 'standard');
  },
  onSuggestDismiss: (iso) => {
    try {
      localStorage.setItem(`dismissed_suggest_${iso}`, '1');
    } catch {
      // Ignore storage errors.
    }
  },
  onThemeChange: (theme) => {
    syncNativeStatusBar(theme);
  },
});

syncNativeStatusBar(ui.getTheme());

let splashDismissed = false;
function dismissSplash() {
  if (splashDismissed) return;
  splashDismissed = true;
  hideNativeSplash();
  const splashEl = document.getElementById('app-splash');
  if (!splashEl) return;
  if (prefersReducedMotion()) {
    splashEl.hidden = true;
    return;
  }
  splashEl.classList.add('is-hidden');
  setTimeout(() => {
    splashEl.hidden = true;
  }, 320);
}

map.once('render', dismissSplash);
map.once('load', dismissSplash);
setTimeout(dismissSplash, 3500);

// --- 5. World coverage overlay + Pack manager + Static ATM tile source ---
const worldOverlay = createWorldOverlay({
  map,
  isPlacingTestLocation: () => isPlacingTestLocation,
  onCountryTap: (iso) => openCountrySheet(iso),
});

function buildCountryStatusMap() {
  const statusMap = new Map();
  const countries = packCatalog?.countries || worldOverlay.getCountriesGeoJson()?.features?.map((f) => ({
    id: f.properties.ISO_A3,
    status: installedMetasMap.get(f.properties.ISO_A3)?.state === 'completed' ? 'available' : 'soon',
  })) || [];

  for (const c of countries) {
    const meta = installedMetasMap.get(c.id);
    const prog = downloadProgressMap.get(c.id);
    if (meta?.state === 'downloading' || prog?.state === 'downloading' || prog?.state === 'verifying') {
      statusMap.set(c.id, { status: 'downloading', percent: prog?.percent ?? 0 });
    } else if (meta?.state === 'completed') {
      statusMap.set(c.id, { status: 'downloaded', percent: 100 });
    } else if (c.status === 'available') {
      statusMap.set(c.id, { status: 'available', percent: 0 });
    } else {
      statusMap.set(c.id, { status: 'soon', percent: 0 });
    }
  }
  return statusMap;
}

function getCountryEntry(iso) {
  const fromCatalog = packCatalog?.countries?.find((c) => c.id === iso);
  if (fromCatalog) return fromCatalog;

  const meta = installedMetasMap.get(iso);
  const feat = worldOverlay.getCountriesGeoJson()?.features?.find((f) => f.properties.ISO_A3 === iso);
  return {
    id: iso,
    name: meta?.name || feat?.properties?.NAME || iso,
    status: meta?.state === 'completed' ? 'available' : 'soon',
    basemap: meta
      ? [{ quality: meta.quality || 'standard', bytes: meta.basemapTotalBytes || 0, maxzoom: meta.maxzoom || 13 }]
      : [],
    atm: meta ? { bytes: meta.atmBytes || 0, count: 0 } : null,
  };
}

function syncOverlayStatuses() {
  worldOverlay.updateStatuses(buildCountryStatusMap());
}

async function refreshOfflinePanel() {
  const estimate = await packStorage.getStorageEstimate();
  const countries = packCatalog?.countries || [...installedMetasMap.values()].map((m) => getCountryEntry(m.id));
  ui.renderOfflinePanel({
    capabilities: offlineCapabilities,
    storageEstimate: estimate,
    countries,
    installedMap: installedMetasMap,
    updatesMap: packUpdates,
    progressMap: downloadProgressMap,
    searchQuery: offlineSearchQuery,
  });
}

async function refreshOpenCountrySheet() {
  if (!openCountryIso) return;
  const country = getCountryEntry(openCountryIso);
  const meta = installedMetasMap.get(openCountryIso) || null;
  const progress = downloadProgressMap.get(openCountryIso) || null;
  const updateInfo = packUpdates.get(openCountryIso) || null;
  const storageEstimate = await packStorage.getStorageEstimate();

  if (country.basemap?.length && !country.basemap.some((b) => b.quality === selectedCountryQuality)) {
    selectedCountryQuality = country.basemap[0].quality;
  }

  ui.showCountrySheet({
    country,
    selectedQuality: selectedCountryQuality,
    meta,
    progress,
    updateInfo,
    capabilities: offlineCapabilities,
    storageEstimate,
    isOnline: currentMode === 'online',
  });
}

function openCountrySheet(iso) {
  openCountryIso = iso;
  selectedAtm = null;
  updateSelectedHighlight();
  const meta = installedMetasMap.get(iso);
  selectedCountryQuality = meta?.quality || 'standard';
  refreshOpenCountrySheet();
}

async function handleStartDownload(iso, quality, { isResume = false } = {}) {
  if (currentMode !== 'online') {
    ui.setLocationStatus('Download needs internet');
    refreshOpenCountrySheet();
    return;
  }
  const country = getCountryEntry(iso);
  if (!country || country.status !== 'available' || !country.atm) return;

  try {
    if (isResume) {
      await packDownloader.resume(iso, country, { quality });
    } else {
      await packDownloader.downloadPack(country, { quality });
    }
  } catch (err) {
    ui.setLocationStatus(err?.message || 'Pack download failed');
    refreshOpenCountrySheet();
    refreshOfflinePanel();
  }
}

async function handleDeletePack(iso) {
  await packDownloader.removePack(iso);
  refreshOpenCountrySheet();
  refreshOfflinePanel();
}

async function handleDeleteAllPacks() {
  const ids = [...installedMetasMap.keys()];
  for (const id of ids) {
    await packDownloader.removePack(id);
  }
  refreshOpenCountrySheet();
  refreshOfflinePanel();
}

function maybeShowFirstRunSuggestion() {
  if (gpsSuggestionChecked || !realGpsLocation || currentMode !== 'online') return;
  const geo = worldOverlay.getCountriesGeoJson();
  if (!geo || !packCatalog) return;

  gpsSuggestionChecked = true;
  const match = findCountryAtPoint(geo, realGpsLocation.lat, realGpsLocation.lng);
  if (!match) return;

  const cat = packCatalog.countries?.find((c) => c.id === match.iso);
  if (!cat || cat.status !== 'available') return;

  const meta = installedMetasMap.get(match.iso);
  if (meta?.state === 'completed') return;

  try {
    if (localStorage.getItem(`dismissed_suggest_${match.iso}`) === '1') return;
  } catch {
    // Ignore storage errors.
  }

  ui.showGpsSuggestion(match.iso, cat.name);
}

async function syncRegisteredPacks() {
  const installed = await packStorage.getAllPackMeta();
  installedMetasMap.clear();
  for (const meta of installed) {
    if (meta?.id) installedMetasMap.set(meta.id, meta);
  }

  const completedIds = new Set();

  for (const meta of installed) {
    if (meta?.state === 'completed' && meta.opfsFile) {
      completedIds.add(meta.id);
      const existing = registeredPacks.get(meta.id);
      if (!existing || existing.opfsFile !== meta.opfsFile || existing.sha256 !== meta.sha256) {
        if (existing?.protocolKey) {
          unregisterOpfsPackFromProtocol(pmtilesProtocol, existing.protocolKey);
        }
        const protocolKey = registerOpfsPackWithProtocol(pmtilesProtocol, meta, packStorage);
        registeredPacks.set(meta.id, { ...meta, protocolKey });
      }
    }
  }

  for (const [id, entry] of registeredPacks.entries()) {
    if (!completedIds.has(id)) {
      unregisterOpfsPackFromProtocol(pmtilesProtocol, entry.protocolKey);
      registeredPacks.delete(id);
    }
  }

  if (packCatalog) {
    packUpdates = checkPackUpdates(installed, packCatalog);
  }

  if (gpsSuggestionChecked && realGpsLocation) {
    const geo = worldOverlay.getCountriesGeoJson();
    const match = geo ? findCountryAtPoint(geo, realGpsLocation.lat, realGpsLocation.lng) : null;
    if (match && installedMetasMap.get(match.iso)?.state === 'completed') {
      ui.hideGpsSuggestion();
    }
  }

  ui.setConnectionStatus(currentMode, getOfflineBadgeLabel());
  syncOverlayStatuses();
}

const packDownloader = createPackDownloader({
  storage: packStorage,
  onProgress: (prog) => {
    downloadProgressMap.set(prog.id, prog);
    syncOverlayStatuses();
    if (openCountryIso === prog.id) refreshOpenCountrySheet();
    if (!document.getElementById('offline-panel').hidden) refreshOfflinePanel();
  },
  onStateChange: async (meta) => {
    if (meta.state === 'cancelled' || meta.state === 'removed') {
      installedMetasMap.delete(meta.id);
      downloadProgressMap.delete(meta.id);
    } else {
      installedMetasMap.set(meta.id, meta);
      if (meta.state === 'completed' || meta.state === 'error') {
        downloadProgressMap.delete(meta.id);
      }
    }

    await syncRegisteredPacks();
    if (meta.state === 'completed' || meta.state === 'removed' || meta.state === 'cancelled') {
      if (currentMode === 'offline') {
        map.setStyle(buildCurrentOfflineStyle());
      }
      startSearch();
    }
    if (openCountryIso === meta.id) refreshOpenCountrySheet();
    if (!document.getElementById('offline-panel').hidden) refreshOfflinePanel();
  },
  onWarning: (w) => {
    ui.setLocationStatus(w.message);
  },
});

async function initPackManager() {
  const geoPromise = worldOverlay.init();

  if (offlineCapabilities.supported) {
    await packStorage.hydrateBundles();
    await syncRegisteredPacks();

    if (currentMode === 'offline' && registeredPacks.size > 0) {
      map.setStyle(buildCurrentOfflineStyle());
    }
  } else {
    ui.setLocationStatus(offlineCapabilities.reason);
  }

  if (currentMode === 'online') {
    warmOfflineAssets(window.location.origin);
    try {
      const res = await fetch('/packs/catalog.json');
      if (res.ok) {
        packCatalog = await res.json();
        const installed = await packStorage.getAllPackMeta();
        packUpdates = checkPackUpdates(installed, packCatalog);
      }
    } catch {
      // Catalog load is non-fatal when offline.
    }
  }

  await geoPromise;
  syncOverlayStatuses();
  maybeShowFirstRunSuggestion();
}

// Old Overpass code in src/atmSource.js is kept behind ENABLE_OVERPASS_FALLBACK = false.
const atmSource = createStaticAtmSource({
  baseUrl: ATM_TILES_BASE_URL,
  getBundleTile: (key) => packStorage.getTileFromDownloadedBundles(key),
  getFallbackLocalAtms: () => (registeredPacks.size === 0 ? getFallbackLocalAtms() : []),
  onResult: ({ atms, ringKm, noTileData: emptyArea, meta }) => {
    replaceActiveAtms(atms);
    state.radiusKm = ringKm;
    noTileData = emptyArea;
    noOfflineData =
      currentMode === 'offline' &&
      atms.length === 0 &&
      !isReferenceInsideDownloadedPacks(state.referencePoint);
    lastMeta = meta;
    ui.setSearchError(null);
    if (noOfflineData) {
      ui.setSearchNoteKey('no_offline_data');
    } else if (emptyArea) {
      ui.setSearchNoteKey('no_atm_data_yet');
    } else {
      ui.setSearchNoteKey('searched_within', { radius: ringKm, unit: t(ui.getLang(), 'unit_km') });
    }
    updateRadiusCircleSource();
    refreshViews();
  },
  onLoadingChange: (isLoading) => {
    ui.setLoadingAtms(isLoading);
  },
});

atmSource.setOnline(currentMode === 'online');

function startSearch() {
  visibleLimit = LIST_PAGE_SIZE;
  noTileData = false;
  noOfflineData = false;
  ui.setSearchError(null);
  state.radiusKm = state.radiusMode === 'auto' ? 1 : state.radiusMode;
  ui.setSearchNoteKey('searching');
  updateRadiusCircleSource();
  refreshViews();
  atmSource.loadForReference(state.referencePoint, state.radiusMode);
}

// --- 6. Online / Offline mode switching & area notice ----------------------
function updateAreaNotice() {
  if (currentMode !== 'offline') {
    ui.setAreaNotDownloaded(false);
    return;
  }
  const center = map.getCenter();
  const zoomedIn = map.getZoom() >= DETAIL_MIN_ZOOM;
  const outsideDownloaded = !isReferenceInsideDownloadedPacks({
    lat: center.lat,
    lng: center.lng,
  });
  ui.setAreaNotDownloaded(zoomedIn && outsideDownloaded);
}

function setMode(nextMode) {
  if (nextMode === currentMode) return;
  currentMode = nextMode;
  ui.setConnectionStatus(nextMode, getOfflineBadgeLabel());
  atmSource.setOnline(nextMode === 'online');
  updateAreaNotice();

  if (nextMode === 'offline') {
    ui.hideGpsSuggestion();
    map.setStyle(buildCurrentOfflineStyle(), { diff: false });
  } else {
    map.setStyle(ONLINE_STYLE, { diff: false });
  }
  if (openCountryIso) refreshOpenCountrySheet();
  startSearch();
}

const debouncedAreaNotice = debounce(updateAreaNotice, 150);

ui.setConnectionStatus(currentMode, getOfflineBadgeLabel());
ui.setActiveRadiusMode(state.radiusMode);
updateAreaNotice();
map.on('move', debouncedAreaNotice);
map.on('zoom', debouncedAreaNotice);
map.on('moveend', updateAreaNotice);
map.on('zoomend', updateAreaNotice);

window.addEventListener('offline', () => setMode('offline'));
window.addEventListener('online', () => setMode('online'));

map.on('error', (event) => {
  if (currentMode !== 'online') return;
  if (event?.error?.name === 'AbortError') return;

  const message = event?.error?.message || '';
  const status = event?.error?.status;
  const isNetworkOrLoadError =
    !navigator.onLine ||
    status === 0 ||
    status >= 500 ||
    /failed to fetch|network|load|err_internet/i.test(message);

  if (isNetworkOrLoadError) {
    setMode('offline');
  }
});

// --- 7. Map layers: radius circle, route line, clustered ATM dots ----------
function getRouteGeoJson() {
  if (!activeRoute) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: activeRoute.geometry,
        properties: { mode: activeRoute.mode },
      },
    ],
  };
}

function getSelectedAtmGeoJson() {
  if (!selectedAtm) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [selectedAtm.lng, selectedAtm.lat] },
        properties: { id: selectedAtm.id },
      },
    ],
  };
}

function updateRadiusCircleSource(overrideCenter = null) {
  const source = map.getSource('radius-circle');
  if (!source) return;
  source.setData(createCircleGeoJson(overrideCenter || state.referencePoint, state.radiusKm));
}

function addDataLayers() {
  if (!map.getSource('radius-circle')) {
    map.addSource('radius-circle', {
      type: 'geojson',
      data: createCircleGeoJson(state.referencePoint, state.radiusKm),
    });

    map.addLayer({
      id: 'radius-fill',
      type: 'fill',
      source: 'radius-circle',
      paint: { 'fill-color': '#0F1E36', 'fill-opacity': 0.06 },
    });

    map.addLayer({
      id: 'radius-outline',
      type: 'line',
      source: 'radius-circle',
      paint: {
        'line-color': '#0F1E36',
        'line-width': 1.5,
        'line-opacity': 0.4,
        'line-dasharray': [3, 2],
      },
    });
  }

  if (!map.getSource('route')) {
    map.addSource('route', { type: 'geojson', data: getRouteGeoJson() });

    map.addLayer({
      id: 'route-casing',
      type: 'line',
      source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 },
    });

    map.addLayer({
      id: 'route-line-online',
      type: 'line',
      source: 'route',
      filter: ['==', ['get', 'mode'], 'online'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1E6B52', 'line-width': 5 },
    });

    map.addLayer({
      id: 'route-line-offline',
      type: 'line',
      source: 'route',
      filter: ['==', ['get', 'mode'], 'offline'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': '#d97706',
        'line-width': 4,
        'line-dasharray': [2, 2],
      },
    });
  }

  // Clustered GeoJSON source for ATMs (prevents overlapping stacked dots).
  if (!map.getSource('atms')) {
    const matching = getAtmsInRadius(
      getActiveAtms(),
      state.referencePoint,
      state.radiusKm,
      { bankKey: selectedBankKey, only24h }
    );
    map.addSource('atms', {
      type: 'geojson',
      data: toAtmGeoJson(matching.slice(0, visibleLimit)),
      cluster: true,
      clusterMaxZoom: 15,
      clusterRadius: 36,
    });

    map.addLayer({
      id: 'atm-clusters',
      type: 'circle',
      source: 'atms',
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': ['step', ['get', 'point_count'], '#ef4444', 10, '#dc2626', 25, '#991b1b'],
        'circle-radius': ['step', ['get', 'point_count'], 15, 10, 19, 25, 23],
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 2,
      },
    });

    map.addLayer({
      id: 'atm-cluster-count',
      type: 'symbol',
      source: 'atms',
      filter: ['has', 'point_count'],
      layout: {
        'text-field': '{point_count_abbreviated}',
        'text-font': ['Noto Sans Regular'],
        'text-size': 12,
      },
      paint: {
        'text-color': '#ffffff',
      },
    });

    map.addLayer({
      id: 'atm-points',
      type: 'circle',
      source: 'atms',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': '#d93025',
        'circle-stroke-color': '#ffffff',
        'circle-stroke-width': 1.5,
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 4, 12, 6.5, 16, 8.5],
      },
    });
  }

  // Separate highlight source so the selected ATM stays highlighted even when clustering is on.
  if (!map.getSource('selected-atm')) {
    map.addSource('selected-atm', { type: 'geojson', data: getSelectedAtmGeoJson() });
    map.addLayer({
      id: 'atm-selected',
      type: 'circle',
      source: 'selected-atm',
      paint: {
        'circle-color': '#1E6B52',
        'circle-stroke-color': '#FCFBF7',
        'circle-stroke-width': 3,
        'circle-radius': 10,
      },
    });
  }
}

map.on('style.load', addDataLayers);

// Clicking a cluster zooms in to expand it.
map.on('click', 'atm-clusters', async (event) => {
  if (isPlacingTestLocation || Date.now() < suppressClickUntil) return;
  const feature = event.features?.[0];
  if (!feature) return;
  const clusterId = feature.properties.cluster_id;
  const source = map.getSource('atms');
  if (!source) return;
  try {
    const zoom = await source.getClusterExpansionZoom(clusterId);
    easeMapTo({ center: feature.geometry.coordinates, zoom });
  } catch {
    easeMapTo({ center: feature.geometry.coordinates, zoom: map.getZoom() + 2 });
  }
});

map.on('mouseenter', 'atm-clusters', () => {
  if (!isPlacingTestLocation) map.getCanvas().style.cursor = 'pointer';
});
map.on('mouseleave', 'atm-clusters', () => {
  if (!isPlacingTestLocation) map.getCanvas().style.cursor = '';
});

// --- 8. Test location placement & touch-friendly draggable marker --------
let suppressClickUntil = 0;

function createTestMarkerElement() {
  const el = document.createElement('div');
  el.className = 'test-marker-pin';
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', 'Test location marker (drag to move)');
  el.innerHTML =
    '<svg viewBox="0 0 28 36" width="28" height="36" aria-hidden="true">' +
    '<path d="M14 1C6.8 1 1 6.8 1 14c0 9.6 13 21 13 21s13-11.4 13-21C27 6.8 21.2 1 14 1z" ' +
    'fill="#0F1E36" stroke="#FCFBF7" stroke-width="2.2"/>' +
    '<circle cx="14" cy="14" r="5" fill="#F7F4EC"/>' +
    '</svg>';
  return el;
}

function setTestPlacement(active) {
  isPlacingTestLocation = active;
  ui.setTestPlacementActive(active);
  if (active) map.doubleClickZoom.disable();
  else map.doubleClickZoom.enable();
}

function placeOrMoveTestMarker(lat, lng) {
  if (!testLocationMarker) {
    testLocationMarker = new maplibregl.Marker({
      element: createTestMarkerElement(),
      anchor: 'bottom',
      draggable: true,
    })
      .setLngLat([lng, lat])
      .setPopup(new maplibregl.Popup({ offset: 18 }).setText('Test location (drag to move)'))
      .addTo(map);

    testLocationMarker.on('drag', () => {
      const pos = testLocationMarker.getLngLat();
      updateRadiusCircleSource({ lat: pos.lat, lng: pos.lng });
    });

    testLocationMarker.on('dragend', () => {
      clearTimeout(dragDebounceTimer);
      dragDebounceTimer = setTimeout(() => {
        const pos = testLocationMarker.getLngLat();
        state.referencePoint = { lat: pos.lat, lng: pos.lng, mode: 'test' };
        clearRoute();
        ui.setLocationStatusKey('gps_using_test');
        startSearch();
      }, DRAG_DEBOUNCE_MS);
    });
  } else {
    testLocationMarker.setLngLat([lng, lat]);
  }
}

function removeTestMarker() {
  if (testLocationMarker) {
    testLocationMarker.remove();
    testLocationMarker = null;
  }
}

function setTestLocationAt(lat, lng, statusKey = 'gps_using_test') {
  setTestPlacement(false);
  ui.hideGpsToast();
  placeOrMoveTestMarker(lat, lng);
  state.referencePoint = { lat, lng, mode: 'test' };
  clearRoute();
  ui.setLocationStatusKey(statusKey);
  startSearch();
}

// Tap on map places test location when "Set test location" mode is active.
map.on('click', (event) => {
  if (Date.now() < suppressClickUntil) return;
  if (!isPlacingTestLocation) return;
  const { lat, lng } = event.lngLat;
  setTestLocationAt(lat, lng);
});

// Touch long-press (~550ms single finger) drops/moves test marker directly.
(function setupTouchLongPress() {
  const canvas = map.getCanvas();
  let timer = null;
  let startX = 0;
  let startY = 0;

  function cancelLongPress() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) {
        cancelLongPress();
        return;
      }
      if (worldOverlay.isVisible() && map.getZoom() <= 4.8) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      cancelLongPress();
      timer = setTimeout(() => {
        timer = null;
        const rect = canvas.getBoundingClientRect();
        const lngLat = map.unproject([startX - rect.left, startY - rect.top]);
        suppressClickUntil = Date.now() + 450;
        setTestLocationAt(lngLat.lat, lngLat.lng);
        navigator.vibrate?.(15);
      }, LONG_PRESS_MS);
    },
    { passive: true }
  );

  canvas.addEventListener(
    'touchmove',
    (e) => {
      if (!timer) return;
      if (e.touches.length !== 1) {
        cancelLongPress();
        return;
      }
      const t = e.touches[0];
      if (Math.hypot(t.clientX - startX, t.clientY - startY) > LONG_PRESS_MOVE_PX) {
        cancelLongPress();
      }
    },
    { passive: true }
  );

  canvas.addEventListener('touchend', cancelLongPress, { passive: true });
  canvas.addEventListener('touchcancel', cancelLongPress, { passive: true });
  map.on('movestart', cancelLongPress);
  map.on('zoomstart', cancelLongPress);
})();

map.on('click', 'atm-points', (event) => {
  if (isPlacingTestLocation || Date.now() < suppressClickUntil) return;
  const feature = event.features?.[0];
  if (!feature) return;
  const atm = getAtmById(feature.properties.id);
  if (atm) selectAtm(atm);
});

map.on('mouseenter', 'atm-points', () => {
  if (!isPlacingTestLocation) map.getCanvas().style.cursor = 'pointer';
});
map.on('mouseleave', 'atm-points', () => {
  if (!isPlacingTestLocation) map.getCanvas().style.cursor = '';
});

// --- 9. Refresh views from the single state object -------------------------
function refreshViews() {
  const loadedAtms = getActiveAtms();
  const insideRadiusAll = filterByRadius(loadedAtms, state.referencePoint, state.radiusKm);

  const banks = getBankList(insideRadiusAll);
  if (selectedBankKey !== 'ALL' && !banks.some((b) => b.key === selectedBankKey)) {
    selectedBankKey = 'ALL';
  }
  ui.renderBankChips(banks, selectedBankKey);

  const matchingInRadius = getAtmsInRadius(
    loadedAtms,
    state.referencePoint,
    state.radiusKm,
    { bankKey: selectedBankKey, only24h }
  );
  const visibleAtms = matchingInRadius.slice(0, visibleLimit);

  ui.renderNearestList(visibleAtms, matchingInRadius.length, state.radiusKm, {
    noTileData,
    noOfflineData,
  });

  const atmSourceLayer = map.getSource('atms');
  if (atmSourceLayer) {
    atmSourceLayer.setData(toAtmGeoJson(visibleAtms));
  }

  if (selectedAtm) {
    const dist = haversineMeters(
      state.referencePoint.lat,
      state.referencePoint.lng,
      selectedAtm.lat,
      selectedAtm.lng
    );
    ui.showDetailCard(selectedAtm, dist);
  }

  ui.setTestLocationBadge(state.referencePoint.mode === 'test');
  ui.updateDebugInfo({
    mode: state.referencePoint.mode,
    connection: currentMode,
    referencePoint: state.referencePoint,
    radiusMode: state.radiusMode,
    radiusKm: state.radiusKm,
    totalLoaded: loadedAtms.length,
    insideRadius: insideRadiusAll.length,
    lastMeta,
  });
}

function updateSelectedHighlight() {
  const source = map.getSource('selected-atm');
  if (source) source.setData(getSelectedAtmGeoJson());
}

function updateRouteSource() {
  const source = map.getSource('route');
  if (source) source.setData(getRouteGeoJson());
}

function focusAtmOnMap(atm) {
  if (!atm || selectedAtm) return;
  const source = map.getSource('selected-atm');
  if (source) {
    source.setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [atm.lng, atm.lat] },
          properties: { id: atm.id },
        },
      ],
    });
  }
  const bounds = map.getBounds();
  if (bounds && !bounds.contains([atm.lng, atm.lat])) {
    easeMapTo({ center: [atm.lng, atm.lat], zoom: map.getZoom() });
  }
}

function selectAtm(atm) {
  if (selectedAtm?.id !== atm.id) {
    activeRoute = null;
    updateRouteSource();
    ui.showRouteSummary(null);
  }
  openCountryIso = null;
  selectedAtm = atm;
  updateSelectedHighlight();

  const dist = haversineMeters(
    state.referencePoint.lat,
    state.referencePoint.lng,
    atm.lat,
    atm.lng
  );
  ui.showDetailCard(atm, dist);

  moveMapTo({
    center: [atm.lng, atm.lat],
    zoom: Math.max(map.getZoom(), 15),
    padding: { bottom: 180 },
  });
}

function closeDetail() {
  selectedAtm = null;
  activeRoute = null;
  updateSelectedHighlight();
  updateRouteSource();
  ui.showRouteSummary(null);
  ui.showListView();
}

function clearRoute() {
  activeRoute = null;
  updateRouteSource();
  ui.showRouteSummary(null);
}

async function requestRoute() {
  if (!selectedAtm) return;
  const from = { lat: state.referencePoint.lat, lng: state.referencePoint.lng };
  const to = { lat: selectedAtm.lat, lng: selectedAtm.lng };

  ui.setRouteLoading(true);
  const route = await getWalkingRoute(from, to, { isOnline: currentMode === 'online' });
  ui.setRouteLoading(false);

  if (!selectedAtm || selectedAtm.lat !== to.lat || selectedAtm.lng !== to.lng) return;

  activeRoute = route;
  updateRouteSource();
  ui.showRouteSummary(route);

  const bounds = new maplibregl.LngLatBounds();
  for (const coord of route.geometry.coordinates) bounds.extend(coord);
  fitMapBounds(bounds, {
    padding: { top: 160, bottom: 260, left: 40, right: 64 },
    maxZoom: 16,
  });
}

async function handleClearCache() {
  await atmSource.clearCache();
  ui.setLocationStatusKey('cache_cleared');
  startSearch();
}

// --- 10. Real GPS & secure context handling --------------------------------
const isSecureContextRuntime = Boolean(window.isSecureContext);
ui.setSecureContextWarning(!isSecureContextRuntime);

function fallbackToTestLocation(reasonKeyOrMessage) {
  placeOrMoveTestMarker(state.referencePoint.lat, state.referencePoint.lng);
  state.referencePoint = {
    lat: state.referencePoint.lat,
    lng: state.referencePoint.lng,
    mode: 'test',
  };
  ui.setTestLocationBadge(true);
  if (reasonKeyOrMessage === 'gps_err_insecure' || reasonKeyOrMessage.startsWith('gps_err_')) {
    ui.setLocationStatusKey(reasonKeyOrMessage);
    ui.showGpsToast(reasonKeyOrMessage);
  } else {
    ui.setLocationStatus(reasonKeyOrMessage);
    ui.showGpsToast(reasonKeyOrMessage);
  }
  startSearch();
}

function showMyLocationMarker(lat, lng) {
  if (!myLocationMarker) {
    const dot = document.createElement('div');
    dot.className = 'me-dot';
    myLocationMarker = new maplibregl.Marker({ element: dot })
      .setLngLat([lng, lat])
      .setPopup(new maplibregl.Popup({ offset: 12 }).setText('Your GPS location'))
      .addTo(map);
  } else {
    myLocationMarker.setLngLat([lng, lat]);
  }
}

async function fetchRealGps() {
  if (!window.isSecureContext) {
    const err = new Error(classifyGeolocationError(null, false, ui.getLang()));
    err.code = 0;
    throw err;
  }
  return requestPlatformPosition();
}

function switchReferenceToRealGps(pos) {
  realGpsLocation = pos;
  showMyLocationMarker(pos.lat, pos.lng);
  maybeShowFirstRunSuggestion();
  removeTestMarker();
  clearRoute();
  ui.hideGpsToast();
  state.referencePoint = { lat: pos.lat, lng: pos.lng, mode: 'gps' };
  ui.setTestLocationBadge(false);
  ui.setLocationStatusKey('gps_using_real');
  moveMapTo({ center: [pos.lng, pos.lat], zoom: 14 });
  startSearch();
}

async function handleUseRealGps() {
  setTestPlacement(false);
  if (!window.isSecureContext) {
    ui.setSecureContextWarning(true);
    fallbackToTestLocation('gps_err_insecure');
    return;
  }

  ui.setLocationStatusKey('gps_requesting');

  try {
    const pos = await fetchRealGps();
    switchReferenceToRealGps(pos);
  } catch (err) {
    console.warn('Geolocation error:', { code: err?.code, message: err?.message });
    const errKey = getGeolocationErrorKey(err, Boolean(window.isSecureContext));
    fallbackToTestLocation(errKey);
  }
}

async function handleMyLocationClick() {
  setTestPlacement(false);
  if (!window.isSecureContext) {
    ui.setSecureContextWarning(true);
    fallbackToTestLocation('gps_err_insecure');
    return;
  }

  if (realGpsLocation) {
    switchReferenceToRealGps(realGpsLocation);
  }

  try {
    const pos = await fetchRealGps();
    switchReferenceToRealGps(pos);
  } catch (err) {
    console.warn('Geolocation error:', { code: err?.code, message: err?.message });
    const errKey = getGeolocationErrorKey(err, Boolean(window.isSecureContext));
    if (!realGpsLocation && state.referencePoint.mode !== 'test') {
      fallbackToTestLocation(errKey);
    } else {
      ui.setLocationStatusKey(errKey);
      ui.showGpsToast(errKey);
    }
  }
}

// Startup: hydrate offline packs, run initial Auto search, then try real GPS.
initPackManager().then(() => {
  startSearch();
});
handleMyLocationClick();

// Dev-only hook for automated Playwright E2E tests (stripped from production builds).
if (import.meta.env.DEV) {
  window.__debug = {
    setTestLocation(lat, lng) {
      const samePoint =
        state.referencePoint.mode === 'test' &&
        state.referencePoint.lat === lat &&
        state.referencePoint.lng === lng;
      if (samePoint) return;

      setTestPlacement(false);
      placeOrMoveTestMarker(lat, lng);
      state.referencePoint = { lat, lng, mode: 'test' };
      clearRoute();
      ui.setLocationStatusKey('gps_using_test');
      map.jumpTo({ center: [lng, lat], zoom: 13 });
      startSearch();
    },
    setTheme: (theme) => ui.setTheme(theme),
    setLang: (lang) => ui.setLanguage(lang),
    getPrefs: () => ({ theme: ui.getTheme(), lang: ui.getLang() }),
    setRadius(value) {
      const mode = value === 'auto' ? 'auto' : Number(value);
      if (mode === state.radiusMode) return;
      state.radiusMode = mode;
      state.radiusKm = mode === 'auto' ? 1 : mode;
      visibleLimit = LIST_PAGE_SIZE;
      ui.setActiveRadiusMode(mode);
      startSearch();
    },
    getState() {
      return {
        referencePoint: { ...state.referencePoint },
        radiusMode: state.radiusMode,
        radiusKm: state.radiusKm,
        connection: currentMode,
        overpassFallbackEnabled: ENABLE_OVERPASS_FALLBACK,
        offlineCapabilities,
        installedPacks: [...registeredPacks.values()],
        packUpdates: Object.fromEntries(packUpdates),
        lastMeta,
        noTileData,
        noOfflineData,
      };
    },
    openCountry: (iso) => openCountrySheet(iso),
    setSheetState: (snap) => ui.setSheetState(snap),
    getSheetState: () => ui.getSheetState(),
    zoomToWorld: (lng = 47.5, lat = 40.3, zoom = 3) => {
      map.jumpTo({ center: [lng, lat], zoom });
    },
    getOverlayState: () => ({
      visible: worldOverlay.isVisible(),
      countriesLoaded: Boolean(worldOverlay.getCountriesGeoJson()),
      azeFeatureState: map.getSource('countries')
        ? map.getFeatureState({ source: 'countries', id: 'AZE' })
        : null,
      hasDimLayer: Boolean(map.getLayer('countries-dim-fill')),
      hasHatchLayer: Boolean(map.getLayer('countries-hatch-fill')),
      hasIconsLayer: Boolean(map.getLayer('countries-icons')),
      styleSourceKeys: Object.keys(map.getStyle()?.sources || {}),
      styleLoaded: map.isStyleLoaded(),
      stylesheetSources: Object.keys(map.style?.stylesheet?.sources || {}),
      spriteLoaded: map.style?._spriteLoaded,
    }),
    packManager: {
      getCatalog: () => packCatalog,
      getInstalledPacks: () => packDownloader.getInstalledPacks(),
      downloadPack: (countryEntry, opts) => packDownloader.downloadPack(countryEntry, opts),
      pause: (id) => packDownloader.pause(id),
      resume: (id, countryEntry, opts) => packDownloader.resume(id, countryEntry, opts),
      cancel: (id) => packDownloader.cancel(id),
      removePack: (id) => packDownloader.removePack(id),
    },
  };
}
