const { AVAILABILITY_STATUSES } = require('../../../constants/assets');
const { reserveAvailabilityRange } = require('../availability-reservation.service');

function createAvailability(overrides = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    assetId: '22222222-2222-4222-8222-222222222222',
    status: AVAILABILITY_STATUSES.AVAILABLE,
    startAt: new Date('2030-01-01T08:00:00.000Z'),
    endAt: new Date('2030-01-01T18:00:00.000Z'),
    priceAmount: 125000,
    currency: 'IDR',
    notes: 'Business hours',
    updatedAt: new Date('2029-12-01T00:00:00.000Z'),
    ...overrides
  };
}

function createTransaction() {
  return {
    assetAvailability: {
      create: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 })
    }
  };
}

describe('Availability reservation service', () => {
  it('splits both remaining sides around a reserved subrange', async () => {
    const tx = createTransaction();
    const availability = createAvailability();
    const startAt = new Date('2030-01-01T10:00:00.000Z');
    const endAt = new Date('2030-01-01T14:00:00.000Z');

    const result = await reserveAvailabilityRange(tx, availability, startAt, endAt);

    expect(tx.assetAvailability.updateMany).toHaveBeenCalledWith({
      where: {
        id: availability.id,
        status: AVAILABILITY_STATUSES.AVAILABLE,
        updatedAt: availability.updatedAt
      },
      data: {
        status: AVAILABILITY_STATUSES.RESERVED,
        startAt,
        endAt
      }
    });
    expect(tx.assetAvailability.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        startAt: availability.startAt,
        endAt: startAt,
        status: AVAILABILITY_STATUSES.AVAILABLE
      })
    });
    expect(tx.assetAvailability.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        startAt: endAt,
        endAt: availability.endAt,
        status: AVAILABILITY_STATUSES.AVAILABLE
      })
    });
    expect(result).toMatchObject({
      id: availability.id,
      status: AVAILABILITY_STATUSES.RESERVED,
      startAt,
      endAt
    });
  });

  it('only changes status when the complete window is reserved', async () => {
    const tx = createTransaction();
    const availability = createAvailability();

    await reserveAvailabilityRange(tx, availability, availability.startAt, availability.endAt);

    expect(tx.assetAvailability.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: AVAILABILITY_STATUSES.RESERVED
        }
      })
    );
    expect(tx.assetAvailability.create).not.toHaveBeenCalled();
  });

  it('reports contention when the source window changed first', async () => {
    const tx = createTransaction();
    const availability = createAvailability();
    tx.assetAvailability.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      reserveAvailabilityRange(tx, availability, availability.startAt, availability.endAt)
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'Availability is no longer available'
    });

    expect(tx.assetAvailability.create).not.toHaveBeenCalled();
  });
});
