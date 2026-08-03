const { z } = require('zod');

const ROLES = require('../../constants/roles');

const normalizedEmail = z.string().trim().toLowerCase().email().max(180);

const password = z
  .string()
  .min(8, 'Password must contain at least 8 characters')
  .max(72, 'Password cannot exceed 72 characters');

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: normalizedEmail,
  password,
  phone: z.string().trim().min(5).max(30).optional(),
  role: z.enum([ROLES.BUYER, ROLES.VENDOR]).optional().default(ROLES.BUYER)
});

const loginSchema = z.object({
  email: normalizedEmail,
  password: z.string().min(1, 'Password is required')
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required')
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

module.exports = {
  confirmEmailVerificationSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  refreshSchema,
  registerSchema,
  requestEmailVerificationSchema,
  resetPasswordSchema
};
