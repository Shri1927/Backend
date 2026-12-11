import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { redis } from '../config/redis.js';
import { cleanupAbandonedTempFiles } from '../modules/ingestion/extractor.bridge.js';
import { syncReportSource } from '../modules/ingestion/ingestion.service.js';

/**
 * Recover any ImportJobs that were left in PROCESSING state after an unexpected worker crash.
 */
export async function recoverInterruptedIngestionJobs() {
  const cutoff = new Date(Date.now() - 15 * 60 * 1000);
  const res = await prisma.importJob.updateMany({
    where: {
      status: 'PROCESSING',
      startedAt: { lt: cutoff },
    },
    data: {
      status: 'FAILED',
      failureCategory: 'INTERRUPTED_WORKER_RESTART',
      errorSummary: 'Job interrupted by worker restart; eligible for next scheduled or manual sync.',
      completedAt: new Date(),
    },
  });
  if (res.count > 0) {
    logger.warn({ recoveredCount: res.count }, 'Recovered interrupted ingestion jobs on startup');
  }
}

export async function initializeIngestionWorker() {
  await cleanupAbandonedTempFiles();
  await recoverInterruptedIngestionJobs();
}

/**
 * Poll active report sources that are due based on their configured syncIntervalMinutes.
 * Uses per-source Redis distributed locks to prevent overlapping runs.
 */
export async function runGmailIngestionCycle() {
  if (!env.INGESTION_ENABLED || !env.INGESTION_SCHEDULER_ENABLED) {
    return { skipped: true, reason: 'disabled' };
  }

  const now = new Date();
  const sources = await prisma.reportSource.findMany({
    where: {
      isActive: true,
      gmailAccount: { isActive: true },
    },
    select: {
      id: true,
      applicationId: true,
      sourceName: true,
      syncIntervalMinutes: true,
      lastSyncedAt: true,
    },
  });

  let executed = 0;
  for (const src of sources) {
    if (executed >= env.INGESTION_MAX_CONCURRENT_JOBS) break;

    const intervalMs = (src.syncIntervalMinutes || env.INGESTION_DEFAULT_INTERVAL_MINUTES) * 60 * 1000;
    if (src.lastSyncedAt && now.getTime() - src.lastSyncedAt.getTime() < intervalMs) {
      continue;
    }

    const lockKey = `worker:lock:ingest:source:${src.id}`;
    const acquired = await redis.set(lockKey, process.pid.toString(), 'EX', 300, 'NX');
    if (!acquired) continue;

    executed += 1;
    try {
      await syncReportSource({
        applicationId: src.applicationId,
        sourceId: src.id,
        triggerType: 'SCHEDULED',
      });
    } catch (err) {
      logger.error({ err, sourceId: src.id }, 'Scheduled ingestion sync failed for source');
    } finally {
      await redis.del(lockKey).catch(() => {});
    }
  }

  return { skipped: false, executed };
}
