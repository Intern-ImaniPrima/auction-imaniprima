import { afterEach, describe, expect, it, jest } from '@jest/globals';
import {
  authReturnUrl,
  rememberAuthReturnUrl,
  savedAuthReturnUrl,
  forgetAuthReturnUrl,
} from './auth-return-url';

describe('Authentication return destinations', () => {
  afterEach(() => {
    localStorage.clear();
    jest.restoreAllMocks();
  });
  it('keeps a safe continuation for only its own account and expires it', () => {
    jest.spyOn(Date, 'now').mockReturnValue(100);
    rememberAuthReturnUrl('buyer-a', '/rentals/123?start=2099-01-01');
    expect(savedAuthReturnUrl('buyer-a')).toBe('/rentals/123?start=2099-01-01');
    expect(savedAuthReturnUrl('buyer-b')).toBe('');
    jest.spyOn(Date, 'now').mockReturnValue(100 + 24 * 60 * 60 * 1000);
    expect(savedAuthReturnUrl('buyer-a')).toBe('');
  });
  it('never persists an external destination or a security token route', () => {
    rememberAuthReturnUrl('buyer-a', 'https://example.test');
    expect(savedAuthReturnUrl('buyer-a')).toBe('');
    rememberAuthReturnUrl('buyer-a', '/account/email-verification?token=private');
    expect(savedAuthReturnUrl('buyer-a')).toBe('');
    rememberAuthReturnUrl('buyer-a', '/rentals/123');
    forgetAuthReturnUrl('buyer-a');
    expect(savedAuthReturnUrl('buyer-a')).toBe('');
  });
  it.each(['/orders/123', '/rentals/123?start=2099-01-01#booking', '/buyer/requests'])(
    'preserves internal destination %s',
    (path) => {
      expect(authReturnUrl(path, '/rentals')).toBe(path);
    },
  );
  it.each([
    null,
    undefined,
    123,
    '',
    'https://example.test',
    '//example.test',
    '/\\example.test',
    '/orders\n',
    '/auth',
    '/auth?returnUrl=/orders',
    '/auth/reset',
  ])('rejects unsafe or recursive destination %s', (path) => {
    expect(authReturnUrl(path, '/rentals')).toBe('/rentals');
  });
});
