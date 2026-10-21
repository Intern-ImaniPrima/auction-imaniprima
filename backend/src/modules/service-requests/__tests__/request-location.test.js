const { bindRequestLocation } = require('../request-location');

const location = (id, source) => ({
  id,
  attributeType: { valueType: 'LOCATION' },
  options: source ? { addressSource: source } : null
});
const address = { village: 'Melati', district: 'Gambir', regency: 'Jakarta Pusat', street: 'Private street' };
describe('Request primary location binding', () => {
  it('derives one legacy primary location from the canonical address without requiring duplicate input', () => {
    expect(bindRequestLocation({ attributes: [location('area')] }, [], address)).toEqual([
      { categoryAttributeId: 'area', value: 'Melati, Gambir, Jakarta Pusat' }
    ]);
  });
  it('replaces a spoofed duplicate with the validated area, not the street address', () => {
    expect(
      bindRequestLocation(
        { attributes: [location('area')] },
        [{ categoryAttributeId: 'area', value: 'Spoof' }],
        address
      )[0].value
    ).toBe('Melati, Gambir, Jakarta Pusat');
  });
  it('preserves explicit manual location semantics', () => {
    const values = [{ categoryAttributeId: 'area', value: 'Coverage' }];
    expect(bindRequestLocation({ attributes: [location('area', 'MANUAL')] }, values, address)).toEqual(
      values
    );
  });
  it('does not guess ambiguous locations', () => {
    expect(bindRequestLocation({ attributes: [location('a'), location('b')] }, [], address)).toEqual([]);
  });
  it('honors explicit primary binding alongside manual coverage', () => {
    expect(
      bindRequestLocation(
        { attributes: [location('a', 'PRIMARY_AREA'), location('b', 'MANUAL')] },
        [{ categoryAttributeId: 'b', value: 'Coverage' }],
        address
      )
    ).toEqual([
      { categoryAttributeId: 'b', value: 'Coverage' },
      { categoryAttributeId: 'a', value: 'Melati, Gambir, Jakarta Pusat' }
    ]);
  });
  it('does not rewrite a legacy request without a validated address', () => {
    const values = [{ categoryAttributeId: 'area', value: 'Legacy' }];
    expect(bindRequestLocation({ attributes: [location('area')] }, values, null)).toBe(values);
  });
});
