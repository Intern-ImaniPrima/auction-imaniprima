import { describe, expect, it, jest } from '@jest/globals';
import { reportNavigationFailure } from './navigation-result';

describe('Navigation result feedback', () => {
  it('does not report a successful navigation', async () => {
    const failure = jest.fn();
    reportNavigationFailure(Promise.resolve(true), failure);
    await Promise.resolve();
    expect(failure).not.toHaveBeenCalled();
  });

  it('reports a cancelled navigation once', async () => {
    const failure = jest.fn();
    reportNavigationFailure(Promise.resolve(false), failure);
    await Promise.resolve();
    expect(failure).toHaveBeenCalledTimes(1);
  });

  it('handles rejection without passing internal error details to the UI', async () => {
    const failure = jest.fn();
    reportNavigationFailure(Promise.reject(new Error('internal route details')), failure);
    await Promise.resolve();
    expect(failure).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalledWith();
  });
});
