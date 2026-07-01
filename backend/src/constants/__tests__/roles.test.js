const ROLES = require('../roles');

describe('ROLES constants', () => {
  it('contains the base application roles', () => {
    expect(ROLES).toEqual({
      BUYER: 'BUYER',
      VENDOR: 'VENDOR',
      ADMIN: 'ADMIN'
    });
  });
});
