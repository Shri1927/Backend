import { z } from 'zod';
import {
  E164_INDIA_REGEX,
  normalizeName,
  normalizeMobile,
  normalizeEmail,
} from '../../utils/normalizers.js';

const passwordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters long.')
  .max(128, 'Password must not exceed 128 characters.');

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const updateProfileSchema = z
  .object({
    fullName: z
      .string()
      .transform(normalizeName)
      .refine((v) => v.length >= 2 && v.length <= 200, 'Full name must be between 2 and 200 characters.'),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1),
  })
  .strict()
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const changeMobileRequestSchema = z
  .object({
    newMobileNumber: z
      .string()
      .transform(normalizeMobile)
      .refine((v) => E164_INDIA_REGEX.test(v), 'Valid Indian mobile number is required.'),
    currentPassword: z.string().min(1).max(128),
  })
  .strict();

export const changeMobileVerifySchema = z
  .object({
    challengeId: z.string().uuid(),
    otp: z.string().regex(/^[0-9]{6}$/, 'OTP must be 6 digits.'),
  })
  .strict();

export const challengeIdSchema = z
  .object({
    challengeId: z.string().uuid(),
  })
  .strict();

export const changeEmailRequestSchema = z
  .union([
    z
      .object({
        stage: z.literal('CURRENT').optional(),
        currentPassword: z.string().min(1).max(128),
      })
      .strict(),
    z
      .object({
        stage: z.literal('NEW').optional(),
        newEmailAddress: z
          .string()
          .transform(normalizeEmail)
          .refine((v) => z.string().email().safeParse(v).success, 'Valid email address is required.'),
        currentEmailProof: z.string().min(16),
      })
      .strict(),
  ]);

export const verifyEmailSchema = z
  .object({
    challengeId: z.string().uuid(),
    otp: z.string().regex(/^[0-9]{6}$/, 'Verification code must be 6 digits.'),
    currentEmailProof: z.string().min(16).optional(),
  })
  .strict();

export const updatePreferencesSchema = z
  .object({
    language: z.enum(['en', 'hi']).optional(),
    notifications: z
      .object({
        marketUpdates: z.boolean().optional(),
        researchUpdates: z.boolean().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const sessionIdParamSchema = z.object({
  sessionId: z.string().uuid(),
});

