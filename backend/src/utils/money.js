const { Prisma } = require('@prisma/client');
const { z } = require('zod');

const MAX_MONEY = '999999999999.99';

function isMoney(value, allowZero = false) {
  try {
    const amount = new Prisma.Decimal(value);
    return (
      amount.isFinite() &&
      amount.decimalPlaces() <= 2 &&
      (allowZero ? amount.gte(0) : amount.gt(0)) &&
      amount.lte(MAX_MONEY)
    );
  } catch {
    return false;
  }
}

const positiveMoneySchema = z.coerce
  .number()
  .positive()
  .max(Number(MAX_MONEY))
  .refine((value) => isMoney(value), { message: 'Nominal harus memiliki maksimal 2 angka desimal.' });
const nonnegativeMoneySchema = z.coerce
  .number()
  .nonnegative()
  .max(Number(MAX_MONEY))
  .refine((value) => isMoney(value, true), { message: 'Nominal harus memiliki maksimal 2 angka desimal.' });

module.exports = { MAX_MONEY, isMoney, positiveMoneySchema, nonnegativeMoneySchema };
