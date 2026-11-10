const { z } = require('zod');
const HttpError = require('../../utils/http-error');
const { isMoney } = require('../../utils/money');
const { operatingHoursSchema } = require('./operating-hours');

const fragmentSchema = z
  .object({
    startAt: z.iso.datetime(),
    endAt: z.iso.datetime(),
    priceAmount: z
      .string()
      .nullable()
      .refine((value) => value === null || isMoney(value, true)),
    currency: z.string().regex(/^[A-Z]{3}$/),
    notes: z.string().max(1000).nullable(),
    operatingHours: operatingHoursSchema.nullable()
  })
  .strict();
const snapshotSchema = z.array(fragmentSchema);

function captureSupply(windows, startAt, endAt) {
  return snapshotSchema.parse(
    windows.map((window) => ({
      startAt: new Date(Math.max(+window.startAt, +startAt)).toISOString(),
      endAt: new Date(Math.min(+window.endAt, +endAt)).toISOString(),
      priceAmount: window.priceAmount == null ? null : String(window.priceAmount),
      currency: window.currency,
      notes: window.notes || null,
      operatingHours: window.operatingHours || null
    }))
  );
}

function restoreSupplyData(snapshot, reservation) {
  const parsed = snapshotSchema.safeParse(snapshot);
  if (!parsed.success) throw new HttpError(409, 'Asal ketersediaan tidak valid. Hubungi Admin.');
  const windows = parsed.data
    .map((window) => ({
      ...window,
      startAt: new Date(window.startAt),
      endAt: new Date(window.endAt)
    }))
    .sort((left, right) => left.startAt - right.startAt);
  let previousEnd = +reservation.startAt;
  for (const window of windows) {
    if (+window.startAt < previousEnd || window.endAt > reservation.endAt || window.endAt <= window.startAt)
      throw new HttpError(409, 'Asal ketersediaan tidak sesuai rentang reservasi. Hubungi Admin.');
    previousEnd = +window.endAt;
  }
  return windows.map(({ operatingHours, ...window }) => ({
    ...window,
    assetId: reservation.assetId,
    status: 'AVAILABLE',
    ...(operatingHours ? { operatingHours } : {})
  }));
}

module.exports = { captureSupply, restoreSupplyData };
