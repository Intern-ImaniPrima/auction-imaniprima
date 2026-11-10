const { isAdmin } = require('../authorization');

it.each([
  [['ADMIN'], true],
  [['BUYER'], false],
  [['VENDOR'], false],
  [['BUYER', 'ADMIN'], true],
  [[], false],
  [['admin'], false]
])('preserves exact role checks for %j', (roles, expected) => {
  expect(isAdmin({ userId: 'synthetic', roles })).toBe(expected);
});

it('keeps the legacy asset export compatible', () => {
  expect(require('../../modules/assets/asset.service').isAdmin).toBe(isAdmin);
});
