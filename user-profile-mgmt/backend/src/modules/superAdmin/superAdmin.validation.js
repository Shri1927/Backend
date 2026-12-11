import { z } from 'zod';
import {
  E164_INDIA_REGEX,
  isValidName,
  NAME_VALIDATION_MESSAGE,
  normalizeName,
  normalizeMobile,
  normalizeEmail,
} from '../../utils/normalizers.js';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const adminIdParamSchema = z.object({
  adminId: z.string().uuid(),
});

export const userIdParamSchema = z.object({
  userId: z.string().uuid(),
});

export const createVbAdminSchema = z
  .object({
    fullName: z
      .string()
      .transform(normalizeName)
      .refine((v) => isValidName(v), NAME_VALIDATION_MESSAGE),
    emailAddress: z
      .string()
      .transform(normalizeEmail)
      .refine((v) => z.string().email().safeParse(v).success, 'Valid email required.'),
    mobileNumber: z
      .string()
      .transform(normalizeMobile)
      .refine((v) => E164_INDIA_REGEX.test(v), 'Valid Indian mobile number required.'),
    permissionOverrides: z
      .array(
        z
          .object({
            code: z.string().trim().min(1).max(100),
            allowed: z.boolean(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const updateVbAdminSchema = z
  .object({
    fullName: z
      .string()
      .transform(normalizeName)
      .refine((v) => isValidName(v), NAME_VALIDATION_MESSAGE)
      .optional(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const resetMfaSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    recentMfaProof: z.string().min(16),
  })
  .strict();

export const reasonOnlySchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const replacePermissionsSchema = z
  .object({
    permissions: z
      .array(
        z
          .object({
            code: z.string().trim().min(1).max(100),
            allowed: z.boolean(),
          })
          .strict(),
      )
      .min(0),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const dateRangeQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const auditLogQuerySchema = paginationQuerySchema.extend({
  actorId: z.string().uuid().optional(),
  action: z.string().trim().max(100).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const loginAttemptsQuerySchema = paginationQuerySchema.extend({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  outcome: z.enum(['SUCCESS', 'FAILURE']).optional(),
});

export const securityEventsQuerySchema = paginationQuerySchema.extend({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  category: z.string().trim().max(100).optional(),
});

export const superAdminUsersQuerySchema = paginationQuerySchema.extend({
  userCode: z.string().trim().max(30).optional(),
});

export const revokeSessionsSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    recentMfaProof: z.string().min(16),
  })
  .strict();

export const superAdminSupportQuerySchema = paginationQuerySchema.extend({
  category: z.string().trim().max(100).optional(),
});

