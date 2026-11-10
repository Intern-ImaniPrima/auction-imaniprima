const {
  trackingMode,
  orderTrackingMode,
  trackingMetadata,
  assertTrackingMetadataInput,
  assertTrackingChoice,
  assertTrackingSupply
} = require('../tracking-policy');

describe('tracking service promises', () => {
  it('keeps legacy choices unknown and distinguishes movement from tracking', () => {
    expect(trackingMode({ locationMode: 'MOVING' })).toBeNull();
    expect(trackingMode({ metadata: { tracking: { mode: 'NONE' } } })).toBe('NONE');
    expect(trackingMode({ metadata: { tracking: { mode: 'GPS' } } })).toBeNull();
  });
  it('does not read a current listing as the contract of an old order', () => {
    expect(orderTrackingMode({ asset: { trackingMode: 'SIMULATED' } })).toBeNull();
    expect(
      orderTrackingMode({
        specificationSnapshot: {
          listing: { trackingMode: 'SIMULATED' },
          offer: { trackingMode: 'NONE' }
        }
      })
    ).toBe('NONE');
    expect(
      orderTrackingMode({
        specificationSnapshot: {
          listing: { trackingMode: 'NONE' },
          offer: { trackingMode: null }
        }
      })
    ).toBeNull();
  });
  it('preserves a managed choice on generic metadata replacement', () => {
    expect(trackingMetadata({}, { note: 'new' }, { trackingMode: 'SIMULATED' })).toEqual({
      note: 'new',
      tracking: { mode: 'SIMULATED' }
    });
    expect(() => assertTrackingMetadataInput({ metadata: { tracking: { mode: 'GPS' } } })).toThrow();
    expect(() => trackingMetadata({ trackingMode: 'GPS' }, null)).toThrow();
  });
  it.each([
    ['FIXED', true],
    ['MOVING', false]
  ])('rejects unsupported promise %s/%s', async (locationMode, allowed) => {
    await expect(
      assertTrackingChoice(
        {},
        {
          trackingMode: 'SIMULATED',
          locationMode,
          category: { trackingEnabled: allowed }
        }
      )
    ).rejects.toMatchObject({ statusCode: 409 });
  });
  it('requires enough markers for all interchangeable stock, not only the selected quantity', async () => {
    const tx = { trackingUnit: { count: jest.fn().mockResolvedValue(1) } };
    const asset = {
      id: 'asset',
      totalQuantity: 2,
      trackingMode: 'SIMULATED',
      locationMode: 'MOVING',
      category: { trackingEnabled: true }
    };
    tx.$queryRaw = jest.fn();
    tx.asset = { findUnique: jest.fn().mockResolvedValue(asset) };
    await expect(assertTrackingSupply(tx, asset)).rejects.toMatchObject({ statusCode: 409 });
    tx.trackingUnit.count.mockResolvedValue(2);
    await expect(assertTrackingSupply(tx, asset)).resolves.toBeUndefined();
    await expect(assertTrackingSupply({}, { trackingMode: 'NONE' })).resolves.toBeUndefined();
  });
});
