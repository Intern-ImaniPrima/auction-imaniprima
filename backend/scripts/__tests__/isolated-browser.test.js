const { assertIsolatedBrowserDatabase } = require('../start-isolated-e2e');
describe('fresh browser QA database guard', () => {
  const url = 'postgresql://u:p@127.0.0.1:5434/auction_imaniprima_codex?schema=codex_e2e_ab12cd34';
  it('accepts only a fresh-run name in the dedicated Codex database', () => {
    expect(assertIsolatedBrowserDatabase(url).searchParams.get('schema')).toBe('codex_e2e_ab12cd34');
    for (const value of [
      url.replace('codex?', 'dev?'),
      url.replace('127.0.0.1', 'remote'),
      url.replace('5434', '5432'),
      url.replace('codex_e2e_ab12cd34', 'public'),
      url + '&schema=public',
      url + '&host=remote'
    ])
      expect(() => assertIsolatedBrowserDatabase(value)).toThrow();
  });
});
