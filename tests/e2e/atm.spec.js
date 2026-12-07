import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT_DIR = resolve('tests/e2e/out');
const BAKU = { lat: 40.3777, lng: 49.8516 };
const ISTANBUL = { lat: 41.0422, lng: 28.9498 };

test.use({
  permissions: ['geolocation'],
  geolocation: { latitude: BAKU.lat, longitude: BAKU.lng },
});

test('Phase 2: static ATM tiles load fast (<5s uncached, <2s cached) in Baku & Istanbul with 0 Overpass calls', async ({
  page,
}) => {
  mkdirSync(OUT_DIR, { recursive: true });

  const pageErrors = [];
  const overpassRequests = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('request', (req) => {
    if (/overpass|mail\.ru\/osm/i.test(req.url())) {
      overpassRequests.push(req.url());
    }
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__debug), { timeout: 15000 });
  await page.click('#btn-toggle-debug');

  async function measureRun(name, loc, radius, { clearCache = false, screenshot = null } = {}) {
    if (clearCache) {
      await page.click('#btn-clear-cache');
      await page.waitForTimeout(150);
    }

    const t0 = Date.now();
    await page.evaluate(
      ({ lat, lng, r }) => {
        window.__debug.setRadius(r);
        window.__debug.setTestLocation(lat, lng);
      },
      { lat: loc.lat, lng: loc.lng, r: radius }
    );

    await page.waitForFunction(
      () => {
        const el = document.getElementById('loading-atms');
        const st = window.__debug.getState();
        return el && el.hidden === true && st.lastMeta !== null;
      },
      { timeout: 10000 }
    );
    const elapsedMs = Date.now() - t0;

    await page.waitForTimeout(150);
    const listItemCount = await page.locator('#atm-list li').count();
    const countPillText = await page.locator('#atm-count').innerText();
    const debugState = await page.evaluate(() => window.__debug.getState());

    if (screenshot) {
      await page.screenshot({ path: resolve(OUT_DIR, screenshot) });
    }

    return { name, elapsedMs, listItemCount, countPillText, lastMeta: debugState.lastMeta };
  }

  // 1. Istanbul 5 km uncached (< 5 s), then 10 km uncached (< 5 s), then 10 km cached (< 2 s)
  const ist5Uncached = await measureRun('Istanbul 5 km (uncached)', ISTANBUL, 5, {
    clearCache: true,
    screenshot: 'phase2-istanbul-5km.png',
  });
  const ist10Uncached = await measureRun('Istanbul 10 km (uncached)', ISTANBUL, 10, {
    clearCache: true,
    screenshot: 'phase2-istanbul-10km.png',
  });
  // Switch radius and back to 10 km to test cached path
  await measureRun('Istanbul 5 km (cached)', ISTANBUL, 5);
  const ist10Cached = await measureRun('Istanbul 10 km (cached)', ISTANBUL, 10);

  // 2. Baku 5 km uncached (< 5 s) and 10 km cached (< 2 s)
  const baku5Uncached = await measureRun('Baku 5 km (uncached)', BAKU, 5, {
    clearCache: true,
    screenshot: 'phase2-baku-5km.png',
  });
  const baku10Uncached = await measureRun('Baku 10 km (uncached)', BAKU, 10, {
    clearCache: true,
  });
  const baku5Cached = await measureRun('Baku 5 km (cached)', BAKU, 5);

  const report = {
    timestamp: new Date().toISOString(),
    pageErrors,
    overpassRequests,
    runs: {
      ist5Uncached,
      ist10Uncached,
      ist10Cached,
      baku5Uncached,
      baku10Uncached,
      baku5Cached,
    },
  };

  writeFileSync(resolve(OUT_DIR, 'phase2-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');

  expect(pageErrors).toEqual([]);
  expect(overpassRequests).toEqual([]);

  expect(ist5Uncached.listItemCount).toBeGreaterThan(0);
  expect(ist5Uncached.elapsedMs).toBeLessThan(5000);

  expect(ist10Uncached.listItemCount).toBeGreaterThan(0);
  expect(ist10Uncached.elapsedMs).toBeLessThan(5000);

  expect(ist10Cached.listItemCount).toBeGreaterThan(0);
  expect(ist10Cached.elapsedMs).toBeLessThan(2000);

  expect(baku5Uncached.listItemCount).toBeGreaterThan(0);
  expect(baku5Uncached.elapsedMs).toBeLessThan(5000);

  expect(baku10Uncached.listItemCount).toBeGreaterThan(0);
  expect(baku10Uncached.elapsedMs).toBeLessThan(5000);

  expect(baku5Cached.listItemCount).toBeGreaterThan(0);
  expect(baku5Cached.elapsedMs).toBeLessThan(2000);
});
