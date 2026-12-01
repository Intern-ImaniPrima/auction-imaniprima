jest.mock('../../regions/region.service', () => ({
  ...jest.requireActual('../../regions/region.service'),
  validateAddress: jest.fn(),
  addressLabel: jest.fn(() => 'Gambir, Jakarta Pusat')
}));
const { validateAddress } = require('../../regions/region.service');
const { normalizeRequestAddresses } = require('../request-addresses');
const { createServiceRequestSchema, updateServiceRequestSchema } = require('../service-request.validation');
const address = {
  provinceCode: '31',
  regencyCode: '31.71',
  districtCode: '31.71.01',
  villageCode: '31.71.01.1001',
  street: 'Jalan Merdeka 1'
};
beforeEach(() => {
  jest.clearAllMocks();
  validateAddress.mockImplementation(async (value) => ({ ...value, province: 'DKI Jakarta' }));
});
test('validates and persists both addresses without dropping other metadata', async () => {
  const result = await normalizeRequestAddresses(
    { address, destinationAddress: address },
    { referenceImages: [] }
  );
  expect(validateAddress).toHaveBeenCalledTimes(2);
  expect(result.metadata).toMatchObject({
    referenceImages: [],
    address: { province: 'DKI Jakarta' },
    destinationAddress: { street: address.street }
  });
  expect(result.destinationLocation).toBe('Gambir, Jakarta Pusat');
});
test('preserves canonical addresses when unrelated metadata is changed or cleared', async () => {
  const existing = { address, destinationAddress: address, legacy: 'old' };
  expect((await normalizeRequestAddresses({ metadata: { note: 'new' } }, existing)).metadata).toEqual({
    note: 'new',
    address,
    destinationAddress: address
  });
  expect((await normalizeRequestAddresses({ metadata: null }, existing)).metadata).toEqual({
    address,
    destinationAddress: address
  });
});
test('can clear a structured destination explicitly, keeping the origin', async () => {
  expect(
    await normalizeRequestAddresses({ destinationAddress: null }, { address, destinationAddress: address })
  ).toMatchObject({ destinationLocation: null, metadata: { address } });
  expect(
    (await normalizeRequestAddresses({ destinationAddress: null }, { address, destinationAddress: address }))
      .metadata
  ).not.toHaveProperty('destinationAddress');
});
test('legacy destination edits cannot retain stale structured destination data', async () => {
  expect(
    (
      await normalizeRequestAddresses(
        { destinationLocation: 'Bandung' },
        { address, destinationAddress: address }
      )
    ).metadata
  ).toEqual({ address });
  const payload = { destinationLocation: 'Bandung' };
  expect(await normalizeRequestAddresses(payload)).toBe(payload);
});
test('rejects invalid hierarchy rather than persisting provider labels blindly', async () => {
  validateAddress.mockRejectedValue(new Error('invalid hierarchy'));
  await expect(normalizeRequestAddresses({ destinationAddress: address })).rejects.toThrow(
    'invalid hierarchy'
  );
});
test('request boundary permits only structured destination input and retains legacy compatibility', () => {
  const payload = {
    requestType: 'OTHER',
    title: 'Pengiriman barang',
    startAt: '2099-11-20T02:00:00Z',
    endAt: '2099-11-20T05:00:00Z'
  };
  expect(createServiceRequestSchema.safeParse({ ...payload, destinationAddress: address }).success).toBe(
    true
  );
  expect(
    createServiceRequestSchema.safeParse({ ...payload, metadata: { destinationAddress: address } }).success
  ).toBe(false);
  expect(
    createServiceRequestSchema.safeParse({
      ...payload,
      destinationAddress: { ...address, villageCode: 'bad' }
    }).success
  ).toBe(false);
  expect(updateServiceRequestSchema.safeParse({ destinationAddress: null }).success).toBe(true);
  expect(createServiceRequestSchema.safeParse({ ...payload, destinationLocation: 'Bandung' }).success).toBe(
    true
  );
});
