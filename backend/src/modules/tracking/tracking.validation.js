const { z } = require('zod');
const { length } = require('@turf/length');

const point = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const route = z
  .array(point)
  .min(2)
  .max(100)
  .refine((coordinates) => {
    const km = length({ type: 'LineString', coordinates });
    return km > 0 && km <= 500;
  }, 'Rute simulasi harus memiliki panjang lebih dari nol dan maksimal 500 km.');
const listTrackingQuery = z.object({
  assetId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  q: z.string().trim().min(1).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});
const createTrackingUnit = z
  .object({
    assetId: z.string().uuid(),
    label: z.string().trim().min(2).max(120),
    routeCoordinates: route,
    durationSeconds: z.number().int().min(60).max(86400).default(300),
    catalogVisible: z.boolean().default(false)
  })
  .strict();
const updateTrackingUnit = z
  .object({
    paused: z.boolean().optional(),
    catalogVisible: z.boolean().optional(),
    routeCoordinates: route.optional(),
    durationSeconds: z.number().int().min(60).max(86400).optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'Pilih perubahan pelacakan.');
const unitParams = z.object({ id: z.string().uuid() });
const targetParams = z.object({
  targetType: z.enum(['AUCTION_ORDER', 'RENTAL_ORDER']),
  targetId: z.string().uuid()
});
const assignTrackingUnit = z.union([
  targetParams.strict(),
  z.object({ targetType: z.null(), targetId: z.null() }).strict()
]);

const trackingPageQuery = listTrackingQuery.pick({ page: true, limit: true });
const readinessTrackingFields = {
  trackingUnitIds: z.array(z.string().uuid()).min(1).max(10000).optional()
};
module.exports = {
  readinessTrackingFields,
  listTrackingQuery,
  trackingPageQuery,
  createTrackingUnit,
  updateTrackingUnit,
  unitParams,
  targetParams,
  assignTrackingUnit
};
