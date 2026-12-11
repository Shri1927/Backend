import { z } from 'zod';
import {
  isValidName,
  NAME_VALIDATION_MESSAGE,
  normalizeName,
} from '../../utils/normalizers.js';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const userIdParamSchema = z.object({
  userId: z.string().uuid(),
});

export const reportIdParamSchema = z.object({
  reportId: z.string().uuid(),
});

export const supportIdParamSchema = z.object({
  supportId: z.string().uuid(),
});

export const requestIdParamSchema = z.object({
  requestId: z.string().uuid(),
});

export const dateRangeOptionalSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export const dateRangeRequiredSchema = z.object({
  from: z.coerce.date(),
  to: z.coerce.date(),
  grain: z.enum(['day', 'week', 'month']).default('day'),
});

export const recentUsersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const userDirectoryQuerySchema = paginationQuerySchema.extend({
  search: z.string().trim().max(100).optional(),
  platform: z.enum(['ANDROID', 'IOS']).optional(),
  registeredFrom: z.coerce.date().optional(),
  registeredTo: z.coerce.date().optional(),
  lastLoginFrom: z.coerce.date().optional(),
  lastLoginTo: z.coerce.date().optional(),
  appVersion: z.string().trim().max(30).optional(),
  sortBy: z.enum(['createdAt', 'lastLoginAt', 'fullName', 'userCode']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const updateUserProfileSchema = z
  .object({
    fullName: z
      .string()
      .transform(normalizeName)
      .refine((v) => isValidName(v), NAME_VALIDATION_MESSAGE),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const sensitiveSearchSchema = z
  .object({
    field: z.enum(['pan', 'mobile', 'email']),
    value: z.string().trim().min(3).max(150),
    pagination: paginationQuerySchema.optional(),
  })
  .strict();

export const generateReportSchema = z
  .object({
    reportType: z.enum(['directory', 'registrations', 'growth', 'usage', 'platform', 'features']),
    format: z.enum(['CSV', 'XLSX', 'PDF']),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    filters: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const supportListQuerySchema = paginationQuerySchema.extend({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  category: z.string().trim().max(100).optional(),
});

export const createUserSupportSchema = z
  .object({
    category: z.string().trim().min(2).max(100),
    description: z.string().trim().min(5).max(2000),
  })
  .strict();

export const updateSupportSchema = z
  .object({
    resolutionNotes: z.string().trim().max(2000).optional(),
    resolved: z.boolean().optional(),
  })
  .strict();

export const recoveryAssistanceSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const adminPrivacyListQuerySchema = paginationQuerySchema.extend({
  requestType: z.enum(['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAWAL']).optional(),
});

export const resolvePrivacySchema = z
  .object({
    resolution: z.enum(['APPROVED', 'REJECTED', 'COMPLETED']),
    notes: z.string().trim().min(3).max(2000),
    recentMfaProof: z.string().min(16),
  })
  .strict();

