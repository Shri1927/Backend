import { z } from 'zod';

export const clientTransactionsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  amcCode: z.string().trim().max(40).optional(),
  schemeCode: z.string().trim().max(60).optional(),
  folioId: z.string().uuid().optional(),
  txnType: z.string().trim().max(60).optional(),
  fromDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  toDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const vbImportJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
