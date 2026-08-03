const prisma = require('../config/prisma');
const HttpError = require('../utils/http-error');
const { serializeUser, userWithRolesInclude } = require('../modules/auth/auth.serializer');
const { verifyAccessToken } = require('../modules/auth/token.service');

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

async function authenticate(req, res, next) {
  try {
    const token = getBearerToken(req);

    if (!token) {
      throw new HttpError(401, 'Access token is required');
    }

    const payload = verifyAccessToken(token);
    const user = await prisma.user.findUnique({
      where: {
        id: payload.sub
      },
      include: userWithRolesInclude
    });

    if (!user) {
      throw new HttpError(401, 'Invalid access token');
    }

    if (user.status !== 'ACTIVE') {
      throw new HttpError(403, 'User account is not active');
    }

    req.user = serializeUser(user);
    req.auth = {
      userId: user.id,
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

authenticate.contractAuthentication = 'BEARER';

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
  authorizeRoles
};
