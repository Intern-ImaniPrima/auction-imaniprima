const { z } = require('zod');

const {
  STORAGE_CLEANUP_LIMITS,
  STORAGE_CLEANUP_MODES,
  STORAGE_CLEANUP_NAMESPACES,
  STORAGE_CLEANUP_RUN_STATUSES,
  STORAGE_CLEANUP_TRIGGERS
} = require('../../constants/storage-cleanup');

const storageCleanupBodySchema = z.object({
  namespace: z.enum(Object.values(STORAGE_CLEANUP_NAMESPACES)),
  minimumAgeHours: z.coerce
    .number()
    .min(STORAGE_CLEANUP_LIMITS.MANUAL_MINIMUM_AGE_HOURS)
    .max(STORAGE_CLEANUP_LIMITS.MAXIMUM_AGE_HOURS)
    .optional(),
  batchSize: z.coerce.number().int().min(1).max(STORAGE_CLEANUP_LIMITS.MANUAL_MAXIMUM_BATCH_SIZE).optional()
});

const listStorageCleanupRunsQuerySchema = z.object({
  namespace: z.enum(Object.values(STORAGE_CLEANUP_NAMESPACES)).optional(),
  mode: z.enum(Object.values(STORAGE_CLEANUP_MODES)).optional(),
  trigger: z.enum(Object.values(STORAGE_CLEANUP_TRIGGERS)).optional(),
  status: z.enum(Object.values(STORAGE_CLEANUP_RUN_STATUSES)).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

module.exports = {
  listStorageCleanupRunsQuerySchema,
  storageCleanupBodySchema
};
