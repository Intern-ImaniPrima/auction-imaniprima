const { z } = require('zod');
const HttpError = require('./http-error');

const quantitySchema = z.number().int().min(1).max(10000);

function quantityOf(value) {
  const quantity = value ?? 1;
  if (!quantitySchema.safeParse(quantity).success) {
    throw new HttpError(400, 'Jumlah unit harus bilangan bulat antara 1 dan 10.000.');
  }
  return quantity;
}

function assertRequestedQuantity(request, offeredQuantity) {
  const quantity = quantityOf(offeredQuantity);
  const minimum = quantityOf(request?.quantity);
  const maximum = quantityOf(request?.maxQuantity ?? minimum);
  if (maximum < minimum || quantity < minimum || quantity > maximum) {
    throw new HttpError(409, `Jumlah penawaran harus memenuhi kebutuhan ${minimum}-${maximum} unit.`);
  }
  return quantity;
}

function rethrowCapacityError(error) {
  if (error?.message?.includes('rental_inventory_capacity')) {
    throw new HttpError(
      409,
      'Jumlah unit tidak mencukupi atau perubahan stok bertentangan dengan reservasi aktif.'
    );
  }
  throw error;
}

module.exports = { quantitySchema, quantityOf, assertRequestedQuantity, rethrowCapacityError };
