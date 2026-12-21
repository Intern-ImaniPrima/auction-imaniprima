const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { createGateway, COOKIE, clientAddress } = require('../handover/public-gateway');
const origin = 'https://qa.example.test';
const password = 'test-only-gate-passphrase-for-isolated-tests';
const basic = 'Basic ' + Buffer.from('qa:' + password).toString('base64');
let directory, gateway;
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'handover-gate-'));
  fs.writeFileSync(path.join(directory, 'index.html'), '<main>Isolated QA</main>');
  gateway = createGateway({
    publicOrigin: origin,
    backendPort: 4417,
    dist: directory,
    username: 'qa',
    password
  });
});
afterEach(() => {
  gateway.closeAllConnections();
  if (gateway.listening) gateway.close();
  fs.rmSync(directory, { recursive: true, force: true });
});
const get = (url = '/auth') =>
  request(gateway).get(url).set('Host', 'qa.example.test').set('X-Forwarded-Proto', 'https');
it('keeps application and files behind a gate distinct from application authentication', async () => {
  const denied = await get();
  expect(denied.status).toBe(401);
  expect(denied.text).not.toContain('Isolated QA');
  const allowed = await get().set('Authorization', basic);
  expect(allowed.status).toBe(200);
  const signed = allowed.headers['set-cookie'].find((v) => v.startsWith(COOKIE + '='));
  expect(signed).toMatch(/Secure/);
  expect(signed).toMatch(/HttpOnly/);
  expect(signed).toMatch(/SameSite=Strict/);
  expect((await get().set('Cookie', signed.split(';')[0])).status).toBe(200);
});
it.each([
  [],
  ['session=first; Path=/; HttpOnly; Secure'],
  ['session=first; Path=/; HttpOnly; Secure', 'refresh=second; Expires=Wed, 01 Jan 2031 00:00:00 GMT; Path=/']
])(
  'preserves whole gateway and upstream cookies on the first API request: %j',
  async (...upstreamCookies) => {
    const http = require('node:http');
    const received = [];
    const upstream = http.createServer((req, res) => {
      received.push({ authorization: req.headers.authorization, cookie: req.headers.cookie });
      if (upstreamCookies.length) res.setHeader('Set-Cookie', upstreamCookies);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    try {
      gateway = createGateway({
        publicOrigin: origin,
        backendPort: upstream.address().port,
        dist: directory,
        username: 'qa',
        password
      });
      const first = await get('/api/v1/cookie-check').set('Authorization', basic);
      expect(first.status).toBe(200);
      expect(first.headers['set-cookie']).toHaveLength(upstreamCookies.length + 1);
      const [signed, ...forwarded] = first.headers['set-cookie'];
      expect(signed.startsWith(COOKIE + '=')).toBe(true);
      expect(signed.slice(COOKIE.length + 1)).toMatch(/^\d{13}\.[a-f0-9]{64};/);
      expect(signed).toMatch(/HttpOnly; Secure; SameSite=Strict/);
      expect(forwarded).toEqual(upstreamCookies);
      expect(received[0].authorization).toBeUndefined();
      const next = await get('/api/v1/cookie-check').set('Cookie', signed.split(';')[0]);
      expect(next.status).toBe(200);
      expect(received[1].cookie || '').not.toContain(COOKIE);
    } finally {
      upstream.closeAllConnections();
      await new Promise((resolve) => upstream.close(resolve));
    }
  }
);
it('rejects foreign host, cross-origin requests and insecure forwarded transport', async () => {
  expect((await get().set('Host', 'other.example.test').set('Authorization', basic)).status).toBe(421);
  expect((await get().set('Origin', 'https://other.example.test').set('Authorization', basic)).status).toBe(
    403
  );
  expect((await get().set('X-Forwarded-Proto', 'http').set('Authorization', basic)).status).toBe(426);
});
it('does not accept application bearer auth as gateway auth or serve private files after gate login', async () => {
  expect((await get().set('Authorization', 'Bearer test-only')).status).toBe(401);
  expect((await get('/.env').set('Authorization', basic)).status).toBe(404);
  expect((await get().set('Cookie', COOKIE + '=invalid')).status).toBe(401);
});
it('only permits an explicitly configured loopback HTTPS upstream for isolated UAT', () => {
  for (const upstreamOrigin of [
    'https://other.example.test',
    'http://127.0.0.1:4417',
    'https://127.0.0.1:4418'
  ])
    expect(() =>
      createGateway({
        publicOrigin: origin,
        upstreamOrigin,
        backendPort: 4417,
        dist: directory,
        username: 'qa',
        password
      })
    ).toThrow('exact loopback');
});
it('validates the external origin before mapping trusted proxy headers to the loopback service', async () => {
  const http = require('node:http');
  const upstream = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.end(
      JSON.stringify({
        origin: req.headers.origin,
        host: req.headers.host,
        proto: req.headers['x-forwarded-proto'],
        ip: req.headers['x-forwarded-for']
      })
    );
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  try {
    const port = upstream.address().port;
    const internal = `https://127.0.0.1:${port}`;
    gateway = createGateway({
      publicOrigin: origin,
      upstreamOrigin: internal,
      backendPort: port,
      dist: directory,
      username: 'qa',
      password
    });
    const result = await get('/api/v1/test')
      .set('Origin', origin)
      .set('X-Forwarded-For', '203.0.113.50')
      .set('Authorization', basic);
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ origin: internal, host: `127.0.0.1:${port}`, proto: 'https' });
    expect(result.body.ip).not.toBe('203.0.113.50');
    expect(result.headers['access-control-allow-origin']).toBe(origin);
    expect(
      (await get('/api/v1/test').set('Origin', 'https://other.example.test').set('Authorization', basic))
        .status
    ).toBe(403);
  } finally {
    await new Promise((resolve) => upstream.close(resolve));
  }
});

it('only trusts a single valid Cloudflare IP on an explicitly trusted loopback connection', () => {
  const req = (peer, ip) => ({ socket: { remoteAddress: peer }, headers: { 'cf-connecting-ip': ip } });
  expect(clientAddress(req('127.0.0.1', '203.0.113.12'), 'socket')).toBe('127.0.0.1');
  expect(clientAddress(req('203.0.113.99', '203.0.113.12'), 'cloudflare-loopback')).toBe('203.0.113.99');
  for (const ip of [
    undefined,
    '',
    'not-an-ip',
    '203.0.113.1, 203.0.113.2',
    '203.0.113.1:80',
    ['203.0.113.1']
  ]) {
    expect(clientAddress(req('127.0.0.1', ip), 'cloudflare-loopback')).toBe('127.0.0.1');
  }
  expect(clientAddress(req('::1', '2001:db8::1'), 'cloudflare-loopback')).toBe('2001:db8::1');
  expect(clientAddress(req('::ffff:127.0.0.1', '203.0.113.12'), 'cloudflare-loopback')).toBe('203.0.113.12');
});

it('gives different trusted tunnel visitors separate budgets without accepting forged X-Forwarded-For', async () => {
  const express = require('express');
  const { createRateLimiter } = require('../../src/middlewares/rate-limit.middleware');
  const app = express();
  app.set('trust proxy', 1);
  app.use(createRateLimiter({ windowMs: 60_000, limit: 1, message: 'Test limit' }));
  app.post('/api/v1/auth/login', (req, res) => res.json({ ip: req.ip }));
  const upstream = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => upstream.once('listening', resolve));
  try {
    gateway = createGateway({
      publicOrigin: origin,
      backendPort: upstream.address().port,
      dist: directory,
      username: 'qa',
      password,
      clientIpSource: 'cloudflare-loopback'
    });
    const send = (ip, forged) =>
      request(gateway)
        .post('/api/v1/auth/login')
        .set('Host', 'qa.example.test')
        .set('X-Forwarded-Proto', 'https')
        .set('CF-Connecting-IP', ip)
        .set('X-Forwarded-For', forged)
        .set('Authorization', basic);
    const first = await send('203.0.113.10', '192.0.2.1');
    const other = await send('203.0.113.20', '192.0.2.1');
    const limited = await send('203.0.113.10', '192.0.2.222');
    expect([first.status, other.status, limited.status]).toEqual([200, 200, 429]);
    expect(first.body.ip).toBe('203.0.113.10');
    expect(other.body.ip).toBe('203.0.113.20');
    expect(limited.headers['retry-after']).toBeDefined();
  } finally {
    upstream.closeAllConnections();
    await new Promise((resolve) => upstream.close(resolve));
  }
});
