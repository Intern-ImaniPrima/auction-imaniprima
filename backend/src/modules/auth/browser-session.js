const cookie = require('cookie');
const env = require('../../config/env');
const { allowedOrigins } = require('../../config/security-policy');
const HttpError = require('../../utils/http-error');

function cookieOptions() {
  const secure =
    new URL(env.frontendBaseUrl).protocol === 'https:' ||
    (env.nodeEnv === 'production' && env.deploymentProfile === 'public');
  return {
    name: secure ? '__Host-auction_refresh' : 'auction_refresh_session',
    options: { httpOnly: true, secure, sameSite: 'strict', path: '/' }
  };
}

function browserTransport(req, res, next) {
  try {
    const transport = req.get('X-Session-Transport');
    const origin = req.get('Origin');
    if (!transport && !origin) {
      req.browserSession = false;
      return next();
    }
    if (
      transport !== 'cookie' ||
      !origin ||
      !allowedOrigins(env).has(origin) ||
      !req.is('application/json') ||
      req.get('Sec-Fetch-Site') === 'cross-site'
    ) {
      throw new HttpError(403, 'Browser session origin or transport is not allowed');
    }
    req.browserSession = true;
    const { name } = cookieOptions();
    req.browserRefreshToken = cookie.parse(req.headers.cookie || '')[name] || null;
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireBrowserSession(req, res, next) {
  if (!req.browserSession || !req.browserRefreshToken)
    return next(new HttpError(401, 'Browser session is not available'));
  return next();
}
requireBrowserSession.contractAuthentication = 'COOKIE';

function setBrowserSession(res, data) {
  const { name, options } = cookieOptions();
  res.cookie(name, data.tokens.refreshToken, {
    ...options,
    expires: new Date(data.tokens.expiresIn.refreshToken)
  });
  const tokens = { ...data.tokens };
  delete tokens.refreshToken;
  return { ...data, tokens };
}
function clearBrowserSession(res) {
  const { name, options } = cookieOptions();
  res.clearCookie(name, options);
}

module.exports = {
  browserTransport,
  requireBrowserSession,
  setBrowserSession,
  clearBrowserSession,
  cookieOptions
};
