const { captureSupply, restoreSupplyData } = require('../availability-supply-snapshot');
const at = (hour) => new Date(`2099-01-01T${String(hour).padStart(2, '0')}:00:00Z`);
const reservation = { assetId: 'asset', startAt: at(9), endAt: at(12) };
const hours = {
  timeZone: 'Asia/Jakarta',
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  opensAt: '09:00',
  closesAt: '17:00'
};
const supply = {
  startAt: at(8),
  endAt: at(10),
  priceAmount: '150000.25',
  currency: 'IDR',
  notes: 'Original supply',
  operatingHours: hours
};

it('captures only consumed published supply, retaining exact money, notes and operating hours', () => {
  const snapshot = captureSupply([supply], at(9), at(12));
  expect(snapshot).toEqual([{ ...supply, startAt: at(9).toISOString(), endAt: at(10).toISOString() }]);
  expect(restoreSupplyData(snapshot, reservation)).toEqual([
    { ...supply, assetId: 'asset', status: 'AVAILABLE', startAt: at(9) }
  ]);
});
it('never manufactures supply for a private offer without a public calendar', () => {
  expect(captureSupply([], at(9), at(12))).toEqual([]);
  expect(restoreSupplyData([], reservation)).toEqual([]);
});
it('clips both ends and preserves a gap between independently published windows', () => {
  const snapshot = captureSupply(
    [
      { ...supply, endAt: at(10) },
      { ...supply, startAt: at(11), endAt: at(13) }
    ],
    at(9),
    at(12)
  );
  expect(restoreSupplyData(snapshot, reservation).map((w) => [+w.startAt, +w.endAt])).toEqual([
    [+at(9), +at(10)],
    [+at(11), +at(12)]
  ]);
});
it('keeps null rates and omits null JSON when creating restored availability', () => {
  const snapshot = captureSupply(
    [{ ...supply, priceAmount: null, operatingHours: null, notes: null }],
    at(9),
    at(12)
  );
  expect(restoreSupplyData(snapshot, reservation)[0]).toMatchObject({ priceAmount: null, notes: null });
  expect(restoreSupplyData(snapshot, reservation)[0]).not.toHaveProperty('operatingHours');
});
it.each([null, {}, [{ startAt: 'invalid' }]])(
  'rejects malformed persisted provenance instead of opening supply',
  (snapshot) => {
    expect(() => restoreSupplyData(snapshot, reservation)).toThrow('Asal ketersediaan tidak valid');
  }
);
it.each([{ startAt: at(8).toISOString() }, { endAt: at(13).toISOString() }, { endAt: at(9).toISOString() }])(
  'rejects fragments outside the held range or with no duration: %j',
  (change) => {
    const snapshot = captureSupply([supply], at(9), at(12));
    expect(() => restoreSupplyData([{ ...snapshot[0], ...change }], reservation)).toThrow(
      'tidak sesuai rentang'
    );
  }
);
it('rejects overlapping fragments and unrecognized persisted keys', () => {
  const snapshot = captureSupply([supply], at(9), at(12));
  expect(() => restoreSupplyData([...snapshot, ...snapshot], reservation)).toThrow('tidak sesuai rentang');
  expect(() => restoreSupplyData([{ ...snapshot[0], assetId: 'other' }], reservation)).toThrow('tidak valid');
});
