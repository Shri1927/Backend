import { prisma } from '../config/database.js';
import { logger } from '../config/logger.js';

/**
 * Idempotent daily analytics aggregation using Asia/Kolkata reporting boundaries.
 */
export async function runDailyAnalyticsAggregation(targetDate = new Date()) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istTime = new Date(targetDate.getTime() + istOffsetMs);
  const dateStr = istTime.toISOString().slice(0, 10);
  const dayStart = new Date(`${dateStr}T00:00:00.000+05:30`);
  const dayEnd = new Date(`${dateStr}T23:59:59.999+05:30`);
  const analyticsDate = new Date(`${dateStr}T00:00:00.000Z`);

  const apps = await prisma.application.findMany({ select: { id: true } });

  for (const app of apps) {
    const applicationId = app.id;

    const [
      totalRegisteredUsers,
      newRegistrations,
      dauRows,
      androidRows,
      iosRows,
      totalSessions,
      successfulLogins,
      failedLogins,
      featureRows,
    ] = await Promise.all([
      prisma.userRole.count({ where: { applicationId, role: { roleCode: 'CLIENT' } } }),
      prisma.userRole.count({
        where: {
          applicationId,
          role: { roleCode: 'CLIENT' },
          assignedAt: { gte: dayStart, lte: dayEnd },
        },
      }),
      prisma.userActivityEvent.findMany({
        where: { applicationId, occurredAt: { gte: dayStart, lte: dayEnd } },
        distinct: ['userId'],
        select: { userId: true },
      }),
      prisma.userActivityEvent.findMany({
        where: { applicationId, platform: 'ANDROID', occurredAt: { gte: dayStart, lte: dayEnd } },
        distinct: ['userId'],
        select: { userId: true },
      }),
      prisma.userActivityEvent.findMany({
        where: { applicationId, platform: 'IOS', occurredAt: { gte: dayStart, lte: dayEnd } },
        distinct: ['userId'],
        select: { userId: true },
      }),
      prisma.userSession.count({
        where: { applicationId, createdAt: { gte: dayStart, lte: dayEnd } },
      }),
      prisma.loginHistory.count({
        where: { applicationId, loginSuccess: true, loggedAt: { gte: dayStart, lte: dayEnd } },
      }),
      prisma.loginHistory.count({
        where: { applicationId, loginSuccess: false, loggedAt: { gte: dayStart, lte: dayEnd } },
      }),
      prisma.$queryRaw`
        SELECT event_name AS feature_name,
               count(*)::bigint AS total_views,
               count(DISTINCT user_id)::bigint AS unique_users
        FROM analytics.user_activity_events
        WHERE application_id = ${applicationId}::uuid
          AND occurred_at >= ${dayStart}
          AND occurred_at <= ${dayEnd}
        GROUP BY event_name
      `,
    ]);

    await prisma.dailyAnalytics.upsert({
      where: {
        applicationId_analyticsDate: { applicationId, analyticsDate },
      },
      update: {
        totalRegisteredUsers,
        newRegistrations,
        dailyUniqueUsers: dauRows.length,
        androidUniqueUsers: androidRows.length,
        iosUniqueUsers: iosRows.length,
        totalSessions,
        successfulLogins,
        failedLogins,
      },
      create: {
        applicationId,
        analyticsDate,
        totalRegisteredUsers,
        newRegistrations,
        dailyUniqueUsers: dauRows.length,
        androidUniqueUsers: androidRows.length,
        iosUniqueUsers: iosRows.length,
        totalSessions,
        successfulLogins,
        failedLogins,
      },
    });

    for (const f of featureRows) {
      await prisma.dailyFeatureAnalytics.upsert({
        where: {
          applicationId_analyticsDate_featureName: {
            applicationId,
            analyticsDate,
            featureName: f.feature_name,
          },
        },
        update: {
          totalViews: f.total_views,
          uniqueUsers: f.unique_users,
        },
        create: {
          applicationId,
          analyticsDate,
          featureName: f.feature_name,
          totalViews: f.total_views,
          uniqueUsers: f.unique_users,
        },
      });
    }
  }

  logger.info({ dateStr }, 'Daily analytics aggregation completed');
}

