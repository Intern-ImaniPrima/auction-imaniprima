function serializeError(error) {
  if (!error) {
    return null;
  }

  return {
    name: error.name || 'Error',
    message: error.message || String(error),
    code: error.code || null,
    statusCode: error.statusCode || null,
    stack: error.stack || null
  };
}

function write(level, event, metadata = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...metadata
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
