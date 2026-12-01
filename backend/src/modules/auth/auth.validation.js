const { z } = require('zod');

const ROLES = require('../../constants/roles');

const normalizedEmail = z.string().trim().toLowerCase().email().max(180);
const mfaCode = z
  .string()
  .trim()
  .regex(/^(?:\d{6}|[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{8}){3})$/, 'Enter an authenticator or recovery code');

const password = z
  .string()
  .refine((value) => [...value].length >= 8, 'Password must contain at least 8 characters')
  .refine((value) => /[0-9]/.test(value), 'Password must contain a number')
  .refine((value) => /[\p{P}\p{S}]/u.test(value), 'Password must contain a symbol')
  .max(72, 'Password cannot be used. Choose another password')
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 72,
    'Password cannot be used. Choose another password'
  );

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: normalizedEmail,
  password,
  phone: z.string().trim().min(5).max(30).optional(),
  role: z.enum([ROLES.BUYER, ROLES.VENDOR]).optional().default(ROLES.BUYER)
});

const loginSchema = z.object({
  email: normalizedEmail,
  password: z
    .string()
    .min(1, 'Password is required')
    .max(72, 'Password cannot be used. Choose another password')
    .refine(
      (value) => Buffer.byteLength(value, 'utf8') <= 72,
      'Password cannot be used. Choose another password'
    ),
  mfaCode: mfaCode.optional()
});

const mfaSetupSchema = loginSchema.pick({ password: true });
const mfaConfirmSchema = z.object({ code: z.string().regex(/^\d{6}$/) });
const mfaChangeSchema = mfaSetupSchema.extend({ code: mfaCode });

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required').max(4096)
});

const logoutSchema = refreshSchema;

const requestEmailVerificationSchema = z.object({
  email: normalizedEmail
});

const confirmEmailVerificationSchema = z.object({
  token: z.string().trim().min(32, 'Email verification token is required').max(512)
});

const forgotPasswordSchema = z.object({
  email: normalizedEmail
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(32, 'Password reset token is required').max(512),
  password
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Masukkan password saat ini').max(72),
    newPassword: password
  })
  .strict()
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'Password baru harus berbeda dari password saat ini'
  });

module.exports = {
  changePasswordSchema,
  mfaSetupSchema,
  mfaConfirmSchema,
  mfaChangeSchema,
  confirmEmailVerificationSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  requestEmailVerificationSchema,
  resetPasswordSchema
};
