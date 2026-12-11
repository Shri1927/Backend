import cron from 'node-cron';
import { logger } from '../config/logger.js';
import { redis } from '../config/redis.js';
import { prisma } from '../config/database.js';
import { runDailyAnalyticsAggregation } from './analyticsAggregator.js';
import { runDataRetentionCleanup } from './cleanupWorker.js';
import { initializeIngestionWorker, runGmailIngestionCycle } from './gmailSyncWorker.js';
import { env } from '../config/env.js';

/**
 * Acquire a Redis distributed lock so scheduled jobs run as a singleton across replicas.
 */
async function withDistributedLock(lockKey, ttlSeconds, fn) {
  const acquired = await redis.set(lockKey, process.pid.toString(), 'EX', ttlSeconds, 'NX');
  if (!acquired) {
    logger.debug({ lockKey }, 'Skipping scheduled job; lock held by another instance');
    return;
  }
  try {
    await fn();
  } catch (err) {
    logger.error({ err, lockKey }, 'Scheduled worker job failed');
  }
}

// Every 15 minutes: aggregate today's analytics idempotently
const analyticsTask = cron.schedule('*/15 * * * *', () => {
  withDistributedLock('worker:lock:analytics_agg', 600, () =>
    runDailyAnalyticsAggregation(new Date()),
  );
});

// Daily at 02:30 UTC (08:00 IST): data retention & expired report cleanup
const cleanupTask = cron.schedule('30 2 * * *', () => {
  withDistributedLock('worker:lock:cleanup', 1800, () => runDataRetentionCleanup());
});

// Startup cleanup for abandoned ingestion temp directories and interrupted jobs
initializeIngestionWorker().catch((err) => {
  logger.error({ err }, 'Failed to initialize Gmail ingestion worker');
});

// Every 1 minute: evaluate due ReportSources when INGESTION_ENABLED & INGESTION_SCHEDULER_ENABLED are true
const gmailSyncTask = cron.schedule('* * * * *', () => {
  if (!env.INGESTION_ENABLED || !env.INGESTION_SCHEDULER_ENABLED) return;
  withDistributedLock('worker:lock:gmail_ingest_poll', 240, () => runGmailIngestionCycle());
});

logger.info('SIFGuru background worker started with singleton cron schedules');

async function shutdown() {
  logger.info('Shutting down background worker...');
  analyticsTask.stop();
  cleanupTask.stop();
  gmailSyncTask.stop();
  await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
  process.exit(0);
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
