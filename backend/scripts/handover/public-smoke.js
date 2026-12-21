const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { root, load, hash } = require('./config');
const { backup, restore } = require('./backup');
const { compose, docker, service } = require('./docker');
const { smoke, poll } = require('./smoke');
const { lifecycle } = require('./lifecycle');
const { COOKIE, createGateway } = require('./public-gateway');

async function browserChecks(config, gate, directory) {
  const { chromium, expect } = require(path.join(root, 'frontend/node_modules/@playwright/test'));
  const fixture = JSON.parse(fs.readFileSync(path.join(config.directory, 'fixture.private.json'), 'utf8'));
  const origin = config.variables.FRONTEND_BASE_URL;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const results = [];
  try {
    for (const role of ['admin', 'seller', 'buyer']) {
      const context = await browser.newContext({
        httpCredentials: { ...gate, origin },
        viewport: { width: 1440, height: 1000 }
      });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (error) => errors.push(error.name));
        page.on('response', (response) => {
          if (response.url().startsWith(origin + '/api/v1/') && response.status() >= 500)
            errors.push(`API ${response.status()}`);
        });
        await page.goto(origin + '/auth');
        await page.locator('#login-email').fill(fixture.accounts[role].email);
        await page.locator('#login-password').fill(fixture.accounts[role].password);
        const login = page.waitForResponse(
          (r) => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST'
        );
        await page.getByRole('button', { name: 'Masuk', exact: true }).click();
        assert.equal((await login).status(), 200);
        await expect(page).not.toHaveURL(/\/auth$/);
        const route = role === 'admin' ? '/admin/listings' : role === 'seller' ? '/assets' : '/orders';
        await page.goto(origin + route);
        await expect(page.locator('main h1').first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        await page.screenshot({ path: path.join(directory, role + '-desktop.png') });
        await page.setViewportSize({ width: 393, height: 851 });
        await page.reload();
        await expect(page.locator('main h1').first()).toBeVisible();
        await page.waitForLoadState('networkidle');
        assert(
          await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth)
        );
        await page.screenshot({ path: path.join(directory, role + '-mobile.png') });
        const cookies = await context.cookies();
        for (const name of [COOKIE, '__Host-auction_refresh'])
          assert(cookies.some((c) => c.name === name && c.secure && c.httpOnly && c.sameSite === 'Strict'));
        assert.deepEqual(errors, []);
        results.push({ role, login: 200, mobile: true, secureCookies: true, pageErrors: 0 });
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function publicSmoke(source, { binary, binarySha256 }) {
  assert.equal(source.project, 'auction_handover_rehearsal');
  assert(path.isAbsolute(binary || ''), 'An absolute Cloudflared binary path is required');
  assert.equal(hash(binary), binarySha256, 'Cloudflared digest differs from the explicitly trusted binary');
  const net = require('node:net');
  await new Promise((resolve, reject) => {
    const check = net.createServer();
    check.once('error', reject);
    check.listen(4319, '127.0.0.1', () => check.close(resolve));
  });
  const archived = backup(source);
  const restored = restore(source, archived);
  const config = load(restored.restoredProject);
  const directory = path.join(config.directory, 'public-smoke');
  fs.mkdirSync(directory);
  const fixture = JSON.parse(fs.readFileSync(path.join(source.directory, 'fixture.private.json'), 'utf8'));
  for (const name of [
    'image',
    'approved',
    'rental',
    'payment',
    'requirement',
    'auction',
    'published',
    'bid',
    'awarded',
    'reversePayment'
  ])
    delete fixture.entities[name];
  fs.writeFileSync(path.join(config.directory, 'fixture.private.json'), JSON.stringify(fixture, null, 2), {
    mode: 0o600
  });
  const dist = path.join(directory, 'site');
  fs.mkdirSync(dist);
  docker(config, ['cp', service(config, 'frontend').Id + ':/usr/share/nginx/html/.', dist]);
  const gate = { username: 'qa', password: crypto.randomBytes(32).toString('hex') };
  let tunnel, gateway, timer, result;
  let stage = 'starting_tunnel';
  const progress = (value) => {
    stage = value;
    fs.writeFileSync(
      path.join(directory, 'progress.json'),
      JSON.stringify({ stage, at: new Date().toISOString() })
    );
  };
  const terminate = () => {
    if (tunnel?.exitCode === null) tunnel.kill();
    gateway?.closeAllConnections();
    if (gateway?.listening) gateway.close();
  };
  process.once('exit', terminate);
  try {
    tunnel = spawn(binary, ['tunnel', '--url', 'http://127.0.0.1:4319', '--no-autoupdate'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let origin,
      error,
      buffer = '';
    tunnel.on('error', (failure) => {
      error = failure;
    });
    const receive = (bytes) => {
      buffer = (buffer + bytes).slice(-16384);
      const match = buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (match) origin = match[0];
    };
    tunnel.stdout.on('data', receive);
    tunnel.stderr.on('data', receive);
    progress('waiting_for_tunnel_url');
    await poll(
      () => {
        if (error) throw new Error('Temporary QA tunnel could not start');
        return Promise.resolve(origin);
      },
      Boolean,
      60000
    );
    const expiresAt = new Date(Date.now() + 10 * 60000).toISOString();
    progress('starting_https_upstream');
    timer = setTimeout(terminate, 10 * 60000);
    timer.unref();
    const override = path.join(config.directory, 'public.override.json');
    const upstreamOrigin = `https://127.0.0.1:${config.port}`;
    fs.writeFileSync(
      override,
      JSON.stringify({
        services: {
          backend: {
            environment: { FRONTEND_BASE_URL: upstreamOrigin, CORS_ALLOWED_ORIGINS: upstreamOrigin }
          },
          frontend: { environment: { UPSTREAM_SCHEME: 'https' } }
        }
      })
    );
    compose(config, [
      '-f',
      override,
      'up',
      '-d',
      '--no-deps',
      '--wait',
      '--wait-timeout',
      '120',
      'backend',
      'frontend'
    ]);
    gateway = createGateway({
      publicOrigin: origin,
      upstreamOrigin,
      backendPort: config.port,
      dist,
      ...gate,
      clientIpSource: 'cloudflare-loopback'
    });
    await new Promise((resolve, reject) => {
      gateway.once('error', reject);
      gateway.listen(4319, '127.0.0.1', resolve);
    });
    config.variables.FRONTEND_BASE_URL = origin;
    progress('waiting_for_public_gate');
    await poll(
      async () => {
        try {
          const status = (await fetch(origin + '/auth', { signal: AbortSignal.timeout(8000) })).status;
          fs.writeFileSync(path.join(directory, 'gate-status.json'), JSON.stringify({ status }));
          return status;
        } catch (failure) {
          fs.writeFileSync(
            path.join(directory, 'gate-status.json'),
            JSON.stringify({ error: failure.name, cause: failure.cause?.code })
          );
          return 0;
        }
      },
      (status) => status === 401,
      60000
    );
    const gateResponse = await fetch(origin + '/auth', {
      headers: {
        Authorization: 'Basic ' + Buffer.from(gate.username + ':' + gate.password).toString('base64')
      }
    });
    assert.equal(gateResponse.status, 200);
    await gateResponse.arrayBuffer();
    const signed = gateResponse.headers.getSetCookie().find((value) => value.startsWith(COOKIE + '='));
    assert(signed, 'QA gate did not issue its protected cookie');
    const options = { gateCookie: signed.split(';')[0], directStartDays: 5, reverseStartDays: 4 };
    assert.equal(
      (await fetch(origin + '/api/v1/users/me', { headers: { Cookie: options.gateCookie } })).status,
      401
    );
    assert.equal((await fetch(origin + '/.env', { headers: { Cookie: options.gateCookie } })).status, 404);
    progress('direct_booking');
    const direct = await smoke(config, options);
    progress('reverse_and_tracking');
    const reverse = await lifecycle(config, options);
    progress('three_role_browsers');
    const roles = await browserChecks(config, gate, directory);
    result = {
      project: config.project,
      origin,
      expiresAt,
      productionProfile: false,
      mentorDataTouched: false,
      direct,
      reverse,
      roles,
      completedAt: new Date().toISOString()
    };
    fs.writeFileSync(path.join(directory, 'flow-completed.json'), JSON.stringify(result, null, 2));
  } catch (error) {
    fs.writeFileSync(
      path.join(directory, 'failure.json'),
      JSON.stringify({ stage, message: error.message, stack: error.stack })
    );
    throw new Error(`Public QA failed at ${stage}: ${error.message}`);
  } finally {
    clearTimeout(timer);
    terminate();
    process.removeListener('exit', terminate);
    compose(config, ['stop']);
    if (tunnel)
      await poll(
        () => Promise.resolve(tunnel.exitCode !== null || Boolean(tunnel.signalCode)),
        Boolean,
        5000
      );
  }
  assert(tunnel.exitCode !== null || tunnel.signalCode, 'Temporary QA tunnel is still running');
  result.temporaryTunnelClosedAfterTest = true;
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(source.directory, 'public-smoke.json'), JSON.stringify(result, null, 2));
  return result;
}
module.exports = { publicSmoke };
