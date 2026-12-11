import { z } from 'zod';

export const uuidParamSchema = (key) =>
  z.object({
    [key]: z.string().uuid(),
  });

export const createGmailAccountSchema = z.object({
  accountName: z.string().trim().min(2).max(120),
  gmailAddress: z.string().trim().email().max(255),
  authMethod: z.enum(['IMAP_APP_PASSWORD', 'GMAIL_OAUTH_READONLY']).default('IMAP_APP_PASSWORD'),
  appPassword: z.string().min(4).max(255),
  isActive: z.boolean().optional().default(false),
});

export const updateGmailAccountSchema = z.object({
  accountName: z.string().trim().min(2).max(120).optional(),
  appPassword: z.string().min(4).max(255).optional(),
  isActive: z.boolean().optional(),
});

export const createReportSourceSchema = z.object({
  gmailAccountId: z.string().uuid(),
  sourceName: z.string().trim().min(2).max(120),
  providerName: z.string().trim().min(2).max(60),
  authorizedSenders: z.array(z.string().trim().email()).min(1).max(20),
  subjectPattern: z.string().trim().max(255).optional().default(''),
  attachmentPattern: z.string().trim().max(255).optional().default('*.zip'),
  reportType: z.string().trim().min(2).max(80),
  zipPassword: z.string().min(1).max(255).optional(),
  mappingProfileId: z.string().uuid().nullable().optional(),
  syncIntervalMinutes: z.coerce.number().int().min(1).max(1440).optional().default(5),
  historicalStartDate: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable().optional(),
  isActive: z.boolean().optional().default(false),
});

export const updateReportSourceSchema = z.object({
  sourceName: z.string().trim().min(2).max(120).optional(),
  authorizedSenders: z.array(z.string().trim().email()).min(1).max(20).optional(),
  subjectPattern: z.string().trim().max(255).optional(),
  attachmentPattern: z.string().trim().max(255).optional(),
  zipPassword: z.string().min(1).max(255).optional(),
  mappingProfileId: z.string().uuid().nullable().optional(),
  syncIntervalMinutes: z.coerce.number().int().min(1).max(1440).optional(),
  isActive: z.boolean().optional(),
});

export const createMappingProfileSchema = z.object({
  providerCode: z.string().trim().min(2).max(60),
  reportType: z.string().trim().min(2).max(80),
  profileName: z.string().trim().min(2).max(120),
  dbfColumnSignature: z.array(z.string().trim().min(1)).min(1),
  fieldMappings: z.record(z.string().min(1), z.string().min(1)),
  requiredFields: z.array(z.string().trim().min(1)).optional().default([]),
  normalizationRules: z.record(z.string(), z.unknown()).optional().default({}),
  allowedTxnTypes: z.array(z.string().trim().min(1)).optional().default([]),
  isActive: z.boolean().optional().default(true),
});

export const importJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(['PENDING', 'PROCESSING', 'COMPLETED', 'PARTIAL', 'FAILED']).optional(),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
