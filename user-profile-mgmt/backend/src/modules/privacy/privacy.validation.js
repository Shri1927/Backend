import { z } from 'zod';

export const createPrivacyRequestSchema = z
  .object({
    requestType: z.enum(['ACCESS', 'CORRECTION', 'ERASURE', 'WITHDRAWAL']),
    details: z.string().trim().max(2000).optional(),
    currentPassword: z.string().min(1).max(128),
  })
  .strict();

export const createConsentSchema = z
  .object({
    documentId: z.string().uuid(),
    purposeCode: z.string().trim().min(1).max(100),
    decision: z.enum(['ACKNOWLEDGED', 'ACCEPTED', 'WITHDRAWN']),
  })
  .strict();

export const legalDocumentsQuerySchema = z.object({
  locale: z.string().trim().max(10).optional(),
});

