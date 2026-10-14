const { parseIntegrationOptions } = require('../uat-integration-options');

describe('Targeted UAT integration options', () => {
  it('preserves full administrator and runtime modes when no filter is specified', () => {
    expect(parseIntegrationOptions([])).toEqual({ runtime: false, files: [] });
    expect(parseIntegrationOptions(['--runtime'])).toEqual({ runtime: true, files: [] });
  });
  it('accepts multiple targeted files and deduplicates them', () => {
    expect(
      parseIntegrationOptions([
        '--test-file',
        'document-access.test.js',
        '--runtime',
        '--test-file',
        'auth-security.test.js',
        '--test-file',
        'document-access.test.js'
      ])
    ).toEqual({
      runtime: true,
      files: ['document-access.test.js', 'auth-security.test.js']
    });
  });
  it.each([
    undefined,
    '../auth.test.js',
    'C:\\auth.test.js',
    '/auth.test.js',
    '--runtime',
    'auth.test.js --config=other',
    'not-a-test.js',
    'auth.test.ts'
  ])('rejects unsafe or invalid filter %s', (filename) => {
    expect(() =>
      parseIntegrationOptions(['--test-file', ...(filename === undefined ? [] : [filename])])
    ).toThrow();
  });
  it.each([['--all'], ['--runtime', '--runtime'], ['document-access.test.js']])(
    'rejects unrecognized options %j',
    (...args) => {
      expect(() => parseIntegrationOptions(args)).toThrow();
    }
  );
});
