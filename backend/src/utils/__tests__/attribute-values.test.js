const {
  isMissingValue,
  normalizeText,
  normalizeBoolean,
  normalizeNumber,
  getFilterRawValue
} = require('../attribute-values');

it.each([undefined, null, '', '  \n '])('recognizes absent values (%j)', (value) => {
  expect(isMissingValue(value)).toBe(true);
});
it.each([false, 0, [], {}, 'false', '0'])(
  'does not treat a valid falsy/structured value as absent (%j)',
  (value) => {
    expect(isMissingValue(value)).toBe(false);
  }
);
it('preserves text normalization and the existing 500-character index limit', () => {
  expect(normalizeText(undefined)).toBeNull();
  expect(normalizeText(null)).toBeNull();
  expect(normalizeText('  Jakarta  ')).toBe('Jakarta');
  expect(normalizeText('x'.repeat(501))).toHaveLength(500);
  expect(normalizeText({ city: 'Jakarta' })).toBe('{"city":"Jakarta"}');
  expect(normalizeText(0)).toBe('0');
  expect(normalizeText(false)).toBe('false');
});
it.each([
  [true, true],
  [false, false],
  ['true', true],
  ['false', false]
])('normalizes boolean %j', (value, expected) => {
  expect(normalizeBoolean(value)).toBe(expected);
});
it.each([1, 0, 'TRUE', '', null])('retains strict boolean rejection (%j)', (value) => {
  expect(() => normalizeBoolean(value)).toThrow('Boolean attribute value must be true or false');
  try {
    normalizeBoolean(value);
  } catch (error) {
    expect(error.statusCode).toBe(400);
  }
});
it.each(['1.5', 0, -7, '42'])('preserves numeric coercion (%j)', (value) => {
  expect(normalizeNumber(value)).toBe(Number(value));
});
it.each([NaN, Infinity, -Infinity, 'not numeric'])('rejects nonfinite numbers (%j)', (value) => {
  expect(() => normalizeNumber(value)).toThrow('Numeric attribute value must be a valid number');
});
it('preserves domain-specific error messages', () => {
  expect(() =>
    normalizeBoolean('invalid', 'Boolean requested attribute filter must be true or false')
  ).toThrow('Boolean requested attribute filter must be true or false');
  expect(() =>
    normalizeNumber('invalid', 'Numeric requested attribute filter must be a valid number')
  ).toThrow('Numeric requested attribute filter must be a valid number');
});
it('keeps filter field precedence including false, zero and explicit null', () => {
  expect(getFilterRawValue({ value: null, text: 'fallback' })).toBeNull();
  expect(getFilterRawValue({ text: '', number: 42 })).toBe('');
  expect(getFilterRawValue({ number: 0, boolean: true })).toBe(0);
  expect(getFilterRawValue({ boolean: false })).toBe(false);
  expect(getFilterRawValue({})).toBeUndefined();
});
