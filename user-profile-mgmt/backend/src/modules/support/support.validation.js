import { z } from 'zod';

export const createSupportSchema = z
  .object({
    category: z.string().trim().min(2).max(100),
    description: z.string().trim().min(5).max(2000),
  })
  .strict();

