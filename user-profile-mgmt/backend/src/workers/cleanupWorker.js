import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';

const REPORT_STORAGE_DIR = path.resolve('storage/reports');

/**
 * Purge expired OTPs (24h+), expired verification proofs, expired report jobs/files,
 * expired sessions (30d+), and raw telemetry older than 90 days.
 */
export async function runDataRetentionCleanup() {
  const now = new Date();
  const otpCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const telemetryCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
  const sessionCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  // 1. Delete expired report files & mark jobs EXPIRED
  const expiredReports = await prisma.reportJob.findMany({
    where: { expiresAt: { lte: now }, jobState: { not: 'EXPIRED' } },
    select: { id: true, storageKey: true },
  });

  for (const job of expiredReports) {
    if (job.storageKey) {
      await fs.unlink(path.join(REPORT_STORAGE_DIR, job.storageKey)).catch(() => {});
    }
  }

  if (expiredReports.length > 0) {
    await prisma.reportJob.updateMany({
      where: { id: { in: expiredReports.map((r) => r.id) } },
      data: { jobState: 'EXPIRED' },
    });
  }

  // 2. Purge expired challenges, proofs, raw events, login history, and old sessions
  const [otps, proofs, events, logins, sessions] = await Promise.all([
    prisma.otpRequest.deleteMany({ where: { expiresAt: { lt: otpCutoff } } }),
    prisma.verificationProof.deleteMany({ where: { expiresAt: { lt: otpCutoff } } }),
    prisma.userActivityEvent.deleteMany({ where: { occurredAt: { lt: telemetryCutoff } } }),
    prisma.loginHistory.deleteMany({ where: { loggedAt: { lt: telemetryCutoff } } }),
    prisma.userSession.deleteMany({ where: { expiresAt: { lt: sessionCutoff } } }),
  ]);

  logger.info(
    {
      expiredReports: expiredReports.length,
      purgedOtps: otps.count,
      purgedProofs: proofs.count,
      purgedEvents: events.count,
      purgedLogins: logins.count,
      purgedSessions: sessions.count,
    },
    'Data retention cleanup completed',
  );
}

