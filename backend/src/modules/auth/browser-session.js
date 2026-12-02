const cookie = require('cookie');
const env = require('../../config/env');
const { allowedOrigins } = require('../../config/security-policy');
const HttpError = require('../../utils/http-error');

function cookieOptions(config = env) {
  const secure =
    new URL(config.frontendBaseUrl).protocol === 'https:' ||
    (config.nodeEnv === 'production' && config.deploymentProfile === 'public');
  return {
    name: secure ? '__Host-auction_refresh' : 'auction_refresh_session',
    options: { httpOnly: true, secure, sameSite: 'strict', path: '/' }
  };
}

function hintCookieOptions(config = env) {
  const secure =
    new URL(config.frontendBaseUrl).protocol === 'https:' ||
    (config.nodeEnv === 'production' && config.deploymentProfile === 'public');
  return {
    name: secure ? '__Host-auction_session_hint' : 'auction_session_hint',
    options: { httpOnly: false, secure, sameSite: 'strict', path: '/' }
  };
}

function readBrowserRefreshToken(req, config = env) {
  const { name } = cookieOptions(config);
  return cookie.parse(req.headers?.cookie || '')[name] || null;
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
    req.browserRefreshToken = readBrowserRefreshToken(req);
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
  const hint = hintCookieOptions();
  const expires = new Date(data.tokens.expiresIn.refreshToken);
  res.cookie(name, data.tokens.refreshToken, {
    ...options,
    expires
  });
  res.cookie(hint.name, '1', {
    ...hint.options,
    expires
  });
  const tokens = { ...data.tokens };
  delete tokens.refreshToken;
  return { ...data, tokens };
}
function clearBrowserSession(res) {
  const { name, options } = cookieOptions();
  const hint = hintCookieOptions();
  res.clearCookie(name, options);
  res.clearCookie(hint.name, hint.options);
}

module.exports = {
  browserTransport,
  requireBrowserSession,
  setBrowserSession,
  clearBrowserSession,
  cookieOptions,
  hintCookieOptions,
  readBrowserRefreshToken
};
