import { test, expect, devices } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT_DIR = resolve('tests/e2e/out');
const BAKU = { latitude: 40.3777, longitude: 49.8516 };

// WebKit is not installed locally; omit defaultBrowserType so both run on Chromium with phone specs.
const { defaultBrowserType: _omitWebkit, ...IPHONE_14_PROFILE } = devices['iPhone 14'];
const { defaultBrowserType: _omitChromium, ...PIXEL_7_PROFILE } = devices['Pixel 7'];

const MOBILE_DEVICES = [
  { key: 'pixel7', label: 'Pixel 7', prefix: 'swiss', config: PIXEL_7_PROFILE },
  { key: 'iphone14', label: 'iPhone 14', prefix: 'swiss-iphone14', config: IPHONE_14_PROFILE },
];

async function assertMobileLayoutIntegrity(page, label) {
  const audit = await page.evaluate(() => {
    const innerWidth = window.innerWidth;
    const scrollWidth = document.documentElement.scrollWidth;

    const smallButtons = [];
    for (const btn of document.querySelectorAll('button')) {
      const style = window.getComputedStyle(btn);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rect = btn.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.width < 43.5 || rect.height < 43.5) {
        smallButtons.push({
          id: btn.id || btn.className || btn.textContent?.trim(),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }

    return { innerWidth, scrollWidth, smallButtons };
  });

  expect(audit.scrollWidth, `${label}: horizontal overflow`).toBeLessThanOrEqual(audit.innerWidth);
  expect(audit.smallButtons, `${label}: buttons smaller than 44x44 px`).toEqual([]);
}

for (const dev of MOBILE_DEVICES) {
  test.describe(`Swiss Utility Mobile — ${dev.label}`, () => {
    test.use({
      ...dev.config,
      permissions: ['geolocation'],
      geolocation: BAKU,
    });

    test(`verifies controls (no +/- zoom, on-screen Set location), manifest, dock, filters, detail, and 44px targets on ${dev.label}`, async ({
      page,
    }) => {
      mkdirSync(OUT_DIR, { recursive: true });
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => Boolean(window.__debug) && document.querySelectorAll('.atm-card').length > 0,
        null,
        { timeout: 15000 }
      );
      await page.waitForTimeout(350);

      // 1. Viewport meta & Swiss Utility PWA manifest + icons
      const viewportContent = await page.locator('meta[name="viewport"]').getAttribute('content');
      expect(viewportContent).toContain('viewport-fit=cover');

      const manifestRes = await page.request.get('/manifest.webmanifest');
      expect(manifestRes.status()).toBe(200);
      const manifest = await manifestRes.json();
      expect(manifest.display).toBe('standalone');
      expect(manifest.theme_color).toBe('#0F1E36');
      expect(manifest.background_color).toBe('#F7F4EC');
      expect(manifest.icons.length).toBeGreaterThanOrEqual(4);
      for (const icon of manifest.icons) {
        const iconRes = await page.request.get(icon.src);
        expect(iconRes.status(), `icon ${icon.src}`).toBe(200);
      }

      // 2. Map controls: no zoom +/- buttons; Set location & My location visible >= 44px
      await expect(page.locator('#btn-zoom-in')).toHaveCount(0);
      await expect(page.locator('#btn-zoom-out')).toHaveCount(0);
      await expect(page.locator('#btn-set-test')).toBeVisible();
      await expect(page.locator('#btn-my-location')).toBeVisible();

      await expect(page.locator('#connection-badge')).toContainText('Online · Baku');
      await expect(page.locator('#bottom-dock')).toBeVisible();
      await assertMobileLayoutIntegrity(page, `${dev.key}-main`);
      await page.screenshot({ path: resolve(OUT_DIR, `${dev.prefix}-main.png`) });

      // 3. Filter Sheet (radius, 24/7, banks, Apply, Reset)
      await page.locator('#btn-open-filters').tap();
      await expect(page.locator('#filter-sheet')).toBeVisible({ timeout: 5000 });
      await assertMobileLayoutIntegrity(page, `${dev.key}-filters`);
      await page.screenshot({ path: resolve(OUT_DIR, `${dev.prefix}-filters.png`) });

      await page.locator('#toggle-24h').tap();
      await page.locator('#btn-apply-filters').tap();
      await expect(page.locator('#filter-sheet')).toBeHidden();
      await expect(page.locator('#filter-badge')).toHaveText('1');

      await page.locator('#btn-open-filters').tap();
      await page.locator('#btn-reset-filters').tap();
      await expect(page.locator('#filter-badge')).toBeHidden();

      // 4. Tap first ATM card body -> Detail Sheet
      await page.locator('.atm-card-main').first().tap();
      await expect(page.locator('#detail-view')).toBeVisible({ timeout: 5000 });
      await expect(page.locator('#detail-distance')).toContainText('·');
      await assertMobileLayoutIntegrity(page, `${dev.key}-detail`);
      await page.screenshot({ path: resolve(OUT_DIR, `${dev.prefix}-detail.png`) });
      await page.locator('#btn-close-detail').tap();

      // 5. Tap List button -> Full Vertical List Sheet
      await page.locator('#btn-open-list').tap();
      await expect(page.locator('#list-sheet')).toBeVisible({ timeout: 5000 });
      expect(await page.locator('#atm-list li').count()).toBeGreaterThan(0);
      await assertMobileLayoutIntegrity(page, `${dev.key}-list`);
      await page.locator('#btn-close-list').tap();

      expect(pageErrors).toEqual([]);
    });
  });
}

test.describe('Settings (Themes + AZ/RU/EN), Map Pin, GPS Denied & Edge Viewports', () => {
  test.use({
    ...PIXEL_7_PROFILE,
    permissions: ['geolocation'],
    geolocation: BAKU,
  });

  test('switches language (AZ/RU) and theme (night) with persistence & zero overflow', async ({
    page,
  }) => {
    mkdirSync(OUT_DIR, { recursive: true });
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__debug) && document.querySelectorAll('.atm-card').length > 0,
      null,
      { timeout: 15000 }
    );

    // Open Menu / Tools / Settings sheet
    await page.locator('#btn-toggle-debug').tap();
    await expect(page.locator('#debug-panel')).toBeVisible({ timeout: 5000 });

    // Switch language -> AZ
    await page.locator('[data-lang="az"]').tap();
    await expect(page.locator('html')).toHaveAttribute('lang', 'az');
    await expect(page.locator('[data-i18n="settings_title"]')).toHaveText('Ayarlar');
    await expect(page.locator('#btn-open-list')).toContainText('Siyahı');
    await expect(page.locator('.atm-card-route').first()).toHaveText('Marşrut');
    await expect(page.locator('.atm-card-metric').first()).toContainText('dəq');
    await assertMobileLayoutIntegrity(page, 'settings-az');
    await page.screenshot({ path: resolve(OUT_DIR, 'settings-az.png') });

    // Switch language -> RU
    await page.locator('[data-lang="ru"]').tap();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('[data-i18n="settings_title"]')).toHaveText('Настройки');
    await expect(page.locator('#btn-open-list')).toContainText('Список');
    await expect(page.locator('.atm-card-route').first()).toHaveText('Маршрут');
    await expect(page.locator('.atm-card-metric').first()).toContainText('мин');
    await assertMobileLayoutIntegrity(page, 'settings-ru');

    // Switch theme -> night (and back to EN for clean English comparison on theme-night.png or check both)
    await page.locator('[data-theme="night"]').tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
    await expect(page.locator('#meta-theme-color')).toHaveAttribute('content', '#0F1419');
    await assertMobileLayoutIntegrity(page, 'theme-night-menu');
    await page.locator('#btn-close-debug').tap();
    await page.waitForTimeout(150);
    await page.screenshot({ path: resolve(OUT_DIR, 'theme-night.png') });

    // Verify persistence in localStorage (`atm_map_prefs`) across reload
    const prefsStored = await page.evaluate(() => localStorage.getItem('atm_map_prefs'));
    expect(JSON.parse(prefsStored)).toEqual({ theme: 'night', lang: 'ru' });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__debug), null, { timeout: 15000 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

    // Verify offline panel still meets 16px search font size
    await page.locator('#btn-toggle-debug').tap();
    await page.locator('#btn-offline-maps').tap();
    const searchFontPx = await page
      .locator('#offline-search')
      .evaluate((el) => parseFloat(window.getComputedStyle(el).fontSize));
    expect(searchFontPx).toBeGreaterThanOrEqual(16);
    await page.locator('#btn-close-offline').tap();

    // Reset prefs to default so dev workspace remains clean
    await page.evaluate(() => localStorage.removeItem('atm_map_prefs'));
    expect(pageErrors).toEqual([]);
  });

  test('places 44x44 pin via on-screen Set location, returns to GPS via My location, and shows denied GPS toast', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__debug) && document.querySelectorAll('.atm-card').length > 0,
      null,
      { timeout: 15000 }
    );

    // 1. Place test pin directly from main-screen Set location button
    await page.locator('#btn-set-test').tap();
    await expect(page.locator('#tap-hint')).toBeVisible();
    const mapBox = await page.locator('#map').boundingBox();
    await page.touchscreen.tap(mapBox.x + mapBox.width * 0.45, mapBox.y + mapBox.height * 0.45);
    await expect(page.locator('.test-marker-pin')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#test-location-badge')).toBeVisible();

    const markerStyle = await page.locator('.test-marker-pin').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return {
        width: r.width,
        height: r.height,
        touchAction: window.getComputedStyle(el).touchAction,
      };
    });
    expect(markerStyle.width).toBeGreaterThanOrEqual(44);
    expect(markerStyle.height).toBeGreaterThanOrEqual(44);
    expect(markerStyle.touchAction).toBe('none');

    // 2. Tap My location -> switches back to real GPS mode
    await page.locator('#btn-my-location').tap();
    await page.waitForFunction(
      () => window.__debug.getState().referencePoint.mode === 'gps',
      null,
      { timeout: 5000 }
    );
    await expect(page.locator('#test-location-badge')).toBeHidden();

    // 3. Denied GPS shows toast + falls back cleanly
    await page.evaluate(() => {
      navigator.geolocation.getCurrentPosition = (_ok, err) => {
        err({ code: 1, message: 'User denied Geolocation' });
      };
    });
    await page.locator('#btn-toggle-debug').tap();
    await page.locator('#btn-use-gps').tap();
    await expect(page.locator('#gps-toast')).toBeVisible();
    await expect(page.locator('#gps-toast')).toContainText(
      'Location permission denied in browser settings'
    );
    const st = await page.evaluate(() => window.__debug.getState());
    expect(st.referencePoint.mode).toBe('test');
    expect(pageErrors).toEqual([]);
  });

  test('fits cleanly at 360x640 portrait and 844x390 landscape', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(
      () => Boolean(window.__debug) && document.querySelectorAll('.atm-card').length > 0,
      null,
      { timeout: 15000 }
    );
    await page.waitForTimeout(300);
    await assertMobileLayoutIntegrity(page, '360x640-portrait');

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(300);
    await assertMobileLayoutIntegrity(page, '844x390-landscape');
    await page.screenshot({ path: resolve(OUT_DIR, 'swiss-landscape.png') });
  });

  test('splash fades out cleanly and screens fit without overlap at 360x640, 360x800, 390x844, and 412x915', async ({
    page,
  }) => {
    const viewports = [
      { width: 360, height: 640, shot: 'fit-360x640.png' },
      { width: 360, height: 800, shot: 'fit-360x800.png' },
      { width: 390, height: 844, shot: null },
      { width: 412, height: 915, shot: null },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => {
          const splash = document.getElementById('app-splash');
          const splashGone =
            !splash || splash.hidden || window.getComputedStyle(splash).opacity === '0';
          return (
            Boolean(window.__debug) &&
            document.querySelectorAll('.atm-card').length > 0 &&
            splashGone
          );
        },
        null,
        { timeout: 15000 }
      );
      await page.waitForTimeout(350);

      await assertMobileLayoutIntegrity(page, `fit-${vp.width}x${vp.height}`);

      const layout = await page.evaluate(() => {
        const topBar = document.getElementById('top-bar').getBoundingClientRect();
        const mapControls = document.getElementById('map-controls').getBoundingClientRect();
        const attrib = document.querySelector('.maplibregl-ctrl-bottom-right').getBoundingClientRect();
        const bottomDock = document.getElementById('bottom-dock').getBoundingClientRect();
        return {
          topToControlsGap: mapControls.top - topBar.bottom,
          controlsToAttribGap: attrib.top - mapControls.bottom,
          attribToDockGap: bottomDock.top - attrib.bottom,
        };
      });

      expect(layout.topToControlsGap, `${vp.width}x${vp.height} top/controls gap`).toBeGreaterThanOrEqual(0);
      expect(layout.controlsToAttribGap, `${vp.width}x${vp.height} controls/attrib gap`).toBeGreaterThanOrEqual(0);
      expect(layout.attribToDockGap, `${vp.width}x${vp.height} attrib/dock gap`).toBeGreaterThanOrEqual(0);

      if (vp.shot) {
        await page.screenshot({ path: resolve(OUT_DIR, vp.shot) });
      }
    }
  });
});
