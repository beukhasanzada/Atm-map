import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT_DIR = resolve('tests/e2e/out');
const BAKU = { latitude: 40.3777, longitude: 49.8516 };

function fileMeta(relPath) {
  const full = resolve(relPath);
  const buf = readFileSync(full);
  return {
    bytes: statSync(full).size,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

test.use({
  viewport: { width: 380, height: 800 }, // Verify 380 px mobile-first layout
  permissions: ['geolocation'],
  geolocation: BAKU,
});

test('Phase 4: world overlay, tiny TEST pack OPFS download, reload, and true offline rendering', async ({
  context,
  page,
}) => {
  mkdirSync(OUT_DIR, { recursive: true });

  const testBasemapMeta = fileMeta('public/packs/basemap-TEST-z10-20261203.pmtiles');
  const testAtmMeta = fileMeta('public/packs/atm-TEST.json');
  const realCatalog = JSON.parse(readFileSync(resolve('public/packs/catalog.json'), 'utf8'));

  // Intercept catalog.json so AZE points to the tiny TEST pack (fast OPFS + Range E2E).
  await page.route('**/packs/catalog.json', async (route) => {
    const modified = {
      ...realCatalog,
      countries: realCatalog.countries.map((c) =>
        c.id === 'AZE'
          ? {
              ...c,
              basemap: [
                {
                  quality: 'standard',
                  file: '/packs/basemap-TEST-z10-20261203.pmtiles',
                  bytes: testBasemapMeta.bytes,
                  maxzoom: 10,
                  buildDate: '20261203',
                  sha256: testBasemapMeta.sha256,
                },
              ],
              atm: {
                ...c.atm,
                file: '/packs/atm-TEST.json',
                bytes: testAtmMeta.bytes,
                sha256: testAtmMeta.sha256,
              },
            }
          : c
      ),
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(modified),
    });
  });

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__debug), null, { timeout: 15000 });

  // Clean up any leftover installed packs from prior runs.
  await page.evaluate(async () => {
    const installed = await window.__debug.packManager.getInstalledPacks();
    for (const p of installed) {
      await window.__debug.packManager.removePack(p.id);
    }
  });
  await page.waitForTimeout(200);

  // 1. Zoom out to the world and assert the overlay layers & icons exist.
  await page.evaluate(() => window.__debug.zoomToWorld(47.2, 40.4, 3));
  await page.waitForFunction(
    () => {
      const ov = window.__debug.getOverlayState();
      return (
        ov.countriesLoaded &&
        ov.hasDimLayer &&
        ov.hasHatchLayer &&
        ov.hasIconsLayer &&
        ov.azeFeatureState?.status === 'available'
      );
    },
    null,
    { timeout: 15000 }
  );
  await page.waitForTimeout(400);
  await page.screenshot({ path: resolve(OUT_DIR, 'phase4-world-before.png') });

  // 2. Tap Azerbaijan on the map canvas (centered at [47.2, 40.4] -> center of viewport,
  //    shifted slightly above bottom-sheet so tap hits the map canvas directly).
  await page.evaluate(() => window.__debug.zoomToWorld(47.2, 37.5, 3.2));
  await page.waitForTimeout(300);
  const mapBox = await page.locator('#map').boundingBox();
  await page.mouse.click(mapBox.x + mapBox.width / 2, mapBox.y + mapBox.height * 0.42);

  // Assert the country bottom sheet opens for Azerbaijan (or fallback if small screen offset).
  await expect(page.locator('#country-view')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('#country-name')).toHaveText('Azerbaijan');
  await expect(page.locator('#btn-pack-download')).toBeVisible();

  // 3. Start download and assert progress + completion.
  await page.click('#btn-pack-download');
  await expect(page.locator('#country-progress-wrap')).toBeVisible({ timeout: 5000 });

  await page.waitForFunction(
    () => window.__debug.getOverlayState().azeFeatureState?.status === 'downloaded',
    null,
    { timeout: 25000 }
  );
  await page.waitForTimeout(400);

  // Verify overlay cleared for Azerbaijan (status === 'downloaded') and capture screenshot.
  await expect(page.locator('#btn-pack-delete')).toBeVisible();
  await page.screenshot({ path: resolve(OUT_DIR, 'phase4-world-after.png') });

  // 4. Reload while ONLINE so Vite serves index.html, and verify OPFS pack persists.
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(
    () => {
      const st = window.__debug?.getState?.();
      const ov = window.__debug?.getOverlayState?.();
      return (
        st &&
        st.installedPacks?.some((p) => p.id === 'AZE' && p.state === 'completed') &&
        ov?.styleSourceKeys?.length > 0
      );
    },
    null,
    { timeout: 15000 }
  );

  // 5. Switch browser context offline and verify OPFS basemap + ATM list in Baku!
  await context.setOffline(true);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.__debug.zoomToWorld(49.8516, 40.3777, 12);
    window.__debug.setRadius(5);
    window.__debug.setTestLocation(40.3777, 49.8516);
  });

  await page.waitForFunction(
    () => {
      const ov = window.__debug.getOverlayState();
      const st = window.__debug.getState();
      return (
        st.connection === 'offline' &&
        ov.styleSourceKeys.includes('pack-AZE') &&
        document.querySelectorAll('#atm-list li').length > 0
      );
    },
    null,
    { timeout: 15000 }
  );
  await page.waitForTimeout(600);

  const badgeText = await page.locator('#connection-badge').innerText();
  const atmCount = await page.locator('#atm-list li').count();
  const styleSources = await page.evaluate(() => window.__debug.getOverlayState().styleSourceKeys);

  await page.screenshot({ path: resolve(OUT_DIR, 'phase4-offline-baku.png') });

  expect(pageErrors).toEqual([]);
  expect(badgeText).toContain('Offline');
  expect(badgeText).toContain('Azerbaijan');
  expect(styleSources).toContain('pack-AZE');
  expect(atmCount).toBeGreaterThan(0);

  // Restore online and clean up TEST pack so dev environment stays clean.
  await context.setOffline(false);
  await page.evaluate(async () => {
    window.dispatchEvent(new Event('online'));
    await window.__debug.packManager.removePack('AZE');
  });
});
