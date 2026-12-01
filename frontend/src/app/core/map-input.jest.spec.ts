import { describe, expect, it } from '@jest/globals';
import { MapClickGuard } from './map-click-guard';
import { osmSearchQuery, parseMapInput } from './map-input';

describe('map input', () => {
  it('reads coordinate pairs and selected Google Maps point URLs, not camera centres', () => {
    expect(parseMapInput('-6.2, 106.8')).toEqual({ latitude: -6.2, longitude: 106.8 });
    expect(parseMapInput('https://www.google.com/maps/search/?api=1&query=-6.2,106.8')).toEqual({
      latitude: -6.2,
      longitude: 106.8,
    });
    expect(parseMapInput('https://www.google.com/maps/place/test/data=!3d-6.2!4d106.8')).toEqual({
      latitude: -6.2,
      longitude: 106.8,
    });
    expect(parseMapInput('https://www.google.com/maps/@-6.2,106.8,12z')).toBeNull();
    expect(parseMapInput('https://evil.example/maps?q=-6.2,106.8')).toBeNull();
    expect(parseMapInput('https://maps.app.goo.gl/abc')).toBeNull();
    expect(parseMapInput('91,106')).toBeNull();
  });
  it('accepts clicks but suppresses pans, pinch gestures and cancelled gestures', () => {
    const guard = new MapClickGuard();
    guard.down(1, 50, 50);
    guard.move(52, 52);
    guard.up(1);
    expect(guard.allows()).toBe(true);
    guard.down(1, 50, 50);
    guard.move(75, 55);
    guard.up(1);
    expect(guard.allows()).toBe(false);
    guard.down(1, 50, 50);
    guard.down(2, 50, 50);
    guard.up(1);
    guard.up(2);
    expect(guard.allows()).toBe(false);
    guard.down(1, 50, 50);
    guard.cancel();
    expect(guard.allows()).toBe(false);
    guard.down(1, 50, 50);
    guard.up(1);
    expect(guard.allows()).toBe(true);
  });
  it('reads explicit OSM marker links, not camera-only or foreign links', () => {
    expect(
      parseMapInput('https://www.openstreetmap.org/?mlat=-6.1754&mlon=106.8272#map=18/-6/106'),
    ).toEqual({ latitude: -6.1754, longitude: 106.8272 });
    expect(parseMapInput('https://www.openstreetmap.org/#map=18/-6.1754/106.8272')).toBeNull();
    expect(parseMapInput('https://www.openstreetmap.org/?mlat=91&mlon=106')).toBeNull();
    expect(parseMapInput('https://evil.test/?mlat=-6&mlon=106')).toBeNull();
    expect(parseMapInput('https://user:pass@www.openstreetmap.org/?mlat=-6&mlon=106')).toBeNull();
    expect(osmSearchQuery('https://www.openstreetmap.org/search?query=Monas')).toBe('Monas');
    expect(osmSearchQuery('https://evil.test/search?query=Monas')).toBeNull();
  });
});
