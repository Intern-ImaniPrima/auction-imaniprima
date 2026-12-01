const address = {
  provinceCode: '31',
  regencyCode: '31.71',
  districtCode: '31.71.01',
  villageCode: '31.71.01.1001',
  street: 'Jalan Contoh 12'
};
const data = {
  provinces: [{ code: '31', name: 'DKI Jakarta' }],
  'regencies/31': [{ code: '31.71', name: 'Jakarta Pusat' }],
  'districts/31.71': [{ code: '31.71.01', name: 'Gambir' }],
  'villages/31.71.01': [{ code: '31.71.01.1001', name: 'Gambir' }]
};

describe('Region directory and canonical address', () => {
  let service;
  beforeEach(() => {
    jest.resetModules();
    service = require('../region.service');
    jest.spyOn(global, 'fetch').mockImplementation(async (url) => ({
      ok: true,
      json: async () => ({ data: data[url.replace('https://wilayah.id/api/', '').replace('.json', '')] })
    }));
  });
  afterEach(() => jest.restoreAllMocks());

  it('validates every hierarchy level and uses source names, not client labels', async () => {
    const result = await service.validateAddress({ ...address, province: 'Forged' });
    expect(result).toMatchObject({ ...address, province: 'DKI Jakarta', regency: 'Jakarta Pusat' });
    expect(service.addressLabel(result)).toBe('Gambir, Gambir, Jakarta Pusat');
    await service.validateAddress(address);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
  it('rejects a child outside its parent hierarchy', async () => {
    await expect(service.validateAddress({ ...address, villageCode: '32.71.01.1001' })).rejects.toMatchObject(
      { statusCode: 400 }
    );
  });
  it.each([
    ['unknown', ''],
    ['regencies', '../secret'],
    ['provinces', ['31']],
    ['regencies', ['31']]
  ])('rejects unsafe parameters %s', async (level, parent) => {
    await expect(service.listRegions(level, parent)).rejects.toMatchObject({ statusCode: 400 });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('returns a recoverable failure without accepting unvalidated address data', async () => {
    fetch.mockRejectedValue(new Error('network error'));
    await expect(service.validateAddress(address)).rejects.toMatchObject({ statusCode: 503 });
  });
  it('uses previously validated cached data if the source fails after expiry', async () => {
    await service.listRegions('provinces');
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 25 * 60 * 60 * 1000);
    fetch.mockRejectedValue(new Error('offline'));
    expect(await service.listRegions('provinces')).toEqual(data.provinces);
  });
  it('negative-caches upstream 404 misses briefly without re-fetching every call', async () => {
    fetch.mockResolvedValue({ ok: false, status: 404 });
    await expect(service.listRegions('villages', '99.99.99')).rejects.toMatchObject({ statusCode: 503 });
    await expect(service.listRegions('villages', '99.99.99')).rejects.toMatchObject({ statusCode: 503 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
