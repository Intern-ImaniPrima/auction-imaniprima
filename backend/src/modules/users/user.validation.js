const { z } = require('zod');

const ROLES = require('../../constants/roles');
const { USER_STATUSES, USER_VERIFICATION_STATUSES } = require('../../constants/users');

const roleValues = Object.values(ROLES);
const userStatusValues = Object.values(USER_STATUSES);
const verificationStatusValues = Object.values(USER_VERIFICATION_STATUSES);

const listUserQuerySchema = z.object({
  role: z.enum(roleValues).optional(),
  status: z.enum(userStatusValues).optional(),
  verificationStatus: z.enum(verificationStatusValues).optional(),
  search: z.string().trim().min(2).max(120).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

const listUserAuditLogQuerySchema = z
  .object({
    relation: z.enum(['actor', 'entity', 'all']).default('all'),
    action: z.string().trim().min(1).max(120).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20)
  })
  .refine((value) => !value.from || !value.to || value.to >= value.from, {
    path: ['to'],
    message: 'to must be after from'
  });

const updateMeSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(5).max(30).nullable().optional()
  })
  .refine((value) => value.name !== undefined || value.phone !== undefined, {
    message: 'At least one profile field is required'
  });

const updateUserStatusSchema = z.object({
  status: z.enum(userStatusValues)
});

const updateUserRolesSchema = z.object({
  roles: z
    .array(z.enum(roleValues))
    .min(1)
    .max(roleValues.length)
    .refine((roles) => new Set(roles).size === roles.length, {
      message: 'Roles must be unique'
    })
    .refine((roles) => !(roles.includes(ROLES.BUYER) && roles.includes(ROLES.VENDOR)), {
      message: 'Buyer dan Seller harus menggunakan akun terpisah.'
    })
});

const userIdParamsSchema = z.object({
  id: z.string().uuid()
});

module.exports = {
  listUserAuditLogQuerySchema,
  listUserQuerySchema,
  updateMeSchema,
  updateUserRolesSchema,
  updateUserStatusSchema,
  userIdParamsSchema
};
