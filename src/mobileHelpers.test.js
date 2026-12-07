import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyGeolocationError,
  debounce,
  requestPositionWithFallback,
} from './mobileHelpers.js';

describe('classifyGeolocationError', () => {
  it('returns the exact required English message for insecure, denied, unavailable, and timeout', () => {
    expect(classifyGeolocationError({ code: 1 }, false, 'en')).toBe(
      'GPS requires HTTPS or localhost'
    );
    expect(classifyGeolocationError({ code: 1 }, true, 'en')).toBe(
      'Location permission denied in browser settings'
    );
    expect(classifyGeolocationError({ code: 2 }, true, 'en')).toBe(
      'Location unavailable (check Windows/OS Location settings)'
    );
    expect(classifyGeolocationError({ code: 3 }, true, 'en')).toBe(
      'Location request timed out — try again or use Set location'
    );
  });

  it('returns translated GPS messages in az and ru', () => {
    expect(classifyGeolocationError({ code: 1 }, true, 'az')).toContain('rədd edilib');
    expect(classifyGeolocationError({ code: 3 }, true, 'ru')).toContain('Время ожидания');
  });
});

describe('requestPositionWithFallback', () => {
  it('retries with enableHighAccuracy: false + maximumAge: 60000 after TIMEOUT or POSITION_UNAVAILABLE', async () => {
    const calls = [];
    const mockGeo = {
      getCurrentPosition(ok, err, opts) {
        calls.push(opts);
        if (calls.length === 1) {
          err({ code: 3, message: 'Timeout' });
        } else {
          ok({ coords: { latitude: 40.3777, longitude: 49.8516 } });
        }
      },
    };

    const pos = await requestPositionWithFallback(mockGeo);
    expect(pos).toEqual({ lat: 40.3777, lng: 49.8516 });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({ enableHighAccuracy: true, timeout: 7000 });
    expect(calls[1]).toEqual({ enableHighAccuracy: false, maximumAge: 60000, timeout: 10000 });
  });

  it('does not retry on PERMISSION_DENIED (code 1)', async () => {
    const calls = [];
    const mockGeo = {
      getCurrentPosition(_ok, err, opts) {
        calls.push(opts);
        err({ code: 1, message: 'Denied' });
      },
    };

    await expect(requestPositionWithFallback(mockGeo)).rejects.toMatchObject({ code: 1 });
    expect(calls).toHaveLength(1);
  });
});

describe('debounce', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('batches rapid calls and cancels pending work when requested', () => {
    vi.useFakeTimers();
    const spy = vi.fn();
    const fn = debounce(spy, 150);

    fn('a');
    fn('b');
    fn('c');
    expect(spy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(150);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('c');

    fn('d');
    fn.cancel();
    vi.advanceTimersByTime(200);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
