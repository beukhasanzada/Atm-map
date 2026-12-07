// Pure helpers for mobile UX: geolocation/secure-context error messaging,
// two-stage geolocation fallback, and debouncing.
import { t } from './i18n.js';

export function getGeolocationErrorKey(err, isSecureContext = true) {
  if (!isSecureContext) return 'gps_err_insecure';

  const code = err?.code;
  if (code === 1) return 'gps_err_denied';
  if (code === 2) return 'gps_err_unavailable';
  if (code === 3) return 'gps_err_timeout';

  return 'gps_err_unavailable';
}

export function classifyGeolocationError(err, isSecureContext = true, lang = 'en') {
  return t(lang, getGeolocationErrorKey(err, isSecureContext));
}

function getPosOnce(geolocation, options) {
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      (err) => reject(err),
      options
    );
  });
}

// First tries high-accuracy GPS (7s); on TIMEOUT (3) or POSITION_UNAVAILABLE (2),
// falls back automatically to cached/network location (enableHighAccuracy: false, maxAge: 60s, 10s).
export async function requestPositionWithFallback(geolocation) {
  if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
    const unsupportedErr = new Error('Geolocation not supported by this browser');
    unsupportedErr.code = 2;
    throw unsupportedErr;
  }

  try {
    return await getPosOnce(geolocation, { enableHighAccuracy: true, timeout: 7000 });
  } catch (err) {
    if (err?.code === 2 || err?.code === 3) {
      return await getPosOnce(geolocation, {
        enableHighAccuracy: false,
        maximumAge: 60000,
        timeout: 10000,
      });
    }
    throw err;
  }
}

export function debounce(fn, delayMs) {
  let timer = null;
  function wrapped(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, delayMs);
  }
  wrapped.cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}
