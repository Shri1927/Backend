import { z } from 'zod';

export const ALLOWLISTED_EVENTS = [
  'app_opened',
  'app_backgrounded',
  'market_overview_viewed',
  'sif_explorer_viewed',
  'fund_details_viewed',
  'nav_analytics_viewed',
  'fund_comparison_used',
  'report_downloaded',
  'profile_updated',
];

const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
const MAX_PAST_SKEW_MS = 30 * 24 * 60 * 60 * 1000;

export const singleEventSchema = z
  .object({
    eventId: z.string().uuid(),
    eventName: z.enum(ALLOWLISTED_EVENTS),
    screenName: z.string().trim().max(100).optional(),
    platform: z.enum(['ANDROID', 'IOS']).optional(),
    occurredAt: z.coerce.date().refine((d) => {
      const now = Date.now();
      return d.getTime() <= now + MAX_FUTURE_SKEW_MS && d.getTime() >= now - MAX_PAST_SKEW_MS;
    }, 'Event timestamp is outside permitted skew window.'),
    durationSeconds: z.number().int().min(0).max(86400).optional(),
  })
  .strict();

export const batchEventsSchema = z
  .object({
    events: z.array(singleEventSchema).min(1).max(100),
  })
  .strict();

