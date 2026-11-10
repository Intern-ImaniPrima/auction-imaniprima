const { randomUUID } = require('node:crypto');
const { resolveProfiles } = require('../transport-category-profiles');
const { assertDatabase, parseOptions, matches } = require('../configure-transport-categories');
const types = [
  ['NUMERIC_SPEC', 'NUMBER'],
  ['TEXT_SPEC', 'TEXT'],
  ['SINGLE_SELECT_SPEC', 'SINGLE_SELECT'],
  ['DIMENSION', 'DIMENSION'],
  ['BOOLEAN_SPEC', 'BOOLEAN']
].map(([code, valueType]) => ({ id: randomUUID(), code, valueType, isActive: true }));

describe('additive transport category profiles', () => {
  it('uses existing typed slots, no stock or duplicate location attributes', () => {
    const profiles = resolveProfiles(types);
    expect(profiles.map((item) => item.category.slug)).toEqual(['sewa-truk', 'sewa-kapal']);
    expect(profiles.map((item) => item.attributes.length)).toEqual([7, 8]);
    for (const profile of profiles) {
      expect(profile.category.durationUnit).toBe('day');
      expect(profile.attributes.some((slot) => /lokasi|jumlah unit/i.test(slot.label))).toBe(false);
      const existing = {
        ...profile.category,
        status: 'ACTIVE',
        attributes: profile.attributes.map((slot) => ({ ...slot, isActive: true }))
      };
      expect(matches(existing, profile)).toBe(true);
      expect(matches({ ...existing, durationUnit: 'hour' }, profile)).toBe(false);
    }
  });
  it('refuses missing/inactive developer-controlled field types', () => {
    expect(() => resolveProfiles(types.slice(1))).toThrow('NUMERIC_SPEC');
    expect(() => resolveProfiles(types.map((type) => ({ ...type, isActive: false })))).toThrow();
  });
  it('defaults to dry run and restricts database targets and flags', () => {
    expect(parseOptions([])).toEqual({ apply: false, allowMain: false, actorId: null });
    expect(() => parseOptions(['--apply'])).toThrow('actor-id');
    expect(() => parseOptions(['--reset'])).toThrow();
    expect(assertDatabase('postgresql://u:p@127.0.0.1:5434/auction_imaniprima_codex')).toBe(
      'auction_imaniprima_codex'
    );
    const main = 'postgresql://u:p@localhost:5434/auction_imaniprima_dev';
    expect(() => assertDatabase(main)).toThrow();
    expect(assertDatabase(main, true)).toBe('auction_imaniprima_dev');
    for (const url of [
      main.replace('localhost', 'remote'),
      main.replace('5434', '5432'),
      `${main}?schema=private`,
      `${main}?host=remote`
    ]) {
      expect(() => assertDatabase(url, true)).toThrow();
    }
  });
});
