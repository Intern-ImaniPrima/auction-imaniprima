const { authorizeRoles } = require('../auth.middleware');
const ROLES = require('../../constants/roles');

describe('Auth middleware', () => {
  it('allows users with an allowed role', () => {
    const req = {
      auth: {
        roles: [ROLES.ADMIN]
      }
    };
    const next = jest.fn();

    authorizeRoles(ROLES.ADMIN)(req, {}, next);

    expect(next).toHaveBeenCalledWith();
  });

  it('rejects users without an allowed role', () => {
    const req = {
      auth: {
        roles: [ROLES.BUYER]
      }
    };
    const next = jest.fn();

    authorizeRoles(ROLES.ADMIN)(req, {}, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 403,
        message: 'Insufficient role permission'
      })
    );
  });
});
