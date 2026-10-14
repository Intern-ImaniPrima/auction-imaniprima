const HttpError = require('../utils/http-error');
const { authenticateAccessToken } = require('../modules/auth/auth-session.service');

function getBearerToken(req) {
  const authorization = req.get('authorization');

  if (!authorization) {
    return null;
  }

  const [scheme, token] = authorization.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return null;
  }

  return token;
}

async function authenticateRequest(req, res, next, allowEnrollment) {
  try {
    const token = getBearerToken(req);

    if (!token) {
      throw new HttpError(401, 'Access token is required');
    }

    const { user, sessionId } = await authenticateAccessToken(token, { allowEnrollment });
    req.user = user;
    req.auth = {
      userId: user.id,
      sessionId,
      roles: req.user.roles
    };

    return next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return next(new HttpError(401, 'Invalid or expired access token'));
    }

    return next(error);
  }
}

const authenticate = (req, res, next) => authenticateRequest(req, res, next, false);
const authenticateMfaEnrollment = (req, res, next) => authenticateRequest(req, res, next, true);

authenticate.contractAuthentication = 'BEARER';
authenticateMfaEnrollment.contractAuthentication = 'BEARER';

function authorizeRoles(...allowedRoles) {
  const middleware = (req, res, next) => {
    if (!req.auth) {
      return next(new HttpError(401, 'Authentication is required'));
    }

    const hasAllowedRole = req.auth.roles.some((role) => allowedRoles.includes(role));

    if (!hasAllowedRole) {
      return next(new HttpError(403, 'Insufficient role permission'));
    }

    return next();
  };

  middleware.contractRoles = Object.freeze([...allowedRoles]);
  return middleware;
}

module.exports = {
  authenticate,
  authenticateMfaEnrollment,
  authorizeRoles
};
