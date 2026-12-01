const { reserveReverseOfferRange } = require('../availability-reservation.service');
const asset = {
  id: 'asset-1',
  ownerId: 'seller',
  categoryId: 'category',
  status: 'ACTIVE',
  defaultPriceAmount: 150000
};
const startAt = new Date('2099-10-15T02:00:00Z');
const endAt = new Date('2099-10-15T10:00:00Z');
const hours = {
  timeZone: 'Asia/Jakarta',
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  opensAt: '09:00',
  closesAt: '17:00'
};

function client(slots = []) {
  return {
    $queryRaw: jest.fn().mockResolvedValue([asset]),
    assetAvailability: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue(slots),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockImplementation(async ({ data }) => ({ id: 'reservation', ...data }))
    }
  };
}

describe('Reverse bid reservation at award', () => {
  it('creates an exclusive reservation for a committed bid without a public calendar', async () => {
    const tx = client();
    const reserved = await reserveReverseOfferRange(tx, asset, startAt, endAt, 'IDR');
    expect(reserved).toMatchObject({
      assetId: asset.id,
      startAt,
      endAt,
      status: 'RESERVED',
      priceAmount: 150000
    });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it.each([{ ownerId: 'another-seller' }, { status: 'INACTIVE' }, { categoryId: 'another-category' }])(
    'revalidates the locked resource after a concurrent listing change: %j',
    async (change) => {
      const tx = client();
      tx.$queryRaw.mockResolvedValue([{ ...asset, ...change }]);
      await expect(reserveReverseOfferRange(tx, asset, startAt, endAt, 'IDR')).rejects.toMatchObject({
        statusCode: 409
      });
      expect(tx.assetAvailability.create).not.toHaveBeenCalled();
    }
  );

  it.each(['RESERVED', 'BLOCKED'])('does not override a %s period', async (status) => {
    const tx = client([{ status, startAt, endAt }]);
    await expect(reserveReverseOfferRange(tx, asset, startAt, endAt, 'IDR')).rejects.toMatchObject({
      statusCode: 409
    });
    expect(tx.assetAvailability.create).not.toHaveBeenCalled();
  });

  it('consolidates a partial calendar and preserves its outside remainder and operating hours', async () => {
    const tx = client([
      {
        id: 'partial',
        assetId: asset.id,
        status: 'AVAILABLE',
        startAt: new Date('2099-10-14T02:00:00Z'),
        endAt: new Date('2099-10-15T05:00:00Z'),
        operatingHours: hours,
        currency: 'IDR',
        updatedAt: startAt
      }
    ]);
    const result = await reserveReverseOfferRange(tx, asset, startAt, endAt, 'IDR');
    expect(result.operatingHours).toEqual(hours);
    expect(result.supplySnapshot).toEqual([
      expect.objectContaining({
        startAt: startAt.toISOString(),
        endAt: '2099-10-15T05:00:00.000Z',
        currency: 'IDR'
      })
    ]);
    expect(tx.assetAvailability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'CANCELLED' } })
    );
    expect(tx.assetAvailability.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'AVAILABLE', endAt: startAt, operatingHours: hours })
    });
  });

  it('does not bypass operating hours when the requested period needs consolidation', async () => {
    const tx = client([{ status: 'AVAILABLE', startAt, endAt, operatingHours: hours }]);
    await expect(
      reserveReverseOfferRange(tx, asset, new Date('2099-10-15T01:00:00Z'), endAt, 'IDR')
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(tx.assetAvailability.updateMany).not.toHaveBeenCalled();
  });

  it('preserves a calendar tariff override instead of replacing it with the listing default', async () => {
    const tx = client([
      {
        id: 'slot',
        assetId: asset.id,
        status: 'AVAILABLE',
        startAt,
        endAt,
        priceAmount: 200000,
        currency: 'IDR'
      }
    ]);
    const result = await reserveReverseOfferRange(tx, asset, startAt, endAt, 'IDR');
    expect(result.priceAmount).toBe(200000);
  });

  it('allows consolidating adjacent AVAILABLE windows with different direct-rental rates', async () => {
    const mid = new Date('2099-10-15T06:00:00Z');
    const tx = client([
      {
        id: 'weekday',
        assetId: asset.id,
        status: 'AVAILABLE',
        startAt,
        endAt: mid,
        priceAmount: 150000,
        currency: 'IDR',
        updatedAt: startAt
      },
      {
        id: 'weekend',
        assetId: asset.id,
        status: 'AVAILABLE',
        startAt: mid,
        endAt,
        priceAmount: 250000,
        currency: 'IDR',
        updatedAt: startAt
      }
    ]);
    const result = await reserveReverseOfferRange(tx, asset, startAt, endAt, 'IDR');
    expect(result.status).toBe('RESERVED');
    expect(result.supplySnapshot).toHaveLength(2);
  });

  it('converts a database exclusion conflict into a recoverable 409', async () => {
    const tx = client();
    tx.assetAvailability.create.mockRejectedValue(
      new Error('asset_availabilities_no_active_schedule_overlap')
    );
    await expect(reserveReverseOfferRange(tx, asset, startAt, endAt, 'IDR')).rejects.toMatchObject({
      statusCode: 409
    });
  });
});
