# ATM Map – Baku (with Worldwide Online Mode)

A small Vite + vanilla JavaScript + MapLibre GL JS app that finds the nearest ATMs around your reference point (real GPS or test location), using local data in Baku and fast expanding-ring Overpass queries anywhere else in the world.

## Commands

```powershell
npm install      # first time only
npm run dev      # start local dev server at http://localhost:5173/
npm test         # run Vitest unit tests (src/geo.test.js, src/atmSource.test.js)
npm run test:e2e # run Playwright E2E diagnostics (requires npm run dev running)
npm run build    # build production bundle into dist/
```

### End-to-end Playwright test

Make sure `npm run dev` is running at `http://localhost:5173/`, then run:

```powershell
npm run test:e2e
```

Playwright opens the app in its own headless Chromium (separate from your Chrome), tests Istanbul (`41.0422, 28.9498`) with **Auto (nearest 15)** and **fixed 5 km**, and writes screenshots and a diagnostic JSON report into `tests/e2e/out/`.

### Refreshing local Baku ATM data

```powershell
node scripts/fetch-atms.mjs
```

> **Note:** ATM data comes from [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors and may be incomplete or outdated. Country borders come from [Natural Earth](https://www.naturalearthdata.com/) (public domain) and are only used to choose download areas.

## Architecture

- `src/geo.js` — pure geo functions (`haversineMeters`, `filterByRadius`, `sortByDistance`, `bearingDegrees`, `createCircleGeoJson`), tested in `src/geo.test.js`.
- `src/atmSource.js` — expanding-ring Overpass fetcher (`1 → 2 → 5 → 10 km` in **Auto (nearest 15)** mode, stopping as soon as ≥ 15 ATMs are found), racing 3 global mirrors (`overpass-api.de`, `maps.mail.ru`, `overpass.private.coffee`) with `Promise.any` + `AbortController`, 10 s per-ring timeout, 20 s total cap, 150 m / 7-day IndexedDB cache, local-region skip, and stale-response cancellation. Tested in `src/atmSource.test.js`.
- `src/atms.js` — active ATM store (local `data/atms.json` + current reference point's remote ATMs, deduped by `osmId`).
- `src/routing.js` — online walking routes via FOSSGIS public Valhalla (`valhalla1.openstreetmap.de/route`, prototype/dev use, max 1 req/sec per user) with offline straight-line fallback.
- `src/ui.js` — mobile-first UI (44px+ touch targets, `"Auto (nearest 15)"` + `1 / 2 / 5 km` selector, 30-ATM cap + `"Show more"`, retry banner, detail card, debug panel with per-ring timings).
- `src/main.js` — single `{ referencePoint, radiusMode, radiusKm }` state, MapLibre setup, online/offline PMTiles switching.

## Manual Test Checklist

1. **Auto Mode in Baku (No Network Request):**
   - [ ] Open `http://localhost:5173/`. **Auto (nearest 15)** is selected by default.
   - [ ] Note shows `"Searched within 1 km"` (or `2 km` if fewer than 15 local ATMs are within 1 km). Open **Debug** → `Ring timings` shows `local file` (`0 ms`), with zero Overpass requests in DevTools Network tab.
   - [ ] Switch between **Auto (nearest 15)**, **1 km**, **2 km**, **5 km** (no fixed 10 km option) — circle, list, and map dots update together.
2. **Auto Mode in Dense City (Istanbul) vs Sparse Area:**
   - [ ] Tap **Set test location** → tap central Istanbul. Results appear progressively (`1 km` then `2 km`) and **stop automatically** as soon as ≥ 15 ATMs are found (never hitting 10 km!).
   - [ ] Open **Debug** → verify `Ring timings` lists each ring (`radius · ms · count · mirror/cache`).
   - [ ] Tap a sparse rural area → Auto expands through `1 → 2 → 5 → 10 km` looking for 15 ATMs.
   - [ ] If there are > 30 ATMs, only 30 appear in the list and on the map until you tap **Show more**.
3. **Timeout / Failure Fallback & Retry:**
   - [ ] Block Overpass domains in DevTools after a 1 km ring loads (or simulate slow network) → earlier results remain visible, spinner stops within 20 s, and **"Could not search a larger area."** + **Retry** button appears.
4. **My Location, Use Real GPS, Filters & Routing:**
   - [ ] Tap **My location** in test mode → flies to real GPS without changing the test reference point.
   - [ ] Tap **Use real GPS** → returns to GPS mode (or keeps current reference point with a clear message if GPS is denied).
   - [ ] Filter by bank chip and **24/7 only**, tap an ATM → detail card opens → tap **Route** (works online via Valhalla, and offline with straight-line guidance + direction arrow).
