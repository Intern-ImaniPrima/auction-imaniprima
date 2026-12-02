const request = require('supertest');
jest.mock('../auth.service', () => ({
  login: jest.fn(),
  register: jest.fn(),
  refresh: jest.fn(),
  logout: jest.fn(),
  resumeBrowserSession: jest.fn()
}));
const app = require('../../../app');
const env = require('../../../config/env');
const auth = require('../auth.service');
const { cookieOptions, hintCookieOptions } = require('../browser-session');
const HttpError = require('../../../utils/http-error');
const origin = new URL(env.frontendBaseUrl).origin;
const browser = (path) =>
  request(app).post(`/api/v1/auth/${path}`).set('Origin', origin).set('X-Session-Transport', 'cookie');
const data = () => ({
  user: { id: 'browser-user', roles: ['BUYER'] },
  tokens: {
    accessToken: 'access-fixture',
    refreshToken: 'refresh-fixture',
    tokenType: 'Bearer',
    expiresIn: { accessToken: '15m', refreshToken: new Date(Date.now() + 60000).toISOString() }
  }
});

describe('Browser session transport boundaries', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    for (const name of ['login', 'register', 'refresh', 'resumeBrowserSession'])
      auth[name].mockResolvedValue(data());
    auth.logout.mockResolvedValue({ revoked: true });
  });
  it('issues HttpOnly host-only Strict cookies without exposing refresh tokens in JSON', async () => {
    const response = await browser('login')
      .send({ email: 'browser@example.test', password: 'test-password' })
      .expect(200);
    expect(response.body.data.tokens.refreshToken).toBeUndefined();
    expect(response.body.data.tokens.accessToken).toBe('access-fixture');
    const cookie = response.headers['set-cookie'][0];
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain=');
    const hintCookie = response.headers['set-cookie'][1];
    expect(hintCookie).toContain(`${hintCookieOptions().name}=1`);
    expect(hintCookie).not.toContain('HttpOnly');
    expect(hintCookie).toContain('SameSite=Strict');
  });
  it('sets Secure and the __Host prefix for HTTPS deployments', () => {
    const previous = env.frontendBaseUrl;
    try {
      env.frontendBaseUrl = 'https://market.example.test';
      expect(cookieOptions()).toEqual({
        name: '__Host-auction_refresh',
        options: {
          httpOnly: true,
          secure: true,
          sameSite: 'strict',
          path: '/'
        }
      });
    } finally {
      env.frontendBaseUrl = previous;
    }
  });
  it('uses the same cookie transport when registering a browser account', async () => {
    const response = await browser('register')
      .send({
        name: 'Browser registration',
        email: 'new@example.test',
        password: 'secure-password-123',
        role: 'BUYER'
      })
      .expect(201);
    expect(response.body.data.tokens.refreshToken).toBeUndefined();
    expect(response.headers['set-cookie'][0]).toContain('HttpOnly');
  });
  it('keeps non-browser token clients compatible without setting a cookie', async () => {
    const response = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'browser@example.test', password: 'test-password' })
      .expect(200);
    expect(response.body.data.tokens.refreshToken).toBe('refresh-fixture');
    expect(response.headers['set-cookie']).toBeUndefined();
  });
  it('does not issue a cookie before the MFA challenge is completed', async () => {
    auth.login.mockResolvedValue({ mfaRequired: true });
    const response = await browser('login')
      .send({ email: 'browser@example.test', password: 'test-password' })
      .expect(200);
    expect(response.headers['set-cookie']).toBeUndefined();
  });
  it.each(['refresh', 'logout', 'session'])('rejects JS body tokens on browser %s', async (path) => {
    await browser(path)
      .set('Cookie', `${cookieOptions().name}=refresh-fixture`)
      .send({ refreshToken: 'injected' })
      .expect(400);
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.logout).not.toHaveBeenCalled();
    expect(auth.resumeBrowserSession).not.toHaveBeenCalled();
  });
  it.each(['refresh', 'session'])('returns 401 for missing cookies on %s', async (path) => {
    await browser(path).send({}).expect(401);
  });
  it('makes logout idempotent when the cookie is already absent', async () => {
    const response = await browser('logout').send({}).expect(200);
    expect(response.body.data.revoked).toBe(false);
    expect(response.headers['set-cookie'][0]).toContain('Expires=Thu, 01 Jan 1970');
    expect(auth.logout).not.toHaveBeenCalled();
  });
  it('restores sessions without returning or replacing the refresh cookie', async () => {
    const resumed = data();
    delete resumed.tokens.refreshToken;
    auth.resumeBrowserSession.mockResolvedValue(resumed);
    const response = await browser('session')
      .set('Cookie', `${cookieOptions().name}=refresh-fixture`)
      .send({})
      .expect(200);
    expect(auth.resumeBrowserSession).toHaveBeenCalledWith({ refreshToken: 'refresh-fixture' });
    expect(response.headers['set-cookie']).toBeUndefined();
  });
  it('rotates from the cookie rather than from Authorization', async () => {
    await browser('refresh')
      .set('Cookie', `${cookieOptions().name}=refresh-fixture`)
      .set('Authorization', 'Bearer unrelated')
      .send({})
      .expect(200);
    expect(auth.refresh).toHaveBeenCalledWith({ refreshToken: 'refresh-fixture' });
  });
  it('clears a rejected session but preserves cookies on transient failures', async () => {
    auth.resumeBrowserSession.mockRejectedValueOnce(new HttpError(401, 'Expired'));
    const rejected = await browser('session')
      .set('Cookie', `${cookieOptions().name}=bad`)
      .send({})
      .expect(401);
    expect(rejected.headers['set-cookie'][0]).toContain('Expires=Thu, 01 Jan 1970');
    auth.resumeBrowserSession.mockRejectedValueOnce(new HttpError(503, 'Temporary'));
    const temporary = await browser('session')
      .set('Cookie', `${cookieOptions().name}=good`)
      .send({})
      .expect(503);
    expect(temporary.headers['set-cookie']).toBeUndefined();
  });
  it.each([
    { Origin: origin },
    { 'X-Session-Transport': 'cookie' },
    { Origin: 'null', 'X-Session-Transport': 'cookie' },
    { Origin: 'https://attacker.example.test', 'X-Session-Transport': 'cookie' },
    { Origin: origin, 'X-Session-Transport': 'cookie', 'Sec-Fetch-Site': 'cross-site' }
  ])('rejects incomplete or untrusted browser metadata %j', async (headers) => {
    await request(app)
      .post('/api/v1/auth/login')
      .set(headers)
      .send({ email: 'browser@example.test', password: 'test-password' })
      .expect(403);
    expect(auth.login).not.toHaveBeenCalled();
  });
  it('rejects simple HTML form content types', async () => {
    await browser('login')
      .type('form')
      .send({ email: 'browser@example.test', password: 'test-password' })
      .expect(403);
    expect(auth.login).not.toHaveBeenCalled();
  });
  it('permits credentialed CORS only for the explicit origin', async () => {
    const response = await request(app)
      .options('/api/v1/auth/session')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'x-session-transport,content-type')
      .expect(204);
    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });
});
