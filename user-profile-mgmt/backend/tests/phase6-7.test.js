import { describe, it, expect } from 'vitest';
import { sanitizeSpreadsheetCell } from '../src/modules/vbAdmin/vbAdmin.service.js';
import {
  userDirectoryQuerySchema,
  sensitiveSearchSchema,
  generateReportSchema,
  resolvePrivacySchema,
} from '../src/modules/vbAdmin/vbAdmin.validation.js';
import {
  singleEventSchema,
  batchEventsSchema,
} from '../src/modules/analytics/analytics.validation.js';

describe('Phase 6: VB Admin & report security', () => {
  it('sanitizes spreadsheet formula injection prefixes', () => {
    expect(sanitizeSpreadsheetCell('=CMD|"/C calc"!A0')).toBe("'=CMD|\"/C calc\"!A0");
    expect(sanitizeSpreadsheetCell('+1+1')).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell('-1+1')).toBe("'-1+1");
    expect(sanitizeSpreadsheetCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell('Normal Name')).toBe('Normal Name');
  });

  it('validates directory query, sensitive search, report generation, and privacy resolution', () => {
    expect(userDirectoryQuerySchema.safeParse({ platform: 'ANDROID', page: '2' }).success).toBe(true);
    expect(sensitiveSearchSchema.safeParse({ field: 'pan', value: 'ABCDE1234F' }).success).toBe(true);
    expect(generateReportSchema.safeParse({ reportType: 'directory', format: 'XLSX' }).success).toBe(true);
    expect(
      resolvePrivacySchema.safeParse({
        resolution: 'APPROVED',
        notes: 'Verified identity and erased user data.',
        recentMfaProof: 'mfa-proof-at-least-16-chars',
      }).success,
    ).toBe(true);
  });
});

describe('Phase 7: Analytics event validation', () => {
  const validEvent = {
    eventId: '11111111-1111-4111-8111-111111111111',
    eventName: 'sif_explorer_viewed',
    platform: 'IOS',
    occurredAt: new Date().toISOString(),
    durationSeconds: 45,
  };

  it('accepts allowlisted events and rejects unknown event names or extreme skew', () => {
    expect(singleEventSchema.safeParse(validEvent).success).toBe(true);
    expect(
      singleEventSchema.safeParse({ ...validEvent, eventName: 'arbitrary_custom_event' }).success,
    ).toBe(false);
    expect(
      singleEventSchema.safeParse({
        ...validEvent,
        occurredAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      }).success,
    ).toBe(false);
  });

  it('caps batch ingestion at 100 events', () => {
    expect(batchEventsSchema.safeParse({ events: [validEvent] }).success).toBe(true);
    expect(batchEventsSchema.safeParse({ events: [] }).success).toBe(false);
    expect(
      batchEventsSchema.safeParse({ events: Array(101).fill(validEvent) }).success,
    ).toBe(false);
  });
});

