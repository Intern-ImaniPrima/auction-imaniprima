const { createBidSchema } = require('../bid.validation');
const { buildOfferSnapshot, resolveOfferSchedule } = require('../reverse-offer');
const body = { auctionId: '44444444-4444-4444-8444-444444444444', amount: 500 };

describe('Reverse proposal contract', () => {
  it.each([
    { offeredStartAt: '2099-10-20T02:00:00Z' },
    { offeredEndAt: '2099-10-20T10:00:00Z' },
    { offeredStartAt: 'invalid', offeredEndAt: '2099-10-20T10:00:00Z' },
    { offeredStartAt: '2099-10-20T10:00:00Z', offeredEndAt: '2099-10-20T02:00:00Z' }
  ])('rejects an incomplete or invalid alternative schedule: %j', (dates) => {
    expect(createBidSchema.safeParse({ ...body, ...dates }).success).toBe(false);
  });

  it('does not allow an alternative service window to begin before the bidding deadline', () => {
    expect(() =>
      resolveOfferSchedule(
        { offeredStartAt: new Date('2099-10-19T02:00Z'), offeredEndAt: new Date('2099-10-21T02:00Z') },
        { auctionType: 'REVERSE', endAt: new Date('2099-10-20T02:00Z') }
      )
    ).toThrow('bidding deadline');
  });

  it('does not allow an adjusted window on a forward auction', () => {
    expect(() => resolveOfferSchedule({ offeredStartAt: new Date() }, { auctionType: 'FORWARD' })).toThrow(
      'reverse auction'
    );
  });

  it('keeps the actual catalogue specification rather than replacing it with buyer requirements', () => {
    const asset = {
      name: 'Ruang kecil',
      attributeValues: [{ categoryAttributeId: 'capacity', value: 5, normalizedNumber: 5 }]
    };
    const request = {
      requestedAttributeValues: [
        {
          categoryAttributeId: 'capacity',
          value: 50,
          normalizedNumber: 50,
          categoryAttribute: { label: 'Kapasitas', attributeType: { valueType: 'NUMBER' } }
        }
      ]
    };
    const snapshot = buildOfferSnapshot(asset, request, 'Alternatif ruang kecil untuk lima peserta saja.');
    expect(snapshot.attributes).toEqual([
      { categoryAttributeId: 'capacity', label: 'Kapasitas', requested: 50, offered: 5, needsReview: true }
    ]);
  });
});
