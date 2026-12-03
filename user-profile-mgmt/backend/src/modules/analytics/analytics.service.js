import { prisma } from '../../config/database.js';

/**
 * 82. Ingest a single allowlisted analytics event with UUID deduplication.
 */
export async function ingestEvent({ userId, applicationId, sessionId, deviceId, event }) {
  const result = await prisma.userActivityEvent.createMany({
    data: [
      {
        id: event.eventId,
        userId,
        applicationId,
        sessionId: sessionId || null,
        deviceId: deviceId || null,
        platform: event.platform || null,
        eventName: event.eventName,
        screenName: event.screenName || null,
        eventMetadata:
          event.durationSeconds !== undefined ? { durationSeconds: event.durationSeconds } : {},
        occurredAt: event.occurredAt,
      },
    ],
    skipDuplicates: true,
  });

  return {
    accepted: true,
    duplicate: result.count === 0,
  };
}

/**
 * 83. Ingest a batch of 1–100 allowlisted analytics events with UUID deduplication.
 */
export async function ingestEventBatch({ userId, applicationId, sessionId, deviceId, events }) {
  const rows = events.map((event) => ({
    id: event.eventId,
    userId,
    applicationId,
    sessionId: sessionId || null,
    deviceId: deviceId || null,
    platform: event.platform || null,
    eventName: event.eventName,
    screenName: event.screenName || null,
    eventMetadata:
      event.durationSeconds !== undefined ? { durationSeconds: event.durationSeconds } : {},
    occurredAt: event.occurredAt,
  }));

  const result = await prisma.userActivityEvent.createMany({
    data: rows,
    skipDuplicates: true,
  });

  return {
    acceptedCount: result.count,
    duplicateCount: events.length - result.count,
  };
}

