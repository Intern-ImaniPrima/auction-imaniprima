const { randomUUID } = require('node:crypto');
const { simulatedPosition } = require('../simulated-position');
const v = require('../tracking.validation');

const unit = {
  source: 'SIMULATED',
  routeCoordinates: [
    [106.8, -6.1],
    [106.9, -6.1]
  ],
  durationSeconds: 100,
  startedAt: new Date('2026-10-30T00:00:00Z'),
  pausedAt: null
};
const at = (seconds) => new Date(+unit.startedAt + seconds * 1000);

describe('explicitly simulated movement', () => {
  it('moves along the route and returns without a timer or accumulated drift', () => {
    const start = simulatedPosition(unit, at(0));
    const middle = simulatedPosition(unit, at(50));
    const end = simulatedPosition(unit, at(100));
    expect(start.position.longitude).toBeCloseTo(106.8, 6);
    expect(middle.position.longitude).toBeCloseTo(106.85, 5);
    expect(end.position.longitude).toBeCloseTo(106.9, 6);
    expect(simulatedPosition(unit, at(150)).position.longitude).toBeCloseTo(middle.position.longitude, 8);
    expect(simulatedPosition(unit, at(200)).position.longitude).toBeCloseTo(106.8, 6);
    expect(start).toMatchObject({ source: 'SIMULATED', isLiveGps: false, precision: 'EXACT_SIMULATION' });
    expect(start).not.toHaveProperty('receivedAt');
  });
  it('freezes both the position and generation timestamp when paused', () => {
    const paused = { ...unit, pausedAt: at(25) };
    expect(simulatedPosition(paused, at(1000))).toEqual(simulatedPosition(paused, at(1500)));
    expect(simulatedPosition(paused, at(1000))).toMatchObject({
      simulationState: 'PAUSED',
      position: { generatedAt: at(25) }
    });
  });
  it('coarsens catalog frames and refuses to impersonate GPS or AIS', () => {
    const coarse = simulatedPosition(unit, at(33), true);
    expect(coarse).toMatchObject({ precision: 'APPROXIMATE_SIMULATION', gridDegrees: 0.02 });
    expect(coarse.position.longitude * 50).toBeCloseTo(Math.round(coarse.position.longitude * 50), 8);
    expect(coarse.position.latitude * 50).toBeCloseTo(Math.round(coarse.position.latitude * 50), 8);
    expect(() => simulatedPosition({ ...unit, source: 'GPS' })).toThrow(TypeError);
  });
});

describe('tracking request boundaries', () => {
  const payload = { assetId: randomUUID(), label: 'Demo 01', routeCoordinates: unit.routeCoordinates };
  it('requires bounded real coordinates and a nonzero, bounded route', () => {
    expect(v.createTrackingUnit.parse(payload)).toMatchObject({
      durationSeconds: 300,
      catalogVisible: false
    });
    for (const routeCoordinates of [
      [
        [181, 0],
        [180, 0]
      ],
      [
        [1, 1],
        [1, 1]
      ],
      [
        [0, 0],
        [90, 0]
      ],
      Array(101).fill([1, 1])
    ]) {
      expect(v.createTrackingUnit.safeParse({ ...payload, routeCoordinates }).success).toBe(false);
    }
  });
  it('rejects source spoofing, unbounded periods, unknown fields and partial targets', () => {
    for (const extra of [
      { source: 'GPS' },
      { durationSeconds: 59 },
      { durationSeconds: 86401 },
      { ownerId: randomUUID() }
    ]) {
      expect(v.createTrackingUnit.safeParse({ ...payload, ...extra }).success).toBe(false);
    }
    expect(v.assignTrackingUnit.safeParse({ targetType: 'RENTAL_ORDER', targetId: null }).success).toBe(
      false
    );
    expect(v.assignTrackingUnit.parse({ targetType: null, targetId: null })).toEqual({
      targetType: null,
      targetId: null
    });
    expect(v.updateTrackingUnit.safeParse({}).success).toBe(false);
    expect(v.trackingPageQuery.safeParse({ limit: 51 }).success).toBe(false);
  });
});
