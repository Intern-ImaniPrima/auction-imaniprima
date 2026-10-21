const { z } = require('zod');
const HttpError = require('./http-error');
const { quantitySchema, quantityOf } = require('./rental-quantity');

const quantityPeriodsSchema = z
  .array(
    z
      .object({
        startAt: z.iso.datetime({ offset: true }),
        endAt: z.iso.datetime({ offset: true }),
        quantity: quantitySchema
      })
      .strict()
  )
  .min(1)
  .max(60);

function normalizePeriods(periods, startAt, endAt, quantity) {
  if (periods == null) return null;
  const parsed = quantityPeriodsSchema.safeParse(periods);
  if (!parsed.success)
    throw new HttpError(
      400,
      'Rincian jumlah harus berisi 1-60 periode dengan waktu ISO dan jumlah unit yang valid.'
    );
  let cursor = +new Date(startAt);
  const normalized = [];
  for (const period of parsed.data) {
    const begins = +new Date(period.startAt);
    const ends = +new Date(period.endAt);
    if (!Number.isFinite(cursor) || begins !== cursor || ends <= begins) {
      throw new HttpError(
        400,
        'Periode harus berurutan, tanpa jeda atau tumpang tindih, dan mencakup seluruh jadwal.'
      );
    }
    const last = normalized.at(-1);
    if (last?.quantity === period.quantity) last.endAt = new Date(ends).toISOString();
    else
      normalized.push({
        startAt: new Date(begins).toISOString(),
        endAt: new Date(ends).toISOString(),
        quantity: period.quantity
      });
    cursor = ends;
  }
  if (cursor !== +new Date(endAt))
    throw new HttpError(400, 'Rincian periode harus berakhir tepat pada akhir jadwal.');
  const peak = Math.max(...normalized.map((period) => period.quantity));
  if (quantity != null && quantityOf(quantity) !== peak)
    throw new HttpError(400, 'Jumlah ringkasan harus sama dengan jumlah tertinggi dalam rincian periode.');
  return normalized;
}

function requestPeriodData(payload, existing = {}) {
  const periods = payload.quantityPeriods === undefined ? existing.quantityPeriods : payload.quantityPeriods;
  if (periods == null) return payload.quantityPeriods === null ? { quantityPeriods: null } : {};
  if ((payload.maxQuantity === undefined ? existing.maxQuantity : payload.maxQuantity) != null) {
    throw new HttpError(400, 'Jumlah maksimum tidak digunakan bersama rincian jumlah per periode.');
  }
  const normalized = normalizePeriods(
    periods,
    payload.startAt ?? existing.startAt,
    payload.endAt ?? existing.endAt,
    payload.quantity
  );
  return { quantityPeriods: normalized, quantity: Math.max(...normalized.map((period) => period.quantity)) };
}

function offerPeriods(request, schedule, quantity) {
  if (!request?.quantityPeriods) return null;
  const periods = normalizePeriods(request.quantityPeriods, request.startAt, request.endAt, request.quantity);
  if (+schedule.endAt - +schedule.startAt !== +request.endAt - +request.startAt) {
    throw new HttpError(
      400,
      'Penawaran dengan rincian periode hanya boleh menggeser jadwal tanpa mengubah durasi.'
    );
  }
  if (quantity != null && quantityOf(quantity) !== request.quantity)
    throw new HttpError(409, 'Penawaran harus memenuhi seluruh rincian jumlah per periode.');
  const delta = +schedule.startAt - +request.startAt;
  return periods.map((period) => ({
    ...period,
    startAt: new Date(+new Date(period.startAt) + delta).toISOString(),
    endAt: new Date(+new Date(period.endAt) + delta).toISOString()
  }));
}

// Each quantity layer stays on hire through adjacent periods; only arrivals/returns get padding.
function periodRuns(periods, before = 0, after = 0) {
  const levels = [...new Set(periods.map((period) => period.quantity))].sort((a, b) => a - b);
  const runs = [];
  let previous = 0;
  for (const level of levels) {
    let start = null;
    let end;
    const flush = () => {
      if (start === null) return;
      runs.push({
        startAt: new Date(start - before * 60000),
        endAt: new Date(end + after * 60000),
        quantity: level - previous
      });
      start = null;
    };
    for (const period of periods) {
      if (period.quantity < level) {
        flush();
        continue;
      }
      if (start === null) start = +new Date(period.startAt);
      end = +new Date(period.endAt);
    }
    flush();
    previous = level;
  }
  return runs;
}

function serializePeriods(value) {
  return value?.quantityPeriods ? { quantityPeriods: value.quantityPeriods } : {};
}

module.exports = {
  quantityPeriodsSchema,
  normalizePeriods,
  requestPeriodData,
  offerPeriods,
  periodRuns,
  serializePeriods
};
