const { createBidSchema } = require('../bid.validation');
const { buildOfferSnapshot, resolveOfferSchedule } = require('../reverse-offer');
const body = { auctionId: '44444444-4444-4444-8444-444444444444', amount: 500 };

describe('Reverse proposal contract', () => {
  it('shows SINGLE_SELECT deviations instead of accepting substring matches', () => {
    const requestedAttributeValues = [
      {
        categoryAttributeId: 'truck',
        value: 'CDD',
        categoryAttribute: {
          label: 'Jenis',
          attributeType: { valueType: 'SINGLE_SELECT' }
        }
      }
    ];
    const snapshot = buildOfferSnapshot(
      { name: 'Truk', attributeValues: [{ categoryAttributeId: 'truck', value: 'CDD_LONG' }] },
      { requestedAttributeValues }
    );
    expect(snapshot.attributes[0].needsReview).toBe(true);
    expect(
      buildOfferSnapshot(
        { name: 'Truk', attributeValues: [{ categoryAttributeId: 'truck', value: 'cdd' }] },
        { requestedAttributeValues }
      ).attributes[0].needsReview
    ).toBe(false);
  });
  it('does not flag an explicit no-preference requirement but preserves the actual offered specification', () => {
    const request = {
      requestedAttributeValues: [
        {
          categoryAttributeId: 'brand',
          value: { preference: 'ANY' },
          categoryAttribute: { label: 'Merek', attributeType: { valueType: 'TEXT' } }
        }
      ]
    };
    const snapshot = buildOfferSnapshot(
      { name: 'Truk', attributeValues: [{ categoryAttributeId: 'brand', value: 'Hino' }] },
      request
    );
    expect(snapshot.attributes[0]).toEqual(
      expect.objectContaining({ requested: { preference: 'ANY' }, offered: 'Hino', needsReview: false })
    );
    expect(buildOfferSnapshot({ name: 'Truk', attributeValues: [] }, request).attributes[0].needsReview).toBe(
      false
    );
    request.requestedAttributeValues[0].value = 'Bebas';
    expect(
      buildOfferSnapshot(
        { name: 'Truk', attributeValues: [{ categoryAttributeId: 'brand', value: 'Hino' }] },
        request
      ).attributes[0].needsReview
    ).toBe(true);
  });
  it('rejects expired default dates, not only explicit alternatives', () => {
    expect(() =>
      resolveOfferSchedule(
        {},
        {
          auctionType: 'REVERSE',
          endAt: new Date('2000-01-01'),
          serviceRequest: { startAt: new Date('2000-01-02'), endAt: new Date('2000-01-03') }
        }
      )
    ).toThrow('future');
  });
  it('allows the exact deadline and rejects invalid inherited dates', () => {
    const startAt = new Date('2099-10-20T02:17:00Z');
    const endAt = new Date('2099-10-20T10:30:00Z');
    expect(
      resolveOfferSchedule({}, { auctionType: 'REVERSE', endAt: startAt, serviceRequest: { startAt, endAt } })
    ).toEqual({ startAt, endAt });
    expect(() =>
      resolveOfferSchedule({}, { auctionType: 'REVERSE', serviceRequest: { startAt: new Date(NaN), endAt } })
    ).toThrow('after start');
  });
  it('freezes option labels with the offer rather than reading later category edits', () => {
    const options = { values: ['A', 'B'], labels: { A: 'Label saat bid' } };
    const snapshot = buildOfferSnapshot(
      { name: 'Resource', attributeValues: [{ categoryAttributeId: 'type', value: 'A' }] },
      {
        requestedAttributeValues: [
          {
            categoryAttributeId: 'type',
            value: 'A',
            categoryAttribute: { options, label: 'Jenis', attributeType: { valueType: 'SINGLE_SELECT' } }
          }
        ]
      }
    );
    options.labels.A = 'Label baru';
    expect(snapshot.attributes[0].options.labels.A).toBe('Label saat bid');
  });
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
