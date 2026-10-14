const net = require('node:net');

const env = require('../config/env');
const HttpError = require('./http-error');
const logger = require('./logger');

function unavailable() {
  return new HttpError(503, 'File security scanning is unavailable. Please try again later');
}

// ClamD's INSTREAM protocol sends bytes, never an attacker-controlled server path.
async function exchange(command, buffer, config) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: config.uploadScanHost, port: config.uploadScanPort });
    let reply = Buffer.alloc(0);
    let settled = false;
    let streamEnded = !buffer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };
    const deadline = setTimeout(() => finish(unavailable()), config.uploadScanTimeoutMs);
    socket.on('error', () => finish(unavailable()));
    socket.on('end', () => finish(unavailable()));
    socket.on('close', () => finish(unavailable()));
    socket.on('data', (chunk) => {
      if (reply.length + chunk.length > 4096) return finish(unavailable());
      reply = Buffer.concat([reply, chunk]);
      const terminator = reply.indexOf(0);
      if (terminator < 0) return;
      if (!streamEnded) return finish(unavailable());
      if (terminator !== reply.length - 1) return finish(unavailable());
      finish(null, reply.subarray(0, terminator).toString('utf8'));
    });
    socket.on('connect', async () => {
      try {
        await write(Buffer.from(`z${command}\0`, 'ascii'));
        if (!buffer) return;
        for (let offset = 0; offset < buffer.length && !settled; offset += 64 * 1024) {
          const chunk = buffer.subarray(offset, offset + 64 * 1024);
          const header = Buffer.alloc(4);
          header.writeUInt32BE(chunk.length);
          await write(Buffer.concat([header, chunk]));
        }
        if (!settled) {
          streamEnded = true;
          await write(Buffer.alloc(4));
        }
      } catch {
        finish(unavailable());
      }
    });
    function write(bytes) {
      if (settled) return Promise.reject(unavailable());
      return new Promise((resolveWrite, rejectWrite) => {
        socket.write(bytes, (error) => (error ? rejectWrite(error) : resolveWrite()));
      });
    }
  });
}

function createUploadScanner(config = env) {
  let active = 0;
  const disabled = () => config.uploadScanProvider === 'disabled';
  const maySkip = () => config.nodeEnv !== 'production' || config.deploymentProfile === 'local-uat';
  async function assertFreshSignatures() {
    const reply = await exchange('VERSION', null, {
      ...config,
      uploadScanTimeoutMs: Math.min(1000, config.uploadScanTimeoutMs)
    });
    const match = /^ClamAV [\w.-]+\/\d+\/(.+)$/.exec(reply);
    const timestamp = match ? Date.parse(match[1]) : NaN;
    const age = Date.now() - timestamp;
    if (!Number.isFinite(age) || age < -60 * 60 * 1000 || age > 7 * 24 * 60 * 60 * 1000) throw unavailable();
  }
  async function scan(buffer) {
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new HttpError(400, 'Uploaded file is empty');
    if (disabled() && maySkip()) return { status: 'disabled' };
    if (config.uploadScanProvider !== 'clamav') throw unavailable();
    if (buffer.length > config.uploadScanMaxSizeBytes)
      throw new HttpError(413, 'Uploaded file exceeds scanning limits');
    if (active >= config.uploadScanMaxConcurrent) throw unavailable();
    active += 1;
    try {
      await assertFreshSignatures();
      const reply = await exchange('INSTREAM', buffer, config);
      if (reply === 'stream: OK') return { status: 'clean' };
      if (/^stream: [^\r\n\0]+ FOUND$/.test(reply)) {
        logger.warn('upload_security_rejected', { reason: 'scanner_detection' });
        throw new HttpError(400, 'Uploaded file did not pass security scanning');
      }
      throw unavailable();
    } finally {
      active -= 1;
    }
  }
  async function checkHealth() {
    if (disabled() && maySkip()) return { status: 'disabled', provider: 'disabled' };
    if (config.uploadScanProvider !== 'clamav') return { status: 'error', provider: 'clamav' };
    try {
      if (
        (await exchange('PING', null, {
          ...config,
          uploadScanTimeoutMs: Math.min(1000, config.uploadScanTimeoutMs)
        })) !== 'PONG'
      )
        throw unavailable();
      await assertFreshSignatures();
      return { status: 'ok', provider: 'clamav' };
    } catch {
      return { status: 'error', provider: 'clamav', reason: 'unavailable' };
    }
  }
  return { scan, checkHealth };
}

module.exports = { ...createUploadScanner(), createUploadScanner };
