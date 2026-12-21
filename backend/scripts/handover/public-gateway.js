const crypto = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const express = require('express');
const cookie = require('cookie');

const COOKIE = '__Host-handover_qa_gate';
const SESSION_MS = 2 * 60 * 60 * 1000;
const MAX_BODY = 55 * 1024 * 1024;

function clientAddress(req, source) {
  const peer = req.socket.remoteAddress;
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer);
  const forwarded = req.headers['cf-connecting-ip'];
  // Only the loopback-only cloudflared listener may opt in to Cloudflare's edge header.
  // Arbitrary X-Forwarded-For values from visitors never select a limiter identity.
  return source === 'cloudflare-loopback' &&
    loopback &&
    typeof forwarded === 'string' &&
    !forwarded.includes('%') &&
    net.isIP(forwarded)
    ? forwarded
    : peer;
}

function digest(value) {
  return crypto.createHash('sha256').update(value).digest();
}

function createGateway({
  publicOrigin,
  upstreamOrigin = publicOrigin,
  backendPort,
  dist,
  username,
  password,
  clientIpSource = 'socket'
}) {
  const origin = new URL(publicOrigin);
  const upstreamOriginUrl = new URL(upstreamOrigin);
  if (
    origin.protocol !== 'https:' ||
    origin.origin !== publicOrigin ||
    !Number.isInteger(backendPort) ||
    backendPort < 1024 ||
    backendPort > 65535 ||
    typeof password !== 'string' ||
    password.length < 24 ||
    !/^[a-z0-9-]{1,40}$/.test(username) ||
    !['socket', 'cloudflare-loopback'].includes(clientIpSource)
  ) {
    throw new Error('Invalid protected demo gateway configuration.');
  }
  if (
    upstreamOrigin !== publicOrigin &&
    (upstreamOriginUrl.protocol !== 'https:' ||
      upstreamOriginUrl.origin !== upstreamOrigin ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(upstreamOriginUrl.hostname) ||
      upstreamOriginUrl.port !== String(backendPort))
  )
    throw new Error('QA upstream origin must be the exact loopback HTTPS backend origin.');
  const expected = digest(`${username}:${password}`);
  const secret = crypto.randomBytes(32);
  const sign = (value) => crypto.createHmac('sha256', secret).update(value).digest('hex');
  let failed = 0;
  let failureWindow = Date.now();

  function validCookie(req) {
    const value = cookie.parse(req.headers.cookie || '')[COOKIE] || '';
    if (!/^\d{13}\.[a-f0-9]{64}$/.test(value)) return false;
    const [expires, signature] = value.split('.');
    return (
      Number(expires) > Date.now() &&
      Number(expires) <= Date.now() + SESSION_MS &&
      crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign(expires), 'hex'))
    );
  }

  function authorize(req) {
    if (req.headers.host !== origin.host) return { status: 421 };
    if (req.headers['x-forwarded-proto'] === 'http') return { status: 426 };
    if (req.headers.origin && req.headers.origin !== publicOrigin) return { status: 403 };
    if (validCookie(req)) return { status: 200 };
    if (Date.now() - failureWindow > 60_000) {
      failed = 0;
      failureWindow = Date.now();
    }
    if (failed >= 20) return { status: 429 };
    const auth = req.headers.authorization || '';
    if (auth.startsWith('Basic ') && auth.length <= 512) {
      const actual = digest(Buffer.from(auth.slice(6), 'base64').toString('utf8'));
      if (crypto.timingSafeEqual(expected, actual)) {
        const expires = String(Date.now() + SESSION_MS);
        return {
          status: 200,
          cookie: cookie.serialize(COOKIE, `${expires}.${sign(expires)}`, {
            secure: true,
            httpOnly: true,
            sameSite: 'strict',
            path: '/',
            maxAge: SESSION_MS / 1000
          })
        };
      }
      failed += 1;
    }
    return { status: 401 };
  }

  function headers(req) {
    const result = { ...req.headers };
    for (const key of Object.keys(result)) {
      if (/^(cf-|x-forwarded-|forwarded$|proxy-)/i.test(key)) delete result[key];
    }
    result.host = upstreamOriginUrl.host;
    result['x-forwarded-host'] = upstreamOriginUrl.host;
    if (result.origin) result.origin = upstreamOrigin;
    result['x-forwarded-proto'] = 'https';
    result['x-forwarded-for'] = clientAddress(req, clientIpSource);
    const cookies = cookie.parse(result.cookie || '');
    delete cookies[COOKIE];
    result.cookie = Object.entries(cookies)
      .map(([key, value]) => cookie.serialize(key, value))
      .join('; ');
    if (result.authorization?.startsWith('Basic ')) delete result.authorization;
    return result;
  }

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Strict-Transport-Security': 'max-age=86400',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; connect-src 'self' https://tile.googleapis.com; frame-src blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
    });
    const auth = authorize(req);
    if (auth.status !== 200) {
      if (auth.status === 401)
        res.set('WWW-Authenticate', 'Basic realm="Isolated Handover QA", charset="UTF-8"');
      if (auth.status === 429) res.set('Retry-After', '60');
      return res.status(auth.status).type('text/plain').send('Akses demo dibatasi.');
    }
    if (auth.cookie) res.append('Set-Cookie', auth.cookie);
    return next();
  });
  app.use((req, res, next) => {
    if (!/^\/(api\/v1(?:\/|$)|socket\.io(?:\/|$)|uploads\/listings\/)/.test(req.path)) return next();
    if (Number(req.headers['content-length'] || 0) > MAX_BODY) return res.sendStatus(413);
    const upstream = http.request(
      {
        hostname: '127.0.0.1',
        port: backendPort,
        method: req.method,
        path: req.originalUrl,
        headers: headers(req)
      },
      (response) => {
        const responseHeaders = { ...response.headers };
        if (responseHeaders['access-control-allow-origin'] === upstreamOrigin)
          responseHeaders['access-control-allow-origin'] = publicOrigin;
        const gateCookie = res.getHeader('set-cookie');
        if (gateCookie)
          responseHeaders['set-cookie'] = [
            ...(Array.isArray(gateCookie) ? gateCookie : [gateCookie]),
            ...(responseHeaders['set-cookie'] || [])
          ];
        // All resources remain private, including media and static files behind the gate.
        responseHeaders['cache-control'] = 'no-store';
        res.writeHead(response.statusCode, responseHeaders);
        response.pipe(res);
      }
    );
    upstream.setTimeout(30_000, () => upstream.destroy());
    upstream.on('error', () => {
      if (!res.headersSent) res.status(502).type('text/plain').send('Layanan demo belum tersedia.');
      else res.destroy();
    });
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        upstream.destroy();
        if (!res.headersSent) res.sendStatus(413);
      }
    });
    req.on('aborted', () => upstream.destroy());
    req.pipe(upstream);
    return undefined;
  });
  app.use(express.static(dist, { dotfiles: 'deny', index: false, etag: false, maxAge: 0 }));
  app.get('*', (req, res) => {
    if (req.path.split('/').some((part) => part.startsWith('.')) || path.extname(req.path))
      return res.sendStatus(404);
    return res.sendFile(path.join(dist, 'index.html'));
  });
  const server = http.createServer(app);
  server.requestTimeout = 60_000;
  server.headersTimeout = 15_000;
  server.on('upgrade', (req, client, head) => {
    const auth = authorize(req);
    if (auth.status !== 200 || !req.url.startsWith('/socket.io/')) {
      client.end(`HTTP/1.1 ${auth.status === 200 ? 404 : auth.status} Rejected\r\nConnection: close\r\n\r\n`);
      return;
    }
    const upstream = net.connect(backendPort, '127.0.0.1', () => {
      const lines = Object.entries(headers(req)).map(([name, value]) => `${name}: ${value}`);
      upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) upstream.write(head);
      client.pipe(upstream).pipe(client);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
    client.on('close', () => upstream.destroy());
  });
  return server;
}

module.exports = { COOKIE, createGateway, clientAddress };
