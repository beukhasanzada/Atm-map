# Project Progress

## Phase 1 — Data Pipeline (DONE)
- `src/tileMath.js`: pure Web Mercator tile math (`latLngToTile`, `getTilesForRadius`, `normalizeBankKey`).
- `data-pipeline/extract-atms.mjs`: streaming 2-pass `.osm.pbf` extractor for **AZE** (`1,177` ATMs, `122` tiles) and **TUR** (`7,915` ATMs, `503` tiles); both `.osm.pbf` files deleted after extraction.
- `data-pipeline/build-countries.mjs`: built `public/geo/countries.geojson` (`240` countries, `1.61 MB`, Natural Earth 50m).
- `scripts/build-catalog.mjs`: built `public/packs/catalog.json` (`240` countries, `AZE` & `TUR` available with SHA-256 hashes).
- Test `TEST` pack created under `public/packs/` (`basemap-TEST-z10-20261203.pmtiles` 758 KB, `atm-TEST.json` 169 KB) for fast E2E verification.

## Phase 2 — Static ATM Tiles in the App (DONE)
- `src/staticAtmSource.js`: parallel `/atm-tiles` loader + IndexedDB cache + downloaded bundle priority; Overpass disabled by default (`ENABLE_OVERPASS_FALLBACK = false`).
- `src/atms.js`, `src/ui.js`, `src/main.js`: `bankKey` grouping, `Auto (nearest 15)` + `1/2/5/10/20 km` radius options, `"Hours unknown"`, `"No ATM data for this area yet"`, GeoJSON clustering (`cluster: true`).

## Phase 3 — Pack Manager: Storage, Downloader, Offline Map Source (DONE)
- `src/opfsWriter.worker.js` & `src/packStorage.js`: capability check, OPFS `FileSystemSyncAccessHandle` worker (+ `createWritable` fallback), IndexedDB metadata + ATM bundles.
- `src/packDownloader.js`: 4 MB chunked HTTP Range downloader with combined progress %, speed, pause, resume, cancel, resume-after-reload, `1.2x` quota check, `persist()`, cellular/`saveData` warning, size + PMTiles v3 magic + incremental SHA-256 verification (`@noble/hashes/sha2.js`), remove, and update check.
- `src/opfsPmtilesSource.js`: `OpfsPmtilesSource` + `local-asset://` Cache-API-backed protocol (`warmOfflineAssets`) for offline sprites/glyphs + `createOfflinePackStyle()` (`namedTheme('light')`, `world-low` below z5, OPFS country packs z5+).

## Phase 4 — World Coverage Overlay & Offline Maps UI (DONE)
- **Done:**
  - `src/geo.js`: added `pointInRing` & `findCountryAtPoint` (Polygon + MultiPolygon).
  - `src/worldOverlay.js`: canvas-generated `diag-hatch` pattern and status icons (`icon-download`, `icon-check`, `icon-clock`, `icon-downloading`), `promoteId: 'ISO_A3'` feature-state updates (zero layer rebuild), zoom 3.5–4.8 fade-out, `World overlay` toggle (default ON in online & offline modes).
  - `index.html`, `src/style.css`, `src/ui.js`, `src/main.js`:
    - Country pack bottom sheet (`#country-view`): ATM count, Standard/Detailed options with sizes, free storage, Download / Pause / Resume / Cancel / Update / Delete, combined progress bar, `"Download needs internet"` when offline.
    - **Offline maps** panel (`#offline-panel`): downloaded-first country list, search box, storage used/quota meter, `World overlay` toggle, `Delete all`, HTTPS/localhost capability notice.
    - First-run dismissible GPS country suggestion (`"You are in <country>. Download its offline map?"`), auto-dismissed once downloaded or dismissed.
    - Offline empty message `"No offline data for this area"` when reference point is outside downloaded packs.
    - Touch-friendly (`>= 44 px`), tested at `380×800` mobile viewport.
    - Added Natural Earth public-domain border attribution note to `README.md`.

## Capacitor Android APK Setup, Entry Splash & Cross-Phone Screen Fit (DONE)
- **Done:**
  - `scripts/prepare-brand-assets.ps1`, `assets/`, `public/icons/`: converted uploaded brand logo into `assets/logo.png`, adaptive icon foreground/background, light/dark splashes, and updated `public/icons/*.png`.
  - `index.html`, `src/style.css`, `src/i18n.js`, `src/main.js`: added instant theme-aware `<head>` inline boot script + critical `#app-splash` overlay (no white flash/flicker, translated `loading_map` status, 300 ms fade-out on first MapLibre render with 3.5 s safety timeout), tightened `env(safe-area-inset-*)` and `100dvh` sheet bounds down to `320–360 px` widths.
  - `capacitor.config.json`, `vite.config.js`, `package.json`, `.gitignore`: configured Capacitor (`com.atmmap.app`, `ATM Map`, `webDir: "dist"`, `androidScheme: "https"`), added `prune-large-packs` build hook (`dist/` pruned to `39.6 MB`, excluding `.pmtiles` packs), and added `android:sync` / `android:open` / `android:assets` scripts.
  - `src/nativeBridge.js`, `android/`: installed `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/geolocation`, `@capacitor/status-bar`, `@capacitor/splash-screen`, `@capacitor/assets`; generated Android project, 148 mipmap icons/splashes, runtime Android geolocation/status-bar/splash bridge, `AndroidManifest.xml` permissions (`ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `INTERNET`), and synced via `npm run android:sync`.
  - `tests/e2e/mobile.spec.js`: added splash fade-out + zero-overlap + zero-overflow verification across `360×640`, `360×800`, `390×844`, and `412×915` (`fit-360x640.png`, `fit-360x800.png`).
- **Verified:**
  - `npm test`: **46/46 Vitest tests passed** across 8 files.
  - `npm run android:sync` (`npm run build` + `npx cap sync android`): **passed cleanly** (`dist/` `39.6 MB`, 0 `.pmtiles` files inside `dist/packs/`).
  - `npm run test:e2e` (`PW_BASE_URL=http://localhost:5175`): **8/8 Playwright E2E tests passed** (`atm.spec.js`, `mobile.spec.js`, `offline-packs.spec.js`).
  - Java / Android SDK check: `java` and `ANDROID_HOME` are not installed on this Windows machine yet, so `android/gradlew assembleDebug` could not be executed locally.

## Remaining Phases (NOT DONE YET)
- **Phase 5 — Docs:** architecture diagram, rebuild/add-country guides, phone testing (`adb reverse`), hosting notes (GitHub Pages vs Cloudflare R2), and final `README.md` + `docs/PROGRESS.md`.

## How to test (current state)
```powershell
npm test          # 46 Vitest unit tests
npm run build     # production build (prunes .pmtiles from dist/)
npm run test:e2e  # Playwright E2E (with npm run dev running cleanly at http://localhost:5173/)
npm run android:sync
```

## Not verified yet
- Physical Android APK build (`gradlew assembleDebug`) and real Android device install/GPS/status bar (Java JDK & Android Studio/SDK not installed on this PC yet).
- Real iOS Safari / WebKit, physical hardware notches & gesture bars, and real storage-quota eviction.
