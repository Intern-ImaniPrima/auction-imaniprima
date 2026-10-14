const env = require('../config/env');

const SECRET_KEY =
  /password|secret|token|authorization|cookie|credential|api.?key|database.?url|document.?(number|url)|signed.?url|mfa.?code|recovery.?code|otpauth|otp|qr.?code/i;

function redact(value, seen = new WeakSet(), depth = 0) {
  if (depth > 8) return '[TRUNCATED]';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    return (
      value
        .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [REDACTED]')
        .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[REDACTED]')
        .replace(/(https?|postgres(?:ql)?):\/\/[^\s/@]+:[^\s/@]+@/gi, '$1://[REDACTED]@')
        .replace(/((?:password|secret|token|authorization|api[_-]?key)\s*[=:]\s*)[^\s&,;]+/gi, '$1[REDACTED]')
        .replace(/\b[a-f0-9]{64}\b/gi, '[REDACTED]')
        // Control characters are intentionally stripped to prevent log injection.
        // eslint-disable-next-line no-control-regex
        .replace(/[\x00-\x1f\x7f]/g, ' ')
        .slice(0, 2000)
    );
  }
  if (!value || typeof value !== 'object') return value;
  if (Buffer.isBuffer(value)) return '[BUFFER]';
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => redact(item, seen, depth + 1));
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 100)
      .map(([key, item]) => [key, SECRET_KEY.test(key) ? '[REDACTED]' : redact(item, seen, depth + 1)])
  );
}

function serializeError(error) {
  if (!error) {
    return null;
  }

  return {
    name: error.name || 'Error',
    message: env.nodeEnv === 'production' ? '[REDACTED]' : redact(error.message || String(error)),
    code: error.code || null,
    statusCode: error.statusCode || null,
    stack: env.nodeEnv === 'production' ? null : redact(error.stack || null)
  };
}

function write(level, event, metadata = {}) {
  const entry = {
    ...redact(metadata),
    timestamp: new Date().toISOString(),
    level,
    event: redact(event)
  };
  const output = JSON.stringify(entry);

  if (level === 'error') {
    console.error(output);
    return;
  }

  if (level === 'warn') {
    console.warn(output);
    return;
  }

  console.log(output);
}

module.exports = {
  error: (event, metadata) => write('error', event, metadata),
  info: (event, metadata) => write('info', event, metadata),
  serializeError,
  warn: (event, metadata) => write('warn', event, metadata)
};
