jest.mock('../../config/env', () => ({ nodeEnv: 'production' }));
jest.mock('../logger', () => ({
  error: jest.fn(),
  serializeError: jest.fn((err) => ({ message: err?.message }))
}));

const env = require('../../config/env');
const { createPeriodicWorker } = require('../periodic-worker');

describe('createPeriodicWorker', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    env.nodeEnv = 'production';
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('skips scheduling when disabled or in test mode', () => {
    const run = jest.fn();
    const disabled = createPeriodicWorker({
      isEnabled: () => false,
      getIntervalMs: () => 1000,
      run
    });
    disabled.start();
    jest.advanceTimersByTime(5000);
    expect(run).not.toHaveBeenCalled();

    env.nodeEnv = 'test';
    const inTest = createPeriodicWorker({
      isEnabled: () => true,
      getIntervalMs: () => 1000,
      run
    });
    inTest.start();
    jest.advanceTimersByTime(5000);
    expect(run).not.toHaveBeenCalled();
  });

  it('guards against concurrent in-flight runs and clears timers on stop', async () => {
    let releaseRun;
    const run = jest.fn(
      () =>
        new Promise((resolve) => {
          releaseRun = resolve;
        })
    );
    const worker = createPeriodicWorker({
      isEnabled: () => true,
      getIntervalMs: () => 1000,
      startupDelayMs: 500,
      run
    });

    const stop = worker.start();
    jest.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(2000);
    expect(run).toHaveBeenCalledTimes(1);

    releaseRun();
    await Promise.resolve();
    jest.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(2);

    releaseRun();
    await Promise.resolve();
    stop();
    jest.advanceTimersByTime(5000);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
