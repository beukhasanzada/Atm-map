// UI controller:
// - Floating single-row top bar + compact right-side Set location / My location controls
// - Horizontal snap-carousel dock + on-demand drawers (Filter, List, Detail, Country, Menu/Tools, Offline)
// - Live Theme switcher (swiss | night | daylight | sand) & i18n (en | az | ru) persisted in atm_map_prefs
import {
  formatDistanceLocalized,
  formatWalkTimeLocalized,
  loadPrefs,
  normalizeLang,
  normalizeTheme,
  savePrefs,
  t,
  THEME_META_COLORS,
  TRANSLATIONS,
} from './i18n.js';

const WALK_SPEED_MPS = 1.33;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function inferCityLabel(ref) {
  if (!ref || !Number.isFinite(ref.lat) || !Number.isFinite(ref.lng)) return '';
  if (ref.lat >= 39.9 && ref.lat <= 40.8 && ref.lng >= 49.3 && ref.lng <= 50.5) return 'Baku';
  if (ref.lat >= 40.7 && ref.lat <= 41.5 && ref.lng >= 28.4 && ref.lng <= 29.6) return 'Istanbul';
  if (ref.lat >= 39.6 && ref.lat <= 40.2 && ref.lng >= 32.4 && ref.lng <= 33.2) return 'Ankara';
  if (ref.lat >= 38.2 && ref.lat <= 38.7 && ref.lng >= 26.8 && ref.lng <= 27.4) return 'Izmir';
  return '';
}

export function createUI(callbacks) {
  const mapEl = document.getElementById('map');
  const metaThemeColor = document.getElementById('meta-theme-color');

  // Top bar & transient notices
  const connectionBadge = document.getElementById('connection-badge');
  const connectionText = document.getElementById('connection-text');
  const testLocationBadge = document.getElementById('test-location-badge');
  const openFiltersBtn = document.getElementById('btn-open-filters');
  const filterBadge = document.getElementById('filter-badge');
  const toggleDebugBtn = document.getElementById('btn-toggle-debug');
  const tapHint = document.getElementById('tap-hint');
  const areaNotice = document.getElementById('area-notice');
  const loadingAtms = document.getElementById('loading-atms');
  const gpsToastEl = document.getElementById('gps-toast');
  const secureContextBanner = document.getElementById('secure-context-banner');

  // First-run GPS suggestion
  const gpsSuggestionEl = document.getElementById('gps-suggestion');
  const gpsSuggestionTextEl = document.getElementById('gps-suggestion-text');
  const suggestDownloadBtn = document.getElementById('btn-suggest-download');
  const suggestDismissBtn = document.getElementById('btn-suggest-dismiss');

  // Right-side map controls (Set location + My location)
  const setTestBtn = document.getElementById('btn-set-test');
  const myLocationBtn = document.getElementById('btn-my-location');

  // Bottom horizontal card dock
  const atmCountEl = document.getElementById('atm-count');
  const openListBtn = document.getElementById('btn-open-list');
  const atmCarouselEl = document.getElementById('atm-carousel');
  const emptyListEl = document.getElementById('empty-list');
  const searchErrorEl = document.getElementById('search-error');
  const searchErrorTextEl = document.getElementById('search-error-text');
  const retrySearchBtn = document.getElementById('btn-retry-search');

  // Backdrop & sheets
  const sheetBackdrop = document.getElementById('sheet-backdrop');
  const filterSheet = document.getElementById('filter-sheet');
  const listSheet = document.getElementById('list-sheet');
  const detailView = document.getElementById('detail-view');
  const countryView = document.getElementById('country-view');
  const debugPanel = document.getElementById('debug-panel');
  const offlinePanel = document.getElementById('offline-panel');

  // Filter sheet controls
  const closeFiltersBtn = document.getElementById('btn-close-filters');
  const radiusButtons = [...document.querySelectorAll('.radius-btn')];
  const toggle24hBtn = document.getElementById('toggle-24h');
  const bankChipsContainer = document.getElementById('bank-chips');
  const resetFiltersBtn = document.getElementById('btn-reset-filters');
  const applyFiltersBtn = document.getElementById('btn-apply-filters');

  // Full vertical list sheet controls
  const closeListBtn = document.getElementById('btn-close-list');
  const listCountEl = document.getElementById('list-count');
  const locationStatusEl = document.getElementById('location-status');
  const searchNoteEl = document.getElementById('search-note');
  const atmListEl = document.getElementById('atm-list');
  const showMoreBtn = document.getElementById('btn-show-more');
  const listEmptyNoteEl = document.getElementById('list-empty-note');

  // Detail sheet
  const detailNameEl = document.getElementById('detail-name');
  const detailBankEl = document.getElementById('detail-bank');
  const detailDistanceEl = document.getElementById('detail-distance');
  const detailHoursEl = document.getElementById('detail-hours');
  const detailCashinEl = document.getElementById('detail-cashin');
  const closeDetailBtn = document.getElementById('btn-close-detail');
  const routeBtn = document.getElementById('btn-route');
  const clearRouteBtn = document.getElementById('btn-clear-route');
  const routeSummaryEl = document.getElementById('route-summary');
  const routeArrowEl = document.getElementById('route-arrow');
  const routeMetricsEl = document.getElementById('route-metrics');
  const routeNoteEl = document.getElementById('route-note');

  // Country pack sheet
  const countryNameEl = document.getElementById('country-name');
  const countrySubtitleEl = document.getElementById('country-subtitle');
  const closeCountryBtn = document.getElementById('btn-close-country');
  const countryQualitiesEl = document.getElementById('country-qualities');
  const countryStorageInfoEl = document.getElementById('country-storage-info');
  const countryProgressWrap = document.getElementById('country-progress-wrap');
  const countryProgressBar = document.getElementById('country-progress-bar');
  const countryProgressText = document.getElementById('country-progress-text');
  const countryActionsEl = document.getElementById('country-actions');

  // Menu / Tools / Settings / Debug sheet
  const closeDebugBtn = document.getElementById('btn-close-debug');
  const toolsLocationStatusEl = document.getElementById('tools-location-status');
  const useGpsBtn = document.getElementById('btn-use-gps');
  const offlineMapsBtn = document.getElementById('btn-offline-maps');
  const clearCacheBtn = document.getElementById('btn-clear-cache');
  const themeButtons = [...document.querySelectorAll('.theme-swatch')];
  const langButtons = [...document.querySelectorAll('.lang-btn')];
  const dbgMode = document.getElementById('dbg-mode');
  const dbgRef = document.getElementById('dbg-ref');
  const dbgRadius = document.getElementById('dbg-radius');
  const dbgTotal = document.getElementById('dbg-total');
  const dbgInside = document.getElementById('dbg-inside');
  const dbgTiles = document.getElementById('dbg-tiles');
  const dbgMs = document.getElementById('dbg-ms');
  const dbgSource = document.getElementById('dbg-source');

  // Offline maps sheet
  const closeOfflineBtn = document.getElementById('btn-close-offline');
  const offlineCapWarning = document.getElementById('offline-cap-warning');
  const toggleOverlayBtn = document.getElementById('btn-toggle-overlay');
  const storageUsedText = document.getElementById('storage-used-text');
  const storageBarFill = document.getElementById('storage-bar-fill');
  const offlineSearchInput = document.getElementById('offline-search');
  const offlineCountryList = document.getElementById('offline-country-list');
  const deleteAllBtn = document.getElementById('btn-delete-all');

  const DRAWERS = {
    filter: filterSheet,
    list: listSheet,
    detail: detailView,
    country: countryView,
    debug: debugPanel,
    offline: offlinePanel,
  };

  const initialPrefs = loadPrefs();
  let currentTheme = initialPrefs.theme;
  let currentLang = initialPrefs.lang;

  let activeDrawer = null;
  let suggestedIso = null;
  let suggestedCountryName = '';
  let selectedDetailId = null;
  let focusedAtmId = null;
  let currentVisibleAtms = [];
  let availableBanks = [];
  let lastTotalMatching = 0;
  let lastRadiusKm = 1;
  let lastListOpts = { noTileData: false, noOfflineData: false };
  let lastListSignature = '';
  let lastBankSignature = '';
  let carouselScrollTimer = null;
  let suppressCarouselScrollUntil = 0;
  let gpsToastTimer = null;

  let lastConnMode = 'online';
  let lastConnLabel = '';
  let lastReferencePoint = { lat: 40.3777, lng: 49.8516 };
  let overlayVisible = true;
  let lastLocationStatus = { key: 'gps_finding', raw: '' };
  let lastSearchNote = null;
  let lastSearchError = null;
  let lastGpsToast = null;
  let lastDetailAtm = null;
  let lastDetailDist = 0;
  let lastRoute = null;
  let isRouteLoadingState = false;
  let lastCountryArgs = null;
  let lastOfflineArgs = null;

  const committedFilters = { radiusMode: 'auto', bankKey: 'ALL', only24h: false };
  let draftFilters = { ...committedFilters };

  // --- Theme & Language Preferences ----------------------------------------
  function applyTheme(theme) {
    currentTheme = normalizeTheme(theme);
    document.documentElement.dataset.theme = currentTheme;
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', THEME_META_COLORS[currentTheme] || '#0F1E36');
    }
    for (const btn of themeButtons) {
      const active = btn.dataset.theme === currentTheme;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    savePrefs({ theme: currentTheme });
  }

  function applyStaticTranslations() {
    document.documentElement.lang = currentLang;

    for (const el of document.querySelectorAll('[data-i18n]')) {
      el.textContent = t(currentLang, el.dataset.i18n);
    }
    for (const el of document.querySelectorAll('[data-i18n-aria]')) {
      el.setAttribute('aria-label', t(currentLang, el.dataset.i18nAria));
    }
    for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
      el.setAttribute('placeholder', t(currentLang, el.dataset.i18nPlaceholder));
    }

    const kmUnit = t(currentLang, 'unit_km');
    for (const btn of radiusButtons) {
      if (btn.dataset.radius !== 'auto') {
        btn.textContent = `${btn.dataset.radius} ${kmUnit}`;
      }
    }

    if (toggleOverlayBtn) {
      toggleOverlayBtn.textContent = overlayVisible
        ? t(currentLang, 'world_overlay_on')
        : t(currentLang, 'world_overlay_off');
    }

    for (const btn of langButtons) {
      const active = btn.dataset.lang === currentLang;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  function applyDynamicTranslations() {
    renderConnectionPill();

    if (lastLocationStatus.key) {
      setLocationStatusKey(lastLocationStatus.key);
    } else if (lastLocationStatus.raw) {
      setLocationStatus(lastLocationStatus.raw);
    }

    if (lastSearchNote) {
      if (lastSearchNote.key) setSearchNoteKey(lastSearchNote.key, lastSearchNote.params);
      else setSearchNote(lastSearchNote.raw);
    }

    if (lastSearchError) {
      setSearchError(lastSearchError);
    }

    if (lastGpsToast && !gpsToastEl.hidden) {
      showGpsToast(lastGpsToast.key || lastGpsToast.raw);
    }

    if (suggestedIso && !gpsSuggestionEl.hidden) {
      gpsSuggestionTextEl.textContent = t(currentLang, 'suggest_download', {
        country: suggestedCountryName,
      });
    }

    renderBankChips(availableBanks, committedFilters.bankKey, { force: true });
    if (lastMetaInitialized()) {
      renderNearestList(currentVisibleAtms, lastTotalMatching, lastRadiusKm, {
        ...lastListOpts,
        force: true,
      });
    } else {
      atmCountEl.textContent = t(currentLang, 'finding_atms');
    }

    setRouteLoading(isRouteLoadingState);
    if (activeDrawer === 'detail' && lastDetailAtm) {
      showDetailCard(lastDetailAtm, lastDetailDist);
      showRouteSummary(lastRoute);
    }
    if (activeDrawer === 'country' && lastCountryArgs) {
      showCountrySheet(lastCountryArgs);
    }
    if (activeDrawer === 'offline' && lastOfflineArgs) {
      renderOfflinePanel(lastOfflineArgs);
    }
  }

  let hasRenderedAtmsOnce = false;
  function lastMetaInitialized() {
    return hasRenderedAtmsOnce;
  }

  function setLanguage(lang) {
    currentLang = normalizeLang(lang);
    savePrefs({ lang: currentLang });
    applyStaticTranslations();
    applyDynamicTranslations();
    callbacks.onLangChange?.(currentLang);
  }

  function setTheme(theme) {
    applyTheme(theme);
    callbacks.onThemeChange?.(currentTheme);
  }

  // Apply persisted theme + language on initial boot
  applyTheme(currentTheme);
  applyStaticTranslations();

  for (const btn of themeButtons) {
    btn.addEventListener('click', () => setTheme(btn.dataset.theme));
  }
  for (const btn of langButtons) {
    btn.addEventListener('click', () => setLanguage(btn.dataset.lang));
  }

  // --- Unified Drawer Management -------------------------------------------
  function openDrawer(name) {
    const prev = activeDrawer;
    activeDrawer = name && DRAWERS[name] ? name : null;

    if (prev === 'detail' && activeDrawer !== 'detail') {
      selectedDetailId = null;
    }

    for (const [key, el] of Object.entries(DRAWERS)) {
      if (el) el.hidden = key !== activeDrawer;
    }
    if (sheetBackdrop) {
      sheetBackdrop.hidden = !activeDrawer;
    }

    const isFilterOpen = activeDrawer === 'filter';
    const isDebugOpen = activeDrawer === 'debug';
    const isOfflineOpen = activeDrawer === 'offline';

    openFiltersBtn?.setAttribute('aria-expanded', String(isFilterOpen));
    openFiltersBtn?.classList.toggle('is-active', isFilterOpen);
    toggleDebugBtn?.setAttribute('aria-pressed', String(isDebugOpen));
    toggleDebugBtn?.setAttribute('aria-expanded', String(isDebugOpen));
    toggleDebugBtn?.classList.toggle('is-active', isDebugOpen);
    offlineMapsBtn?.setAttribute('aria-pressed', String(isOfflineOpen));
    offlineMapsBtn?.classList.toggle('is-active', isOfflineOpen);

    if (isFilterOpen) {
      draftFilters = { ...committedFilters };
      syncFilterControls(draftFilters);
    }
  }

  function closeActiveDrawerWithNotify() {
    const closing = activeDrawer;
    openDrawer(null);
    if (closing === 'detail') callbacks.onCloseDetail?.();
    else if (closing === 'country') callbacks.onCloseCountry?.();
  }

  sheetBackdrop?.addEventListener('click', closeActiveDrawerWithNotify);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && activeDrawer) {
      closeActiveDrawerWithNotify();
    }
  });

  // --- Filter Sheet Draft / Apply / Reset ----------------------------------
  function updateFilterBadge() {
    const count =
      (committedFilters.radiusMode !== 'auto' ? 1 : 0) +
      (committedFilters.only24h ? 1 : 0) +
      (committedFilters.bankKey !== 'ALL' ? 1 : 0);
    if (!filterBadge) return;
    filterBadge.textContent = String(count);
    filterBadge.hidden = count === 0;
  }

  function syncFilterControls(filters) {
    for (const btn of radiusButtons) {
      btn.classList.toggle('is-active', btn.dataset.radius === String(filters.radiusMode));
    }
    if (toggle24hBtn) {
      toggle24hBtn.setAttribute('aria-pressed', String(filters.only24h));
      toggle24hBtn.classList.toggle('is-active', filters.only24h);
    }
    for (const el of bankChipsContainer.querySelectorAll('.chip')) {
      el.classList.toggle('is-active', el.dataset.bankKey === filters.bankKey);
    }
  }

  function commitFilterChanges(nextFilters) {
    const radiusChanged = nextFilters.radiusMode !== committedFilters.radiusMode;
    const bankChanged = nextFilters.bankKey !== committedFilters.bankKey;
    const h24Changed = nextFilters.only24h !== committedFilters.only24h;

    committedFilters.radiusMode = nextFilters.radiusMode;
    committedFilters.bankKey = nextFilters.bankKey;
    committedFilters.only24h = nextFilters.only24h;
    updateFilterBadge();
    syncFilterControls(committedFilters);

    if (bankChanged) callbacks.onSelectBank?.(committedFilters.bankKey);
    if (h24Changed) callbacks.onToggle24h?.(committedFilters.only24h);
    if (radiusChanged) callbacks.onSelectRadiusMode?.(committedFilters.radiusMode);
  }

  openFiltersBtn?.addEventListener('click', () => {
    openDrawer(activeDrawer === 'filter' ? null : 'filter');
  });
  closeFiltersBtn?.addEventListener('click', () => openDrawer(null));

  for (const btn of radiusButtons) {
    btn.addEventListener('click', () => {
      const raw = btn.dataset.radius;
      draftFilters.radiusMode = raw === 'auto' ? 'auto' : Number(raw);
      syncFilterControls(draftFilters);
    });
  }

  toggle24hBtn?.addEventListener('click', () => {
    draftFilters.only24h = !draftFilters.only24h;
    syncFilterControls(draftFilters);
  });

  applyFiltersBtn?.addEventListener('click', () => {
    openDrawer(null);
    commitFilterChanges(draftFilters);
  });

  resetFiltersBtn?.addEventListener('click', () => {
    draftFilters = { radiusMode: 'auto', bankKey: 'ALL', only24h: false };
    openDrawer(null);
    commitFilterChanges(draftFilters);
  });

  // --- Wire Map, Dock & Drawer Actions -------------------------------------
  setTestBtn?.addEventListener('click', () => callbacks.onToggleTestPlacement());
  myLocationBtn?.addEventListener('click', () => callbacks.onMyLocation());
  retrySearchBtn?.addEventListener('click', () => callbacks.onRetrySearch());

  openListBtn?.addEventListener('click', () => openDrawer('list'));
  closeListBtn?.addEventListener('click', () => openDrawer(null));
  showMoreBtn?.addEventListener('click', () => callbacks.onShowMore());

  toggleDebugBtn?.addEventListener('click', () => {
    openDrawer(activeDrawer === 'debug' ? null : 'debug');
  });
  closeDebugBtn?.addEventListener('click', () => openDrawer(null));

  useGpsBtn?.addEventListener('click', () => {
    openDrawer(null);
    callbacks.onUseRealGps();
  });
  clearCacheBtn?.addEventListener('click', () => callbacks.onClearCache());

  offlineMapsBtn?.addEventListener('click', () => {
    const nextOpen = activeDrawer !== 'offline';
    openDrawer(nextOpen ? 'offline' : null);
    if (nextOpen) callbacks.onOpenOfflinePanel?.();
  });
  closeOfflineBtn?.addEventListener('click', () => openDrawer(null));

  toggleOverlayBtn?.addEventListener('click', () => {
    const next = toggleOverlayBtn.getAttribute('aria-pressed') !== 'true';
    setOverlayToggleState(next);
    callbacks.onToggleOverlay?.(next);
  });

  offlineSearchInput?.addEventListener('input', () => {
    callbacks.onSearchOfflineCountries?.(offlineSearchInput.value.trim());
  });

  deleteAllBtn?.addEventListener('click', () => callbacks.onDeleteAllPacks?.());

  closeDetailBtn?.addEventListener('click', () => callbacks.onCloseDetail());
  closeCountryBtn?.addEventListener('click', () => callbacks.onCloseCountry());
  routeBtn?.addEventListener('click', () => callbacks.onRequestRoute());
  clearRouteBtn?.addEventListener('click', () => callbacks.onClearRoute());

  suggestDownloadBtn?.addEventListener('click', () => {
    const iso = suggestedIso;
    gpsSuggestionEl.hidden = true;
    if (iso) callbacks.onSuggestDownload?.(iso);
  });
  suggestDismissBtn?.addEventListener('click', () => {
    const iso = suggestedIso;
    gpsSuggestionEl.hidden = true;
    if (iso) callbacks.onSuggestDismiss?.(iso);
  });

  // --- Carousel Scroll -> Focus Matching ATM on Map ------------------------
  function setFocusedCardVisual(atmId) {
    focusedAtmId = atmId ? String(atmId) : null;
    for (const card of atmCarouselEl.querySelectorAll('.atm-card')) {
      card.classList.toggle('is-focused', card.dataset.atmId === focusedAtmId);
    }
  }

  function scrollCarouselToAtm(atmId) {
    const card = [...atmCarouselEl.querySelectorAll('.atm-card')].find(
      (c) => c.dataset.atmId === String(atmId)
    );
    if (!card) return;
    suppressCarouselScrollUntil = Date.now() + 450;
    setFocusedCardVisual(atmId);
    card.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  }

  atmCarouselEl?.addEventListener(
    'scroll',
    () => {
      if (Date.now() < suppressCarouselScrollUntil) return;
      clearTimeout(carouselScrollTimer);
      carouselScrollTimer = setTimeout(() => {
        const cards = [...atmCarouselEl.querySelectorAll('.atm-card')];
        if (cards.length === 0) return;

        const containerLeft = atmCarouselEl.getBoundingClientRect().left;
        let bestCard = cards[0];
        let bestDist = Infinity;
        for (const c of cards) {
          const dist = Math.abs(c.getBoundingClientRect().left - containerLeft);
          if (dist < bestDist) {
            bestDist = dist;
            bestCard = c;
          }
        }

        const id = bestCard?.dataset?.atmId;
        if (id && id !== focusedAtmId) {
          setFocusedCardVisual(id);
          const atm = currentVisibleAtms.find((a) => String(a.id) === id);
          if (atm) callbacks.onFocusAtm?.(atm);
        }
      }, 120);
    },
    { passive: true }
  );

  // --- Connection Status Pill, GPS Toast & Notices -------------------------
  function renderConnectionPill() {
    if (!connectionBadge || !connectionText) return;
    if (lastConnMode === 'offline') {
      connectionBadge.className = 'status-pill is-offline';
      const offlineWord = t(currentLang, 'status_offline');
      const rawSuffix = lastConnLabel.replace(/^Offline\s*[-·]?\s*/i, '').trim();
      connectionText.textContent = rawSuffix ? `${offlineWord} · ${rawSuffix}` : offlineWord;
    } else {
      connectionBadge.className = 'status-pill is-online';
      const onlineWord = t(currentLang, 'status_online');
      const city = inferCityLabel(lastReferencePoint);
      connectionText.textContent = city ? `${onlineWord} · ${city}` : onlineWord;
    }
  }

  function setConnectionStatus(mode, labelText) {
    lastConnMode = mode;
    lastConnLabel = labelText || '';
    renderConnectionPill();
  }

  function showGpsToast(keyOrMessage) {
    if (!gpsToastEl || !keyOrMessage) return;
    const isKey = Boolean(TRANSLATIONS.en[keyOrMessage]);
    lastGpsToast = isKey ? { key: keyOrMessage, raw: '' } : { key: '', raw: keyOrMessage };
    gpsToastEl.textContent = isKey ? t(currentLang, keyOrMessage) : keyOrMessage;
    gpsToastEl.hidden = false;

    clearTimeout(gpsToastTimer);
    gpsToastTimer = setTimeout(() => {
      gpsToastEl.hidden = true;
    }, 6500);
  }

  function hideGpsToast() {
    clearTimeout(gpsToastTimer);
    gpsToastTimer = null;
    lastGpsToast = null;
    if (gpsToastEl) gpsToastEl.hidden = true;
  }

  function setSecureContextWarning(visible, keyOrMessage = 'gps_err_insecure') {
    if (!secureContextBanner) return;
    const isKey = Boolean(TRANSLATIONS.en[keyOrMessage]);
    secureContextBanner.textContent = isKey ? t(currentLang, keyOrMessage) : keyOrMessage;
    secureContextBanner.hidden = !visible;
  }

  function setOfflinePanelOpen(open) {
    openDrawer(open ? 'offline' : null);
  }

  function setOverlayToggleState(visible) {
    overlayVisible = Boolean(visible);
    if (!toggleOverlayBtn) return;
    toggleOverlayBtn.setAttribute('aria-pressed', String(overlayVisible));
    toggleOverlayBtn.classList.toggle('is-active', overlayVisible);
    toggleOverlayBtn.textContent = overlayVisible
      ? t(currentLang, 'world_overlay_on')
      : t(currentLang, 'world_overlay_off');
  }

  function setActiveRadiusMode(radiusMode) {
    committedFilters.radiusMode = radiusMode;
    draftFilters.radiusMode = radiusMode;
    updateFilterBadge();
    syncFilterControls(activeDrawer === 'filter' ? draftFilters : committedFilters);
  }

  function setSearchNote(text) {
    if (!searchNoteEl) return;
    if (!text) {
      lastSearchNote = null;
      searchNoteEl.hidden = true;
      return;
    }
    lastSearchNote = { key: '', params: null, raw: text };
    searchNoteEl.textContent = text;
    searchNoteEl.hidden = false;
  }

  function setSearchNoteKey(key, params = {}) {
    if (!searchNoteEl) return;
    lastSearchNote = { key, params, raw: '' };
    searchNoteEl.textContent = t(currentLang, key, params);
    searchNoteEl.hidden = false;
  }

  function setSearchError(message) {
    if (!searchErrorEl) return;
    if (!message) {
      lastSearchError = null;
      searchErrorEl.hidden = true;
      return;
    }
    lastSearchError = message;
    searchErrorTextEl.textContent = message;
    searchErrorEl.hidden = false;
  }

  function setTestPlacementActive(active) {
    setTestBtn?.setAttribute('aria-pressed', String(active));
    setTestBtn?.classList.toggle('is-active', active);
    if (tapHint) {
      tapHint.textContent = t(currentLang, 'tap_map');
      tapHint.hidden = !active;
    }
    mapEl.classList.toggle('is-placing', active);
  }

  function setTestLocationBadge(visible) {
    if (testLocationBadge) testLocationBadge.hidden = !visible;
  }

  function setAreaNotDownloaded(visible) {
    if (areaNotice) areaNotice.hidden = !visible;
  }

  function setLoadingAtms(visible) {
    if (loadingAtms) loadingAtms.hidden = !visible;
  }

  function setLocationStatus(text) {
    lastLocationStatus = { key: '', raw: text };
    if (locationStatusEl) locationStatusEl.textContent = text;
    if (toolsLocationStatusEl) toolsLocationStatusEl.textContent = text;
  }

  function setLocationStatusKey(key) {
    lastLocationStatus = { key, raw: '' };
    const text = t(currentLang, key);
    if (locationStatusEl) locationStatusEl.textContent = text;
    if (toolsLocationStatusEl) toolsLocationStatusEl.textContent = text;
  }

  function showGpsSuggestion(iso, countryName) {
    suggestedIso = iso;
    suggestedCountryName = countryName;
    gpsSuggestionTextEl.textContent = t(currentLang, 'suggest_download', { country: countryName });
    gpsSuggestionEl.hidden = false;
  }

  function hideGpsSuggestion() {
    gpsSuggestionEl.hidden = true;
  }

  function updateDebugInfo({
    mode,
    connection,
    referencePoint,
    radiusMode,
    radiusKm,
    totalLoaded,
    insideRadius,
    lastMeta,
  }) {
    lastReferencePoint = referencePoint;
    renderConnectionPill();
    dbgMode.textContent = `${mode} (${connection})`;
    dbgRef.textContent = `${referencePoint.lat.toFixed(5)}, ${referencePoint.lng.toFixed(5)}`;
    const kmUnit = t(currentLang, 'unit_km');
    dbgRadius.textContent =
      radiusMode === 'auto' ? `auto (${radiusKm} ${kmUnit})` : `${radiusKm} ${kmUnit}`;
    dbgTotal.textContent = String(totalLoaded);
    dbgInside.textContent = String(insideRadius);
    dbgTiles.textContent = lastMeta ? String(lastMeta.tilesLoaded) : '—';
    dbgMs.textContent = lastMeta ? `${lastMeta.ms} ms` : '—';
    dbgSource.textContent = lastMeta ? lastMeta.source : '—';
  }

  // --- Bank Chips Inside Filter Sheet --------------------------------------
  function renderBankChips(banks, selectedBankKey, { force = false } = {}) {
    availableBanks = banks;
    committedFilters.bankKey = selectedBankKey;
    if (activeDrawer !== 'filter') {
      draftFilters.bankKey = selectedBankKey;
    }
    updateFilterBadge();

    const activeKey = activeDrawer === 'filter' ? draftFilters.bankKey : selectedBankKey;
    const signature = `${currentLang}|${activeKey}|${banks.map((b) => `${b.key}:${b.count}`).join(',')}`;
    if (!force && signature === lastBankSignature && bankChipsContainer.childElementCount > 0) {
      return;
    }
    lastBankSignature = signature;

    const items = [
      { key: 'ALL', label: t(currentLang, 'all_banks') },
      ...banks.map((b) => ({ key: b.key, label: `${b.name} (${b.count})` })),
    ];

    const frag = document.createDocumentFragment();
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chip' + (item.key === activeKey ? ' is-active' : '');
      btn.textContent = item.label;
      btn.dataset.bankKey = item.key;

      btn.addEventListener('click', () => {
        draftFilters.bankKey = item.key;
        syncFilterControls(draftFilters);
      });

      frag.appendChild(btn);
    }
    bankChipsContainer.replaceChildren(frag);
  }

  // --- Carousel Cards + Full Vertical List ---------------------------------
  function renderNearestList(
    visibleAtms,
    totalMatchingInRadius,
    radiusKm,
    { noTileData = false, noOfflineData = false, force = false } = {}
  ) {
    const signature = [
      currentLang,
      totalMatchingInRadius,
      radiusKm,
      noTileData ? 1 : 0,
      noOfflineData ? 1 : 0,
      visibleAtms.map((a) => `${a.id}:${Math.round(a.distance || 0)}`).join(','),
    ].join('|');

    if (!force && signature === lastListSignature) {
      return;
    }
    lastListSignature = signature;
    hasRenderedAtmsOnce = true;
    currentVisibleAtms = visibleAtms;
    lastTotalMatching = totalMatchingInRadius;
    lastRadiusKm = radiusKm;
    lastListOpts = { noTileData, noOfflineData };

    const kmUnit = t(currentLang, 'unit_km');
    atmCountEl.textContent = t(currentLang, 'atms_within_dock', {
      count: totalMatchingInRadius,
      radius: radiusKm,
      unit: kmUnit,
    });
    if (listCountEl) {
      listCountEl.textContent = t(currentLang, 'atms_within_list', {
        count: totalMatchingInRadius,
        radius: radiusKm,
        unit: kmUnit,
      });
    }

    if (visibleAtms.length === 0) {
      atmCarouselEl.replaceChildren();
      atmListEl.replaceChildren();

      const emptyMsg = noOfflineData
        ? t(currentLang, 'no_offline_data')
        : noTileData
          ? t(currentLang, 'no_atm_data_yet')
          : t(currentLang, 'no_atms_within', { radius: radiusKm, unit: kmUnit });

      emptyListEl.textContent = emptyMsg;
      emptyListEl.hidden = false;
      if (listEmptyNoteEl) {
        listEmptyNoteEl.textContent = emptyMsg;
        listEmptyNoteEl.hidden = false;
      }
      showMoreBtn.hidden = true;
      return;
    }

    emptyListEl.hidden = true;
    if (listEmptyNoteEl) listEmptyNoteEl.hidden = true;

    const initialFocus =
      focusedAtmId && visibleAtms.some((a) => String(a.id) === focusedAtmId)
        ? focusedAtmId
        : String(visibleAtms[0].id);
    focusedAtmId = initialFocus;

    const carouselFrag = document.createDocumentFragment();
    const listFrag = document.createDocumentFragment();
    const routeLabel = t(currentLang, 'route');
    const h24Label = t(currentLang, 'hours_24h');
    const unknownHoursLabel = t(currentLang, 'hours_unknown');
    const cashInLabel = t(currentLang, 'cash_in');
    const unknownBankLabel = t(currentLang, 'unknown_bank');

    for (const atm of visibleAtms) {
      const distText = formatDistanceLocalized(atm.distance, currentLang);
      const walkText = formatWalkTimeLocalized(atm.distance / WALK_SPEED_MPS, currentLang);
      const hasCashIn = Boolean(atm.cash_in || atm.cashIn);

      // 1. Horizontal Dock Card
      const card = document.createElement('article');
      card.className = 'atm-card' + (String(atm.id) === initialFocus ? ' is-focused' : '');
      card.dataset.atmId = String(atm.id);
      card.tabIndex = 0;

      const mainCol = document.createElement('div');
      mainCol.className = 'atm-card-main';

      const bankEl = document.createElement('div');
      bankEl.className = 'atm-card-bank';
      bankEl.textContent = atm.bank || unknownBankLabel;

      const nameEl = document.createElement('div');
      nameEl.className = 'atm-card-name';
      nameEl.textContent = atm.name;

      const tagsRow = document.createElement('div');
      tagsRow.className = 'atm-card-tags';

      const hoursTag = document.createElement('span');
      if (atm.is24h === true) {
        hoursTag.className = 'tag-pill tag-pill-24h';
        const dot = document.createElement('span');
        dot.className = 'tag-dot';
        dot.setAttribute('aria-hidden', 'true');
        hoursTag.append(dot, document.createTextNode(h24Label));
      } else {
        hoursTag.className = 'tag-pill';
        hoursTag.textContent = atm.opening_hours || unknownHoursLabel;
      }
      tagsRow.appendChild(hoursTag);

      if (hasCashIn) {
        const cashTag = document.createElement('span');
        cashTag.className = 'tag-pill';
        cashTag.textContent = cashInLabel;
        tagsRow.appendChild(cashTag);
      }

      mainCol.append(bankEl, nameEl, tagsRow);

      const sideCol = document.createElement('div');
      sideCol.className = 'atm-card-side';

      const metricEl = document.createElement('div');
      metricEl.className = 'atm-card-metric mono-num';
      metricEl.textContent = `${distText} · ${walkText}`;

      const cardRouteBtn = document.createElement('button');
      cardRouteBtn.type = 'button';
      cardRouteBtn.className = 'atm-card-route';
      cardRouteBtn.textContent = routeLabel;
      cardRouteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (callbacks.onRouteAtm) callbacks.onRouteAtm(atm);
        else {
          callbacks.onSelectAtm(atm);
          callbacks.onRequestRoute();
        }
      });

      sideCol.append(metricEl, cardRouteBtn);
      card.append(mainCol, sideCol);

      card.addEventListener('click', () => callbacks.onSelectAtm(atm));
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          callbacks.onSelectAtm(atm);
        }
      });

      carouselFrag.appendChild(card);

      // 2. Vertical List Sheet Row
      const li = document.createElement('li');
      li.className = 'atm-row';

      const info = document.createElement('div');
      info.className = 'atm-row-info';

      const liName = document.createElement('div');
      liName.className = 'atm-row-name';
      liName.textContent = atm.name;

      const liSub = document.createElement('div');
      liSub.className = 'atm-row-sub';
      liSub.textContent = atm.is24h ? `${atm.bank} · ${h24Label}` : atm.bank;

      info.append(liName, liSub);

      const liDist = document.createElement('div');
      liDist.className = 'atm-row-dist mono-num';
      liDist.textContent = `${distText} · ${walkText}`;

      li.append(info, liDist);
      li.addEventListener('click', () => callbacks.onSelectAtm(atm));
      listFrag.appendChild(li);
    }

    suppressCarouselScrollUntil = Date.now() + 200;
    atmCarouselEl.replaceChildren(carouselFrag);
    atmListEl.replaceChildren(listFrag);

    const remaining = totalMatchingInRadius - visibleAtms.length;
    if (remaining > 0) {
      showMoreBtn.textContent = t(currentLang, 'show_more', { remaining });
      showMoreBtn.hidden = false;
    } else {
      showMoreBtn.hidden = true;
    }
  }

  function showDetailCard(atm, distanceMeters) {
    lastDetailAtm = atm;
    lastDetailDist = distanceMeters;

    const distText = formatDistanceLocalized(distanceMeters, currentLang);
    const walkText = formatWalkTimeLocalized(distanceMeters / WALK_SPEED_MPS, currentLang);

    detailNameEl.textContent = atm.name;
    detailBankEl.textContent = atm.bank || t(currentLang, 'unknown_bank');
    detailDistanceEl.textContent = `${distText} · ${walkText}`;

    if (atm.opening_hours) {
      detailHoursEl.textContent = atm.is24h ? t(currentLang, 'hours_24h') : atm.opening_hours;
      detailHoursEl.className = atm.is24h ? 'meta-pill meta-pill-24h' : 'meta-pill';
    } else {
      detailHoursEl.textContent = t(currentLang, 'hours_unknown');
      detailHoursEl.className = 'meta-pill';
    }
    detailHoursEl.hidden = false;

    if (detailCashinEl) {
      detailCashinEl.textContent = t(currentLang, 'cash_in');
      detailCashinEl.hidden = !(atm.cash_in || atm.cashIn);
    }

    scrollCarouselToAtm(atm.id);

    const shouldOpen = selectedDetailId !== String(atm.id) || activeDrawer !== 'detail';
    selectedDetailId = String(atm.id);
    if (shouldOpen) {
      openDrawer('detail');
    }
  }

  function showListView() {
    selectedDetailId = null;
    lastDetailAtm = null;
    openDrawer(null);
  }

  function setRouteLoading(isLoading) {
    isRouteLoadingState = Boolean(isLoading);
    routeBtn.disabled = isRouteLoadingState;
    routeBtn.textContent = isRouteLoadingState
      ? t(currentLang, 'finding_route')
      : t(currentLang, 'route');
  }

  function showRouteSummary(route) {
    lastRoute = route;
    if (!route) {
      routeSummaryEl.hidden = true;
      clearRouteBtn.hidden = true;
      return;
    }

    const dist = formatDistanceLocalized(route.distanceMeters, currentLang);
    const time = formatWalkTimeLocalized(route.durationSeconds, currentLang);

    if (route.mode === 'offline') {
      routeSummaryEl.classList.add('is-offline');
      routeArrowEl.hidden = false;
      routeArrowEl.style.transform = `rotate(${Math.round(route.bearingDeg)}deg)`;
      routeMetricsEl.textContent = t(currentLang, 'route_offline_metrics', {
        dist,
        time,
        compass: route.compass,
      });
      routeNoteEl.textContent = t(currentLang, 'route_offline_note');
    } else {
      routeSummaryEl.classList.remove('is-offline');
      routeArrowEl.hidden = true;
      routeMetricsEl.textContent = t(currentLang, 'route_walk', { dist, time });
      routeNoteEl.textContent = t(currentLang, 'route_online_note');
    }

    routeSummaryEl.hidden = false;
    clearRouteBtn.hidden = false;
  }

  // --- Offline Maps Drawer -------------------------------------------------
  function renderOfflinePanel(args) {
    lastOfflineArgs = args;
    const {
      capabilities,
      storageEstimate,
      countries,
      installedMap,
      updatesMap,
      progressMap,
      searchQuery = '',
    } = args;

    if (!capabilities.supported) {
      offlineCapWarning.textContent = t(currentLang, 'offline_needs_https');
      offlineCapWarning.hidden = false;
    } else {
      offlineCapWarning.hidden = true;
    }

    const { usage = 0, quota = 0 } = storageEstimate || {};
    const pct =
      quota > 0 && Number.isFinite(quota) ? Math.min(100, Math.round((usage / quota) * 100)) : 0;
    storageUsedText.textContent = Number.isFinite(quota)
      ? t(currentLang, 'storage_used_of', { used: formatBytes(usage), quota: formatBytes(quota) })
      : t(currentLang, 'storage_used', { used: formatBytes(usage) });
    storageBarFill.style.width = `${pct}%`;

    const hasAnyInstalled = [...installedMap.values()].some(
      (m) => m.state === 'completed' || m.state === 'paused' || m.state === 'downloading'
    );
    deleteAllBtn.hidden = !hasAnyInstalled;

    const q = searchQuery.toLowerCase();
    const rows = countries
      .filter((c) => {
        if (q) return c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q);
        return c.status === 'available' || installedMap.has(c.id);
      })
      .sort((a, b) => {
        const aDone = installedMap.get(a.id)?.state === 'completed' ? 0 : 1;
        const bDone = installedMap.get(b.id)?.state === 'completed' ? 0 : 1;
        if (aDone !== bDone) return aDone - bDone;
        if (a.status !== b.status) return a.status === 'available' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    if (rows.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'muted';
      empty.textContent = t(currentLang, 'no_matching_countries');
      offlineCountryList.replaceChildren(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    for (const c of rows) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'offline-country-row';

      const info = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.className = 'offline-country-name';
      nameEl.textContent = c.name;

      const subEl = document.createElement('div');
      subEl.className = 'offline-country-sub mono-num';
      const meta = installedMap.get(c.id);
      const prog = progressMap.get(c.id);

      if (c.status === 'available' && c.atm) {
        const totalSize = c.atm.bytes + (c.basemap?.[0]?.bytes || 0);
        subEl.textContent = `${c.atm.count.toLocaleString()} ATMs · ${formatBytes(totalSize)}`;
      } else {
        subEl.textContent = t(currentLang, 'coming_soon');
      }
      info.append(nameEl, subEl);

      const pill = document.createElement('span');
      pill.className = 'offline-pill';
      const upd = updatesMap.get(c.id);

      if (meta?.state === 'downloading' || prog?.state === 'downloading') {
        pill.textContent = `${prog?.percent ?? 0}%`;
        pill.className = 'offline-pill offline-pill-dl';
      } else if (meta?.state === 'paused') {
        pill.textContent = t(currentLang, 'paused');
        pill.className = 'offline-pill offline-pill-update';
      } else if (meta?.state === 'completed') {
        if (upd?.updateAvailable) {
          pill.textContent = t(currentLang, 'update_available');
          pill.className = 'offline-pill offline-pill-update';
        } else {
          pill.textContent = t(currentLang, 'downloaded');
          pill.className = 'offline-pill offline-pill-done';
        }
      } else if (c.status === 'available') {
        pill.textContent = t(currentLang, 'download');
        pill.className = 'offline-pill offline-pill-dl';
      } else {
        pill.textContent = t(currentLang, 'soon_short');
      }

      btn.append(info, pill);
      btn.addEventListener('click', () => {
        callbacks.onSelectOfflineCountry?.(c.id);
      });

      li.appendChild(btn);
      frag.appendChild(li);
    }
    offlineCountryList.replaceChildren(frag);
  }

  // --- Country Pack Sheet --------------------------------------------------
  function showCountrySheet(args) {
    lastCountryArgs = args;
    const {
      country,
      selectedQuality = 'standard',
      meta = null,
      progress = null,
      updateInfo = null,
      capabilities,
      storageEstimate,
      isOnline,
    } = args;

    countryNameEl.textContent = country.name;

    const atmCount = country.atm?.count;
    const isAvailable = country.status === 'available';

    if (!isAvailable) {
      countrySubtitleEl.textContent = t(currentLang, 'offline_pack_coming_soon');
    } else if (meta?.state === 'completed' && updateInfo?.updateAvailable) {
      countrySubtitleEl.textContent = t(currentLang, 'atms_update_available', {
        count: atmCount.toLocaleString(),
      });
    } else if (meta?.state === 'completed') {
      countrySubtitleEl.textContent = t(currentLang, 'atms_downloaded', {
        count: atmCount.toLocaleString(),
        quality: meta.quality,
      });
    } else {
      countrySubtitleEl.textContent = t(currentLang, 'atms_available_offline', {
        count: atmCount.toLocaleString(),
      });
    }

    countryQualitiesEl.innerHTML = '';
    if (isAvailable && Array.isArray(country.basemap)) {
      const atmBytes = country.atm?.bytes || 0;
      for (const bm of country.basemap) {
        const qBtn = document.createElement('button');
        qBtn.type = 'button';
        qBtn.className = 'quality-btn mono-num' + (bm.quality === selectedQuality ? ' is-active' : '');
        const label =
          bm.quality === 'detailed' ? `Detailed (z${bm.maxzoom})` : `Standard (z${bm.maxzoom})`;
        qBtn.textContent = `${label} — ${formatBytes(atmBytes + bm.bytes)}`;
        qBtn.disabled = meta?.state === 'downloading';
        qBtn.addEventListener('click', () =>
          callbacks.onSelectCountryQuality?.(country.id, bm.quality)
        );
        countryQualitiesEl.appendChild(qBtn);
      }
    }

    if (!capabilities.supported) {
      countryStorageInfoEl.textContent = t(currentLang, 'offline_needs_https');
    } else if (!isAvailable) {
      countryStorageInfoEl.textContent = t(currentLang, 'only_aze_tur_available');
    } else if (!isOnline && meta?.state !== 'completed') {
      countryStorageInfoEl.textContent = t(currentLang, 'download_needs_internet');
    } else {
      const freeText = Number.isFinite(storageEstimate?.free)
        ? t(currentLang, 'free_storage', { free: formatBytes(storageEstimate.free) })
        : t(currentLang, 'storage_ready');
      countryStorageInfoEl.textContent = meta?.error ? `Error: ${meta.error}` : freeText;
    }

    const activeState = progress?.state || meta?.state;
    const showProgress =
      activeState === 'downloading' || activeState === 'paused' || activeState === 'verifying';
    countryProgressWrap.hidden = !showProgress;

    if (showProgress) {
      const bytesWritten = progress?.bytesWritten ?? meta?.bytesWritten ?? 0;
      const totalBytes = progress?.totalBytes ?? meta?.totalBytes ?? 1;
      const pct =
        progress?.percent ?? Math.min(100, Math.round((bytesWritten / (totalBytes || 1)) * 100));
      const speed = progress?.speedBps ? ` · ${formatBytes(progress.speedBps)}/s` : '';
      const statusPrefix =
        activeState === 'paused'
          ? `${t(currentLang, 'paused')} · `
          : activeState === 'verifying'
            ? t(currentLang, 'verifying_checksum')
            : '';

      countryProgressBar.style.width = `${pct}%`;
      countryProgressText.textContent = `${statusPrefix}${pct}% (${formatBytes(bytesWritten)} / ${formatBytes(totalBytes)})${speed}`;
    }

    countryActionsEl.innerHTML = '';

    const addBtn = (id, label, cls, onClick, disabled = false) => {
      const b = document.createElement('button');
      b.id = id;
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.disabled = disabled;
      b.addEventListener('click', onClick);
      countryActionsEl.appendChild(b);
    };

    if (isAvailable) {
      if (activeState === 'downloading' || activeState === 'verifying') {
        addBtn(
          'btn-pack-pause',
          t(currentLang, 'pause'),
          'btn-secondary',
          () => callbacks.onPausePack?.(country.id),
          activeState === 'verifying'
        );
        addBtn('btn-pack-cancel', t(currentLang, 'cancel'), 'btn-danger', () =>
          callbacks.onCancelPack?.(country.id)
        );
      } else if (activeState === 'paused') {
        addBtn(
          'btn-pack-resume',
          t(currentLang, 'resume'),
          'btn-primary',
          () => callbacks.onResumePack?.(country.id, selectedQuality),
          !capabilities.supported || !isOnline
        );
        addBtn('btn-pack-cancel', t(currentLang, 'cancel'), 'btn-danger', () =>
          callbacks.onCancelPack?.(country.id)
        );
      } else if (meta?.state === 'completed') {
        if (updateInfo?.updateAvailable) {
          addBtn(
            'btn-pack-update',
            t(currentLang, 'update'),
            'btn-primary',
            () => callbacks.onDownloadPack?.(country.id, selectedQuality),
            !capabilities.supported || !isOnline
          );
        }
        addBtn('btn-pack-delete', t(currentLang, 'delete'), 'btn-danger', () =>
          callbacks.onDeletePack?.(country.id)
        );
      } else {
        addBtn(
          'btn-pack-download',
          t(currentLang, 'download'),
          'btn-primary',
          () => callbacks.onDownloadPack?.(country.id, selectedQuality),
          !capabilities.supported || !isOnline
        );
      }
    }

    openDrawer('country');
  }

  return {
    openDrawer,
    getActiveDrawer: () => activeDrawer,
    setSheetState: (snap) => openDrawer(snap === 'full' ? 'list' : null),
    getSheetState: () =>
      activeDrawer === 'list' ? 'full' : activeDrawer ? 'half' : 'collapsed',
    setTheme,
    getTheme: () => currentTheme,
    setLanguage,
    getLang: () => currentLang,
    showGpsToast,
    hideGpsToast,
    setSecureContextWarning,
    setOfflinePanelOpen,
    setOverlayToggleState,
    setActiveRadiusMode,
    setSearchNote,
    setSearchNoteKey,
    setSearchError,
    renderBankChips,
    setConnectionStatus,
    setTestPlacementActive,
    setTestLocationBadge,
    setAreaNotDownloaded,
    setLoadingAtms,
    setLocationStatus,
    setLocationStatusKey,
    showGpsSuggestion,
    hideGpsSuggestion,
    updateDebugInfo,
    renderNearestList,
    showDetailCard,
    showListView,
    setRouteLoading,
    showRouteSummary,
    renderOfflinePanel,
    showCountrySheet,
  };
}
