import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { DeviceLocation } from './device-location';

describe('device location lifecycle', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
  let success: PositionCallback;
  let failure: PositionErrorCallback;
  const clear = jest.fn();
  const watch = jest.fn((ok: PositionCallback, fail: PositionErrorCallback) => {
    success = ok;
    failure = fail;
    return 7;
  });
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { watchPosition: watch, clearWatch: clear },
    });
  });
  afterEach(() => {
    if (original) Object.defineProperty(navigator, 'geolocation', original);
    else Reflect.deleteProperty(navigator, 'geolocation');
  });
  it('only starts after explicit request, clears on stop and ignores late callbacks', () => {
    const location = new DeviceLocation();
    expect(watch).not.toHaveBeenCalled();
    location.start();
    location.start();
    expect(watch).toHaveBeenCalledTimes(1);
    const position = {
      coords: { latitude: -6.2, longitude: 106.8, accuracy: 15 },
      timestamp: 123,
    } as GeolocationPosition;
    success(position);
    expect(location.position()).toEqual({
      latitude: -6.2,
      longitude: 106.8,
      accuracy: 15,
      timestamp: 123,
    });
    location.stop();
    expect(clear).toHaveBeenCalledWith(7);
    expect(location.position()).toBeNull();
    success(position);
    expect(location.position()).toBeNull();
  });
  it('handles permission denial and cleans up on destroy', () => {
    const location = new DeviceLocation();
    location.start();
    failure({ code: 1 } as GeolocationPositionError);
    expect(location.active()).toBe(false);
    expect(location.error()).toContain('Izin lokasi ditolak');
    location.start();
    location.ngOnDestroy();
    expect(clear).toHaveBeenCalledTimes(2);
  });
});
