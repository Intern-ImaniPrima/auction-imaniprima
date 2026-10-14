const { z } = require('zod');
const HttpError = require('../../utils/http-error');

const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const operatingHoursSchema = z
  .object({
    timeZone: z.literal('Asia/Jakarta'),
    daysOfWeek: z
      .array(z.number().int().min(1).max(7))
      .min(1)
      .max(7)
      .refine((days) => new Set(days).size === days.length, 'Operating days must be unique'),
    opensAt: clock,
    closesAt: clock
  })
  .strict()
  .refine((hours) => hours.closesAt > hours.opensAt, {
    path: ['closesAt'],
    message: 'Closing time must be after opening time on the same day'
  });

const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

function localParts(date) {
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    key: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1,
    minute:
      Number(parts.hour) * 60 +
      Number(parts.minute) +
      Number(parts.second) / 60 +
      date.getUTCMilliseconds() / 60000
  };
}

function assertOperatingRange(hours, startAt, endAt) {
  if (!hours) return;
  const parsed = operatingHoursSchema.safeParse(hours);
  if (!parsed.success) throw new HttpError(409, 'Operating hours are invalid; contact the seller');
  const start = localParts(startAt);
  const end = localParts(endAt);
  const minutes = (value) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
  if (
    start.key !== end.key ||
    !hours.daysOfWeek.includes(start.weekday) ||
    start.minute < minutes(hours.opensAt) ||
    end.minute > minutes(hours.closesAt)
  ) {
    throw new HttpError(409, 'Jadwal sewa harus berada dalam satu sesi jam operasional Seller.');
  }
}

function assertOperatingWindow(hours, startAt, endAt) {
  if (!hours) return;
  if (!operatingHoursSchema.safeParse(hours).success) throw new HttpError(400, 'Invalid operating hours');
  for (let day = 0; day < 8; day++) {
    const parts = localParts(new Date(startAt.getTime() + day * 86400000));
    if (!hours.daysOfWeek.includes(parts.weekday)) continue;
    const start = new Date(`${parts.key}T${hours.opensAt}:00+07:00`);
    const end = new Date(`${parts.key}T${hours.closesAt}:00+07:00`);
    if (Math.max(startAt.getTime(), start.getTime()) < Math.min(endAt.getTime(), end.getTime())) return;
  }
  throw new HttpError(400, 'Periode ketersediaan tidak memuat sesi jam operasional yang dipilih.');
}

module.exports = { assertOperatingRange, assertOperatingWindow, operatingHoursSchema };
