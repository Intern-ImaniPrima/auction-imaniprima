const crypto = require('node:crypto');

const env = require('../../config/env');
const HttpError = require('../../utils/http-error');

// Small local safety net, not a complete breached-password corpus.
const BLOCKED = new Set([
  'password',
  'password123',
  'password123456789',
  'passwordpassword',
  '123456789012345',
  '12345678901234567890',
  'qwertyuiopasdfgh',
  'qwertyuiopasdfghjkl',
  'letmeinletmein',
  'adminadminadmin',
  'changemechangeme',
  'iloveyouiloveyou',
  'imaniprima@2026'
]);
function rejectPassword() {
  return new HttpError(400, 'Choose a password that is not common or previously compromised');
}
function unavailable() {
  return new HttpError(503, 'Password security checking is unavailable. Please try again later');
}

function createPasswordPolicy(config = env, fetchRange = globalThis.fetch) {
  let active = 0;
  async function assertNewPassword(password) {
    const normalized = password.normalize('NFKC').toLowerCase();
    if (BLOCKED.has(normalized) || /^(.)\1+$/u.test(normalized)) throw rejectPassword();
    if (
      config.passwordBreachProvider === 'local' &&
      !(config.nodeEnv === 'production' && config.deploymentProfile === 'public')
    )
      return;
    if (config.passwordBreachProvider !== 'hibp' || active >= 4) throw unavailable();
    // SHA-1 is only the lookup format required by HIBP; storage still uses bcrypt.
    // nosemgrep: security.semgrep.no-weak-cryptographic-hash
    const digest = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
    const prefix = digest.slice(0, 5);
    const suffix = digest.slice(5);
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), config.passwordBreachTimeoutMs);
    active += 1;
    let reader;
    try {
      const response = await fetchRange(`https://api.pwnedpasswords.com/range/${prefix}`, {
        headers: { 'Add-Padding': 'true', 'User-Agent': 'ImaniMarketplace-PasswordPolicy' },
        redirect: 'error',
        signal: abort.signal
      });
      if (!response.ok || !response.body) throw unavailable();
      reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 512 * 1024) throw unavailable();
        chunks.push(Buffer.from(value));
      }
      const lines = Buffer.concat(chunks).toString('ascii').trim().split(/\r?\n/);
      let compromised = false;
      for (const line of lines) {
        const match = /^([A-F0-9]{35}):(\d{1,15})$/.exec(line);
        if (!match) throw unavailable();
        if (match[1] === suffix && Number(match[2]) > 0) compromised = true;
      }
      if (compromised) throw rejectPassword();
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw unavailable();
    } finally {
      clearTimeout(timer);
      abort.abort();
      await reader?.cancel().catch(() => {});
      active -= 1;
    }
  }
  return { assertNewPassword };
}

module.exports = { ...createPasswordPolicy(), createPasswordPolicy };
