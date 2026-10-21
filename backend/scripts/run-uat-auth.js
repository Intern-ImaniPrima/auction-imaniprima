const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const dotenv = require('dotenv');

const root = path.resolve(__dirname, '../..');
const composeConfig = dotenv.parse(fs.readFileSync(path.join(root, '.env.uat')));
const backendConfig = dotenv.parse(fs.readFileSync(path.join(root, 'backend/.env.uat')));
if (
  composeConfig.COMPOSE_PROJECT_NAME !== 'auction_imaniprima_uat' ||
  composeConfig.POSTGRES_DB !== 'auction_imaniprima_uat' ||
  composeConfig.FRONTEND_PORT !== '4402' ||
  backendConfig.MAIL_PROVIDER !== 'smtp' ||
  backendConfig.SMTP_HOST !== 'mailpit' ||
  backendConfig.AUTH_DELIVERY_PREVIEW_ENABLED !== 'false'
) {
  throw new Error('Auth email tests require the isolated local UAT SMTP configuration.');
}

const baseUrl = 'http://127.0.0.1:4402';
const mailpitUrl = 'http://127.0.0.1:8125';
const marker = crypto.randomUUID();
const email = `uat.email.${marker}@imaniprima.local`;
const password = `${crypto.randomBytes(24).toString('base64url')}Aa1!`;
const newPassword = `${crypto.randomBytes(24).toString('base64url')}Aa1!`;
const report = { startedAt: new Date().toISOString(), email, checks: [], status: 'running' };

function check(condition, label) {
  if (!condition) throw new Error(label);
}

async function post(endpoint, body, expectedStatus) {
  report.activeCheck = `${endpoint}:HTTP ${expectedStatus}`;
  const response = await fetch(`${baseUrl}/api/v1/auth/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  if (response.status !== expectedStatus)
    report.failureStatus = { endpoint, received: response.status, expected: expectedStatus };
  check(
    response.status === expectedStatus,
    `${endpoint}: expected HTTP ${expectedStatus}, got ${response.status}`
  );
  const payload = await response.json();
  check(payload.success === expectedStatus < 400, `${endpoint}: unexpected success flag`);
  report.checks.push({ name: endpoint, httpStatus: response.status });
  return payload;
}

async function getMailpit(endpoint) {
  const response = await fetch(`${mailpitUrl}${endpoint}`, { signal: AbortSignal.timeout(10000) });
  check(response.ok, 'Mailpit API unavailable');
  return response.json();
}

async function receiveToken(subject, pathname) {
  report.activeCheck = `smtp:${pathname}`;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const inbox = await getMailpit(`/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const message = inbox.messages.find((item) => item.Subject === subject);
    if (message) {
      const detail = await getMailpit(`/api/v1/message/${encodeURIComponent(message.ID)}`);
      check(
        detail.To.some((recipient) => recipient.Address.toLowerCase() === email),
        'Wrong email recipient'
      );
      check(detail.Text && detail.HTML, 'SMTP email must include text and HTML');
      const links = detail.Text.match(/https?:\/\/[^\s]+/g) || [];
      const action = links.map((link) => new URL(link)).find((link) => link.pathname === pathname);
      check(action && action.origin === baseUrl, 'Email action URL does not target local UAT');
      const token = action.searchParams.get('token');
      check(token && /^[a-f0-9]{64}$/.test(token), 'Invalid email token format');
      report.checks.push({ name: `smtp:${pathname}`, messageId: message.ID });
      return token;
    }
    await delay(500);
  }
  throw new Error(`SMTP delivery timeout: ${pathname}`);
}

function checkPrivateDelivery(payload) {
  check(payload.data.sent === true, 'Email request was not accepted');
  check(Object.keys(payload.data).length === 1, 'Email response exposes unexpected delivery details');
}

async function main() {
  const ready = await fetch(`${baseUrl}/api/v1/health/ready`, { signal: AbortSignal.timeout(10000) });
  const health = await ready.json();
  check(ready.ok && health.data.status === 'ready', 'UAT backend is not ready');
  check(health.data.checks.authEmail.provider === 'smtp', 'UAT backend is not using SMTP');
  const registration = await post(
    'register',
    { name: `UAT Email ${marker.slice(0, 8)}`, email, password, role: 'BUYER' },
    201
  );
  report.userId = registration.data.user.id;
  const oldRefreshToken = registration.data.tokens.refreshToken;
  checkPrivateDelivery(await post('email-verification/request', { email }, 200));
  const verificationToken = await receiveToken('Verifikasi email Imani Marketplace', '/auth/verify-email');
  await post('password/reset', { token: verificationToken, password: newPassword }, 401);
  const verification = await post('email-verification/confirm', { token: verificationToken }, 200);
  check(verification.data.verified && verification.data.user.emailVerifiedAt, 'Email was not verified');
  await post('email-verification/confirm', { token: verificationToken }, 401);
  const resetRequest = await post('password/forgot', { email }, 200);
  checkPrivateDelivery(resetRequest);
  const unknownRequest = await post('password/forgot', { email: `unknown.${marker}@imaniprima.local` }, 200);
  checkPrivateDelivery(unknownRequest);
  check(resetRequest.message === unknownRequest.message, 'Password recovery reveals account existence');
  const resetToken = await receiveToken('Reset password Imani Marketplace', '/auth/reset-password');
  const reset = await post('password/reset', { token: resetToken, password: newPassword }, 200);
  check(reset.data.reset === true, 'Password was not reset');
  await post('password/reset', { token: resetToken, password }, 401);
  await post('login', { email, password }, 401);
  const session = await post('login', { email, password: newPassword }, 200);
  await post('refresh', { refreshToken: oldRefreshToken }, 401);
  const logout = await post('logout', { refreshToken: session.data.tokens.refreshToken }, 200);
  check(logout.data.revoked === true, 'Logout did not revoke refresh token');
  await post('refresh', { refreshToken: session.data.tokens.refreshToken }, 401);
  report.status = 'passed';
  delete report.activeCheck;
}

main()
  .catch(() => {
    // Never serialize request bodies, errors, mail contents, or credentials into the report.
    report.status = 'failed';
    report.failure =
      'Auth/SMTP verification failed; inspect the last completed check and local service health.';
    process.exitCode = 1;
  })
  .finally(() => {
    report.finishedAt = new Date().toISOString();
    const directory = path.join(root, 'backend/test-results/uat-auth');
    fs.mkdirSync(directory, { recursive: true });
    const reportPath = path.join(directory, `${marker}.json`);
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(
      `UAT_AUTH=${report.status.toUpperCase()} CHECKS=${report.checks.length}\nREPORT=${reportPath}\n`
    );
  });
