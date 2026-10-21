const { bookableWindows, matchingInventory } = require('../rental-discovery.service');
const { listRentalCatalogQuerySchema } = require('../rental.validation');
const { inventoryCalendars } = require('../../availabilities/inventory-capacity');

const at = (hour) => new Date(Date.UTC(2099, 0, 1, hour));
const query = { bookingStartAt: at(9), bookingEndAt: at(13), quantity: 3 };
const window = { id: 'window', startAt: at(7), endAt: at(20), priceAmount: 200000, status: 'AVAILABLE' };
const asset = { id: 'asset', totalQuantity: 7, category: { durationUnit: 'hour' }, availabilities: [window] };
const commitment = (start, end, quantity) => ({
  assetId: 'asset',
  status: 'RESERVED',
  startAt: at(start),
  endAt: at(end),
  quantity
});

describe('exact rental date and quantity discovery', () => {
  it('requires capacity for the whole selection, including a shortage only in the middle', () => {
    const rows = [commitment(9, 12, 3), commitment(11, 14, 2)];
    expect(bookableWindows(asset, rows, query)).toEqual([]);
    expect(bookableWindows(asset, rows, { ...query, quantity: 2 })).toEqual([window]);
  });
  it('does not add adjacent bookings and excludes ended commitments', () => {
    expect(
      bookableWindows(asset, [commitment(7, 9, 7), commitment(9, 11, 4), commitment(11, 13, 4)], query)
    ).toEqual([window]);
  });
  it('excludes fully blocked intervals even if stock is otherwise free', () => {
    expect(bookableWindows(asset, [{ ...commitment(10, 11, 1), status: 'BLOCKED' }], query)).toEqual([]);
  });
  it('checks coverage, duration pricing and total-price limits', () => {
    expect(bookableWindows(asset, [], { ...query, bookingEndAt: at(21) })).toEqual([]);
    expect(bookableWindows({ ...asset, category: { durationUnit: 'month' } }, [], query)).toEqual([]);
    expect(
      bookableWindows({ ...asset, availabilities: [{ ...window, priceAmount: 999999999999.99 }] }, [], query)
    ).toEqual([]);
  });
  it('excludes dates outside a complete operating session in WIB', () => {
    const hours = {
      timeZone: 'Asia/Jakarta',
      daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
      opensAt: '09:00',
      closesAt: '17:00'
    };
    const operating = { ...asset, availabilities: [{ ...window, operatingHours: hours }] };
    expect(bookableWindows(operating, [], query)).toEqual([]);
    expect(
      bookableWindows(operating, [], { ...query, bookingStartAt: at(9), bookingEndAt: at(10) })
    ).toHaveLength(1);
  });
  it('retains only windows that the actual pricing rule permits', () => {
    const legacy = { ...asset, totalQuantity: 1, category: null };
    expect(bookableWindows(legacy, [], { ...query, quantity: 1 })).toEqual([]);
    expect(bookableWindows(legacy, [], { bookingStartAt: at(7), bookingEndAt: at(20) })).toEqual([window]);
  });
  it('keeps quantity-one discovery working without pooled calendar fields', () => {
    expect(bookableWindows({ ...asset, totalQuantity: 1 }, [], { ...query, quantity: 1 })).toEqual([window]);
    expect(bookableWindows({ ...asset, totalQuantity: 1 }, [], { ...query, quantity: 2 })).toEqual([]);
  });
  it.each([
    { quantity: '2' },
    { bookingStartAt: at(9).toISOString() },
    { bookingEndAt: at(13).toISOString() },
    { bookingStartAt: '2099-01-01T09:00', bookingEndAt: at(13).toISOString() },
    { bookingStartAt: at(13).toISOString(), bookingEndAt: at(9).toISOString() },
    { bookingStartAt: '2000-01-01T09:00:00Z', bookingEndAt: '2000-01-01T13:00:00Z' },
    { bookingStartAt: at(9).toISOString(), bookingEndAt: at(13).toISOString(), quantity: '1.5' },
    { bookingStartAt: at(9).toISOString(), bookingEndAt: at(13).toISOString(), quantity: '10001' }
  ])('rejects incomplete/invalid exact search %j', (value) => {
    expect(listRentalCatalogQuerySchema.safeParse(value).success).toBe(false);
  });
  it('accepts ISO instants including offsets and leaves ordinary searches compatible', () => {
    const parsed = listRentalCatalogQuerySchema.parse({
      bookingStartAt: '2099-01-01T16:00:00+07:00',
      bookingEndAt: at(13).toISOString(),
      quantity: '3'
    });
    expect(parsed.bookingStartAt).toEqual(at(9));
    expect(parsed.quantity).toBe(3);
    expect(listRentalCatalogQuerySchema.parse({ startFrom: at(9).toISOString() }).quantity).toBeUndefined();
  });
  it('keyset-batches inventory and does not paginate away valid later candidates', async () => {
    const firstBatch = Array.from({ length: 100 }, (_, n) => ({ ...asset, id: String(n).padStart(3, '0') }));
    const last = { ...asset, id: '100', availabilities: [{ ...window, id: 'last-window' }] };
    const client = {
      inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([]) },
      asset: { findMany: jest.fn().mockResolvedValueOnce(firstBatch).mockResolvedValueOnce([last]) },
      assetAvailability: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce(firstBatch.map((item) => ({ ...commitment(9, 13, 7), assetId: item.id })))
          .mockResolvedValueOnce([])
      }
    };
    expect(await matchingInventory(client, { status: 'ACTIVE' }, { status: 'AVAILABLE' }, query)).toEqual({
      assetIds: ['100'],
      slotIds: ['last-window']
    });
    expect(client.asset.findMany.mock.calls[1][0].where.id).toEqual({ gt: '099' });
    expect(client.assetAvailability.findMany).toHaveBeenCalledTimes(2);
  });
  it('batch-enriches many pooled calendars without per-listing DB calls', async () => {
    const assets = [asset, { ...asset, id: 'second' }, { ...asset, id: 'legacy', totalQuantity: 1 }];
    const client = {
      assetAvailability: { findMany: jest.fn().mockResolvedValue([commitment(9, 13, 3)]) },
      inventoryMaintenance: { findMany: jest.fn().mockResolvedValue([]) }
    };
    const result = await inventoryCalendars(client, assets);
    expect(client.assetAvailability.findMany).toHaveBeenCalledTimes(1);
    expect(result[0].availabilities[0].capacitySegments[1].availableQuantity).toBe(4);
    expect(result[1].availabilities[0].capacitySegments[0].availableQuantity).toBe(7);
    expect(result[2].availabilities[0].capacitySegments).toBeUndefined();
    expect(asset.availabilities[0].capacitySegments).toBeUndefined();
  });
});
