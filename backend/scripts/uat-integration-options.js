function parseIntegrationOptions(argv) {
  const options = { runtime: false, files: [] };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--runtime' && !options.runtime) {
      options.runtime = true;
    } else if (argv[index] === '--test-file') {
      const filename = argv[++index];
      if (!/^[a-z0-9][a-z0-9.-]*\.test\.js$/i.test(filename || '')) {
        throw new Error('--test-file requires an integration test basename, without directory traversal.');
      }
      options.files.push(filename);
    } else {
      throw new Error('Unsupported UAT integration option.');
    }
  }
  options.files = [...new Set(options.files)];
  return options;
}

module.exports = { parseIntegrationOptions };
