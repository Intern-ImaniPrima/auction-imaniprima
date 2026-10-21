import { describe, expect, it } from '@jest/globals';
import { authReturnUrl } from './auth-return-url';

describe('Authentication return destinations', () => {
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
