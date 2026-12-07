// Capacitor native bridge: uses @capacitor/geolocation, @capacitor/status-bar,
// and @capacitor/splash-screen on Android/iOS, falling back cleanly to Web APIs in browsers.
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { THEME_META_COLORS } from './i18n.js';
import { requestPositionWithFallback } from './mobileHelpers.js';

export function isNativePlatform() {
  return Capacitor.isNativePlatform();
}

function normalizeNativeGeoError(err) {
  const msg = String(err?.message || '');
  const e = err instanceof Error ? err : new Error(msg || 'Geolocation failed');
  if (typeof e.code === 'number') return e;
  if (/denied|permission/i.test(msg)) e.code = 1;
  else if (/timeout|timed out/i.test(msg)) e.code = 3;
  else e.code = 2;
  return e;
}

export async function requestPlatformPosition() {
  if (!Capacitor.isNativePlatform()) {
    return requestPositionWithFallback(navigator.geolocation);
  }

  let perm = await Geolocation.checkPermissions();
  if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
    perm = await Geolocation.requestPermissions();
  }
  if (perm.location !== 'granted' && perm.coarseLocation !== 'granted') {
    const deniedErr = new Error('Location permission denied');
    deniedErr.code = 1;
    throw deniedErr;
  }

  try {
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 7000,
    });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch (err) {
    const norm = normalizeNativeGeoError(err);
    if (norm.code === 1) throw norm;
    try {
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: false,
        maximumAge: 60000,
        timeout: 10000,
      });
      return { lat: pos.coords.latitude, lng: pos.coords.longitude };
    } catch (fallbackErr) {
      throw normalizeNativeGeoError(fallbackErr);
    }
  }
}

export async function syncNativeStatusBar(theme) {
  if (!Capacitor.isNativePlatform()) return;
  const color = THEME_META_COLORS[theme] || '#0F1E36';
  await StatusBar.setOverlaysWebView({ overlay: false }).catch(() => {});
  await StatusBar.setBackgroundColor({ color }).catch(() => {});
  await StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
}

export async function hideNativeSplash() {
  if (!Capacitor.isNativePlatform()) return;
  await SplashScreen.hide({ fadeOutDuration: 250 }).catch(() => {});
}
