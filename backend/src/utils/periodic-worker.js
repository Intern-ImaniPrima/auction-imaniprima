const env = require('../config/env');
const logger = require('./logger');

/**
 * Wraps periodic background execution with an in-flight overlap guard, optional startup delay,
 * test-environment suppression and clean stop handling.
 */
function createPeriodicWorker({
  isEnabled,
  getIntervalMs,
  intervalConfigName = null,
  startupDelayMs = 0,
  run,
  errorEvent = null
}) {
  let intervalId = null;
  let startupTimeoutId = null;
  let running = false;

  async function runOnce() {
    if (running) {
      return;
    }

    running = true;
    try {
      await run();
    } catch (error) {
      if (error?.statusCode !== 409 && env.nodeEnv !== 'test' && errorEvent) {
        logger.error(errorEvent, {
          error: logger.serializeError(error)
        });
      }
    } finally {
      running = false;
    }
  }

  function stop() {
    if (startupTimeoutId) {
      clearTimeout(startupTimeoutId);
      startupTimeoutId = null;
    }

    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  function start() {
    if (!isEnabled() || env.nodeEnv === 'test' || intervalId) {
      return () => {};
    }

    const intervalMs = getIntervalMs();
    if (intervalConfigName && (!Number.isFinite(intervalMs) || intervalMs <= 0)) {
      throw new TypeError(`${intervalConfigName} must be a positive number`);
    }

    if (startupDelayMs > 0) {
      startupTimeoutId = setTimeout(() => {
        startupTimeoutId = null;
        void runOnce();
      }, startupDelayMs);
      startupTimeoutId.unref?.();
    }

    intervalId = setInterval(runOnce, intervalMs);
    intervalId.unref?.();

    return stop;
  }

  return {
    start,
    stop,
    runOnce
  };
}

module.exports = {
  createPeriodicWorker
};
