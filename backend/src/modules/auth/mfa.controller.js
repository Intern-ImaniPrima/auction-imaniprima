const mfa = require('./mfa.service');
const { successResponse } = require('../../utils/api-response');

function mutation(operation, message) {
  return async (req, res, next) => {
    try {
      const data = await operation(req.user.id, req.auth.sessionId, req.body);
      return successResponse(res, { message, data });
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  status: async (req, res, next) => {
    try {
      return successResponse(res, { data: await mfa.status(req.user.id) });
    } catch (error) {
      return next(error);
    }
  },
  setup: mutation(mfa.startSetup, 'Authenticator setup started'),
  confirm: mutation(mfa.confirmSetup, 'Multi-factor authentication enabled'),
  disable: mutation(mfa.disable, 'Multi-factor authentication disabled'),
  recoveryCodes: mutation(mfa.regenerateRecoveryCodes, 'Recovery codes regenerated')
};
