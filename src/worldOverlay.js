// World coverage overlay (zoom <= 4, fades out by zoom 5):
// - Uses Natural Earth borders (/geo/countries.geojson) with promoteId: 'ISO_A3'
//   so feature-state updates repaint polygons without rebuilding layers.
// - Generates diagonal hatch pattern + status icons (download, check, clock, ring)
//   using HTML canvases + map.addImage().

const COUNTRIES_URL = '/geo/countries.geojson';
const OVERLAY_LAYER_IDS = [
  'countries-dim-fill',
  'countries-hatch-fill',
  'countries-border',
  'countries-icons',
];

function makeCanvas(size, drawFn) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, size);
  return ctx.getImageData(0, 0, size, size);
}

function buildOverlayImages() {
  // 16x16 diagonal hatch tile for "available, not downloaded" countries.
  const diagHatch = makeCanvas(16, (ctx, s) => {
    ctx.strokeStyle = 'rgba(55, 65, 81, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-4, s);
    ctx.lineTo(s, -4);
    ctx.moveTo(0, s + 4);
    ctx.lineTo(s + 4, 0);
    ctx.stroke();
  });

  // 30x30 blue circle with white downward arrow.
  const iconDownload = makeCanvas(30, (ctx, s) => {
    const c = s / 2;
    ctx.beginPath();
    ctx.arc(c, c, c - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#1a73e8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(c, c - 5);
    ctx.lineTo(c, c + 4);
    ctx.moveTo(c - 4, c + 1);
    ctx.lineTo(c, c + 5);
    ctx.lineTo(c + 4, c + 1);
    ctx.stroke();
  });

  // 26x26 green circle with white checkmark.
  const iconCheck = makeCanvas(26, (ctx, s) => {
    const c = s / 2;
    ctx.beginPath();
    ctx.arc(c, c, c - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#15803d';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(c - 4.5, c);
    ctx.lineTo(c - 1.2, c + 3.5);
    ctx.lineTo(c + 5, c - 3.5);
    ctx.stroke();
  });

  // 24x24 slate gray circle with clock hands ("soon").
  const iconClock = makeCanvas(24, (ctx, s) => {
    const c = s / 2;
    ctx.beginPath();
    ctx.arc(c, c, c - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#6b7280';
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c, c - 4);
    ctx.lineTo(c, c);
    ctx.lineTo(c + 3.2, c + 1.5);
    ctx.stroke();
  });

  // 34x34 blue ring with white fill for active download percent label.
  const iconDownloading = makeCanvas(34, (ctx, s) => {
    const c = s / 2;
    ctx.beginPath();
    ctx.arc(c, c, c - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#eff6ff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1a73e8';
    ctx.stroke();
  });

  return {
    'diag-hatch': diagHatch,
    'icon-download': iconDownload,
    'icon-check': iconCheck,
    'icon-clock': iconClock,
    'icon-downloading': iconDownloading,
  };
}

export function createWorldOverlay({
  map,
  isPlacingTestLocation = () => false,
  onCountryTap,
}) {
  let countriesGeoJson = null;
  let labelsGeoJson = null;
  let visible = true;
  let statusMap = new Map(); // ISO_A3 -> { status, percent }
  let imagesCache = null;

  function buildLabelsGeoJson(geo) {
    return {
      type: 'FeatureCollection',
      features: geo.features.map((f) => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [f.properties.LABEL_X, f.properties.LABEL_Y],
        },
        properties: {
          ISO_A3: f.properties.ISO_A3,
          NAME: f.properties.NAME,
          status: 'soon',
          percent: 0,
        },
      })),
    };
  }

  function ensureImages() {
    if (!imagesCache) imagesCache = buildOverlayImages();
    for (const [name, imgData] of Object.entries(imagesCache)) {
      if (!map.hasImage(name)) {
        map.addImage(name, imgData);
      }
    }
  }

  function applyFeatureStatesAndLabels() {
    if (!countriesGeoJson || !map.getSource('countries')) return;

    for (const f of countriesGeoJson.features) {
      const iso = f.properties.ISO_A3;
      const info = statusMap.get(iso) || { status: 'soon', percent: 0 };
      map.setFeatureState({ source: 'countries', id: iso }, { status: info.status });
    }

    if (labelsGeoJson && map.getSource('country-labels')) {
      for (const f of labelsGeoJson.features) {
        const info = statusMap.get(f.properties.ISO_A3) || { status: 'soon', percent: 0 };
        f.properties.status = info.status;
        f.properties.percent = info.percent || 0;
      }
      map.getSource('country-labels').setData(labelsGeoJson);
    }
  }

  function syncLayers() {
    if (!countriesGeoJson || !map.getStyle()) return;

    ensureImages();

    const vis = visible ? 'visible' : 'none';

    if (!map.getSource('countries')) {
      map.addSource('countries', {
        type: 'geojson',
        data: countriesGeoJson,
        promoteId: 'ISO_A3',
      });

      const dimOpacityByStatus = [
        'match',
        ['feature-state', 'status'],
        'downloaded',
        0,
        'available',
        0.28,
        'downloading',
        0.2,
        'soon',
        0.48,
        0.45,
      ];

      map.addLayer({
        id: 'countries-dim-fill',
        type: 'fill',
        source: 'countries',
        maxzoom: 5.5,
        layout: { visibility: vis },
        paint: {
          'fill-color': [
            'match',
            ['feature-state', 'status'],
            'soon',
            '#4b5563',
            'available',
            '#6b7280',
            'downloading',
            '#1a73e8',
            '#6b7280',
          ],
          'fill-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5,
            dimOpacityByStatus,
            4.8,
            0,
          ],
        },
      });

      const hatchOpacityByStatus = [
        'match',
        ['feature-state', 'status'],
        'available',
        0.55,
        'downloading',
        0.28,
        0,
      ];

      map.addLayer({
        id: 'countries-hatch-fill',
        type: 'fill',
        source: 'countries',
        maxzoom: 5.5,
        layout: { visibility: vis },
        paint: {
          'fill-pattern': 'diag-hatch',
          'fill-opacity': [
            'interpolate',
            ['linear'],
            ['zoom'],
            3.5,
            hatchOpacityByStatus,
            4.8,
            0,
          ],
        },
      });

      map.addLayer({
        id: 'countries-border',
        type: 'line',
        source: 'countries',
        maxzoom: 5.5,
        layout: { visibility: vis },
        paint: {
          'line-color': '#374151',
          'line-width': 0.8,
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 3.5, 0.5, 4.8, 0],
        },
      });
    }

    if (!map.getSource('country-labels')) {
      map.addSource('country-labels', {
        type: 'geojson',
        data: labelsGeoJson,
      });

      map.addLayer({
        id: 'countries-icons',
        type: 'symbol',
        source: 'country-labels',
        maxzoom: 5.5,
        layout: {
          visibility: vis,
          'symbol-sort-key': [
            'match',
            ['get', 'status'],
            'downloading',
            1,
            'downloaded',
            2,
            'available',
            3,
            10,
          ],
          'icon-image': [
            'match',
            ['get', 'status'],
            'downloaded',
            'icon-check',
            'available',
            'icon-download',
            'downloading',
            'icon-downloading',
            'soon',
            'icon-clock',
            '',
          ],
          'icon-allow-overlap': false,
          'icon-ignore-placement': false,
          'text-field': [
            'case',
            ['==', ['get', 'status'], 'downloading'],
            ['concat', ['to-string', ['get', 'percent']], '%'],
            '',
          ],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10,
          'text-allow-overlap': true,
        },
        paint: {
          'icon-opacity': ['interpolate', ['linear'], ['zoom'], 3.5, 1, 4.8, 0],
          'text-opacity': ['interpolate', ['linear'], ['zoom'], 3.5, 1, 4.8, 0],
          'text-color': '#1e3a8a',
        },
      });
    }

    applyFeatureStatesAndLabels();
  }

  function updateStatuses(nextStatusMap) {
    statusMap = nextStatusMap;
    applyFeatureStatesAndLabels();
  }

  function setVisible(nextVisible) {
    visible = Boolean(nextVisible);
    const vis = visible ? 'visible' : 'none';
    for (const layerId of OVERLAY_LAYER_IDS) {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', vis);
      }
    }
  }

  // Handle taps on country icons or country polygons at world zoom (<= 4.8).
  function handleTap(event) {
    if (!visible || isPlacingTestLocation() || map.getZoom() > 4.8) return;
    const feature = event.features?.[0];
    const iso = feature?.properties?.ISO_A3;
    if (iso) {
      onCountryTap?.(iso);
    }
  }

  map.on('click', 'countries-icons', handleTap);
  map.on('click', 'countries-dim-fill', (event) => {
    // Avoid double-triggering if an icon right on top was clicked.
    const iconHits = map.getLayer('countries-icons')
      ? map.queryRenderedFeatures(event.point, { layers: ['countries-icons'] })
      : [];
    if (iconHits.length > 0) return;
    handleTap(event);
  });

  for (const layerId of ['countries-icons', 'countries-dim-fill']) {
    map.on('mouseenter', layerId, () => {
      if (visible && !isPlacingTestLocation() && map.getZoom() <= 4.8) {
        map.getCanvas().style.cursor = 'pointer';
      }
    });
    map.on('mouseleave', layerId, () => {
      if (!isPlacingTestLocation()) map.getCanvas().style.cursor = '';
    });
  }

  map.on('style.load', syncLayers);
  map.on('load', syncLayers);

  async function init() {
    try {
      const res = await fetch(COUNTRIES_URL);
      if (!res.ok) return null;
      countriesGeoJson = await res.json();
      labelsGeoJson = buildLabelsGeoJson(countriesGeoJson);
      syncLayers();
      return countriesGeoJson;
    } catch {
      return null;
    }
  }

  return {
    init,
    syncLayers,
    updateStatuses,
    setVisible,
    isVisible: () => visible,
    getCountriesGeoJson: () => countriesGeoJson,
  };
}
