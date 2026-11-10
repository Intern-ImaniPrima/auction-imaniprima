const { along } = require('@turf/along');
const { length } = require('@turf/length');

function simulatedPosition(unit, now = new Date(), approximate = false) {
  if (unit.source !== 'SIMULATED') throw new TypeError('Only labeled simulation is supported');
  const effectiveTime = unit.pausedAt || now;
  const line = { type: 'LineString', coordinates: unit.routeCoordinates };
  const phase = (Math.max(0, +effectiveTime - +unit.startedAt) / (unit.durationSeconds * 1000)) % 2;
  const fraction = phase <= 1 ? phase : 2 - phase;
  const [longitude, latitude] = along(line, length(line) * fraction).geometry.coordinates;
  const coarse = (value) => Math.round(value * 50) / 50;
  return {
    source: 'SIMULATED',
    isLiveGps: false,
    simulationState: unit.pausedAt ? 'PAUSED' : 'RUNNING',
    precision: approximate ? 'APPROXIMATE_SIMULATION' : 'EXACT_SIMULATION',
    position: {
      longitude: approximate ? coarse(longitude) : longitude,
      latitude: approximate ? coarse(latitude) : latitude,
      generatedAt: effectiveTime
    },
    ...(approximate ? { gridDegrees: 0.02 } : {})
  };
}

module.exports = { simulatedPosition };
