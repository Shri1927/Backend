import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { decrypt, hmac, maskMobile, maskEmail } from '../../security/encryption.js';
import {
  normalizePan,
  normalizeMobile,
  normalizeEmail,
  PAN_REGEX,
} from '../../utils/normalizers.js';
import { hasPermission } from '../rbac/rbac.service.js';
import { formatAdminUserSummary, formatAdminUserDetail } from '../rbac/fieldFilter.js';
import { consumeRecentMfaProof } from '../adminAuth/adminAuth.service.js';
import { sendEmail } from '../../integrations/email/index.js';
import { lockClientIdentity } from '../../security/clientAccess.js';
import { eraseClientIdentity } from '../privacy/erasure.service.js';

const REPORT_STORAGE_DIR = path.resolve('storage/reports');
const REPORT_TTL_HOURS = 24;

/**
 * Prevent spreadsheet formula injection by prefixing cells starting with =, +, -, @, \t, \r.
 */
export function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Compute Asia/Kolkata day/month start in UTC.
 */
function getIstBoundaries(now = new Date()) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const y = istNow.getUTCFullYear();
  const m = istNow.getUTCMonth();
  const d = istNow.getUTCDate();

  const todayStart = new Date(Date.UTC(y, m, d, 0, 0, 0) - istOffsetMs);
  const monthStart = new Date(Date.UTC(y, m, 1, 0, 0, 0) - istOffsetMs);
  return { todayStart, monthStart };
}

// ---------------------------------------------------------------------------
// 31–33. VB Dashboard
// ---------------------------------------------------------------------------

export async function getDashboardSummary({ applicationId, from, to }) {
  const now = new Date();
  const { todayStart, monthStart } = getIstBoundaries(now);
  const periodStart = from || monthStart;
  const periodEnd = to || now;

  const [
    registeredUsers,
    registrationsToday,
    registrationsThisMonth,
    dauRows,
    mauRows,
    totalSessions,
  ] = await Promise.all([
    prisma.userRole.count({
      where: { applicationId, role: { roleCode: 'CLIENT' } },
    }),
    prisma.userRole.count({
      where: {
        applicationId,
        role: { roleCode: 'CLIENT' },
        assignedAt: { gte: todayStart },
      },
    }),
    prisma.userRole.count({
      where: {
        applicationId,
        role: { roleCode: 'CLIENT' },
        assignedAt: { gte: periodStart, lte: periodEnd },
      },
    }),
    prisma.userActivityEvent.findMany({
      where: { applicationId, occurredAt: { gte: todayStart, lte: now } },
      distinct: ['userId'],
      select: { userId: true },
    }),
    prisma.userActivityEvent.findMany({
      where: { applicationId, occurredAt: { gte: monthStart, lte: now } },
      distinct: ['userId'],
      select: { userId: true },
    }),
    prisma.userSession.count({
      where: {
        applicationId,
        createdAt: { gte: periodStart, lte: periodEnd },
      },
    }),
  ]);

  return {
    registeredUsers,
    registrationsToday,
    registrationsThisMonth,
    dailyUniqueUsers: dauRows.length,
    monthlyUniqueUsers: mauRows.length,
    totalSessions,
    averageSessionSeconds: null,
  };
}

export async function getRegistrationTrends({ applicationId, from, to, grain = 'day' }) {
  const rows = await prisma.$queryRaw`
    SELECT date_trunc(${grain}, (m.created_at AT TIME ZONE 'Asia/Kolkata'))::date AS bucket,
           count(*)::int AS cnt
    FROM platform.user_application_memberships m
    JOIN rbac.user_roles ur ON ur.user_id = m.user_id AND ur.application_id = m.application_id
    JOIN rbac.roles r ON r.id = ur.role_id
    WHERE m.application_id = ${applicationId}::uuid
      AND r.role_code = 'CLIENT'
      AND m.created_at >= ${from}
      AND m.created_at <= ${to}
    GROUP BY bucket
    ORDER BY bucket ASC
  `;

  let cumulative = 0;
  return rows.map((r) => {
    cumulative += Number(r.cnt);
    return {
      date: new Date(r.bucket).toISOString().slice(0, 10),
      count: Number(r.cnt),
      cumulativeCount: cumulative,
    };
  });
}

export async function getRecentUsers({ applicationId, limit }) {
  const users = await prisma.user.findMany({
    where: {
      userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
    },
    include: {
      profile: { select: { fullName: true, panLastFour: true } },
      devices: { select: { platform: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    take: limit,
  });

  return users.map(formatAdminUserSummary);
}

// ---------------------------------------------------------------------------
// 34–41. User Directory, Detail & Sensitive Search
// ---------------------------------------------------------------------------

export async function listUsers({
  applicationId,
  page,
  limit,
  search,
  platform,
  registeredFrom,
  registeredTo,
  lastLoginFrom,
  lastLoginTo,
  appVersion,
  sortBy,
  sortOrder,
}) {
  const where = {
    userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
    ...(registeredFrom || registeredTo
      ? {
          createdAt: {
            ...(registeredFrom && { gte: registeredFrom }),
            ...(registeredTo && { lte: registeredTo }),
          },
        }
      : {}),
    ...(lastLoginFrom || lastLoginTo
      ? {
          lastLoginAt: {
            ...(lastLoginFrom && { gte: lastLoginFrom }),
            ...(lastLoginTo && { lte: lastLoginTo }),
          },
        }
      : {}),
    ...(platform || appVersion
      ? {
          devices: {
            some: {
              ...(platform && { platform }),
              ...(appVersion && { appVersion }),
            },
          },
        }
      : {}),
    ...(search
      ? {
          OR: [
            { userCode: { contains: search, mode: 'insensitive' } },
            { profile: { fullName: { contains: search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const orderBy =
    sortBy === 'fullName'
      ? [{ profile: { fullName: sortOrder } }, { id: 'asc' }]
      : [{ [sortBy]: sortOrder }, { id: 'asc' }];

  const [totalRecords, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      include: {
        profile: { select: { fullName: true, panLastFour: true } },
        devices: { select: { platform: true } },
      },
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: users.map(formatAdminUserSummary),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function getUserDetail({ userId, applicationId, effectivePermissions }) {
  const user = await prisma.user.findFirst({
    where: {
      id: userId,
      userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
    },
    include: { profile: true },
  });

  if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  return formatAdminUserDetail(user, effectivePermissions);
}

export async function updateUserProfile({
  userId,
  applicationId,
  actorUserId,
  fullName,
  reason,
  ipAddress,
  requestId,
}) {
  const existing = await prisma.user.findFirst({
    where: {
      id: userId,
      userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
    },
    include: { profile: true },
  });
  if (!existing) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

  const updated = await prisma.$transaction(async (tx) => {
    await tx.userProfile.update({
      where: { userId },
      data: { fullName },
    });

    await tx.profileChangeHistory.create({
      data: {
        userId,
        fieldName: 'full_name',
        oldValueMasked: existing.profile?.fullName || '',
        newValueMasked: fullName,
        changedBy: actorUserId,
        changeReason: reason,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'VB_ADMIN',
        targetUserId: userId,
        applicationId,
        action: 'ADMIN_UPDATED_USER_PROFILE',
        moduleName: 'vbAdmin',
        entityType: 'user_profile',
        entityId: userId,
        eventDetails: { reason, fields: ['fullName'] },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    return tx.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });
  });

  return updated;
}

export async function sensitiveUserSearch({
  applicationId,
  actorUserId,
  effectivePermissions,
  field,
  value,
  page = 1,
  limit = 25,
  ipAddress,
  requestId,
}) {
  if (field === 'pan' && !hasPermission(effectivePermissions, 'users.search_pan')) {
    throw new AppError('Forbidden: users.search_pan required.', 403, 'PERMISSION_DENIED');
  }
  if (
    (field === 'mobile' || field === 'email') &&
    !hasPermission(effectivePermissions, 'users.search_contact')
  ) {
    throw new AppError('Forbidden: users.search_contact required.', 403, 'PERMISSION_DENIED');
  }

  const rawTrimmed = String(value ?? '').trim();
  if (rawTrimmed.length < 3) {
    throw new AppError('Enter at least 3 characters to search.', 422, 'VALIDATION_ERROR');
  }

  let exactNormalized = null;
  if (field === 'pan') {
    const candidate = normalizePan(rawTrimmed);
    if (PAN_REGEX.test(candidate)) exactNormalized = candidate;
  } else if (field === 'mobile') {
    const candidate = normalizeMobile(rawTrimmed);
    if (/^\+91[6-9][0-9]{9}$/.test(candidate)) exactNormalized = candidate;
  } else {
    const candidate = normalizeEmail(rawTrimmed);
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate)) exactNormalized = candidate;
  }

  let totalRecords = 0;
  let users = [];

  if (exactNormalized) {
    const lookupHash = hmac(exactNormalized);
    const exactWhere =
      field === 'pan'
        ? {
            userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
            profile: { panLookupHash: lookupHash },
          }
        : field === 'mobile'
          ? {
              userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
              mobileLookupHash: lookupHash,
            }
          : {
              userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
              emailLookupHash: lookupHash,
            };

    [totalRecords, users] = await Promise.all([
      prisma.user.count({ where: exactWhere }),
      prisma.user.findMany({
        where: exactWhere,
        include: {
          profile: { select: { fullName: true, panLastFour: true } },
          devices: { select: { platform: true } },
        },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
  }

  // Fallback to partial / close-match filtering over decrypted values when
  // query is partial (>= 3 chars) or exact hash returned no results.
  if (users.length === 0) {
    const allClients = await prisma.user.findMany({
      where: {
        userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
      },
      include: {
        profile: { select: { fullName: true, panLastFour: true, panEncrypted: true } },
        devices: { select: { platform: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });

    const queryUpper = rawTrimmed.toUpperCase();
    const queryLower = rawTrimmed.toLowerCase();
    const queryDigits = rawTrimmed.replace(/\D/g, '');

    const scored = [];
    for (const u of allClients) {
      let target = '';
      try {
        if (field === 'pan') {
          target = u.profile?.panEncrypted ? decrypt(u.profile.panEncrypted).toUpperCase() : '';
        } else if (field === 'mobile') {
          target = u.mobileEncrypted ? decrypt(u.mobileEncrypted) : '';
        } else {
          target = u.emailEncrypted ? decrypt(u.emailEncrypted).toLowerCase() : '';
        }
      } catch {
        continue;
      }
      if (!target) continue;

      let rank = -1;
      if (field === 'pan') {
        if (target === queryUpper) rank = 0;
        else if (target.startsWith(queryUpper)) rank = 1;
        else if (target.includes(queryUpper)) rank = 2;
      } else if (field === 'mobile') {
        const targetDigits = target.replace(/\D/g, '');
        if (target.toLowerCase().includes(queryLower)) {
          rank = target.endsWith(rawTrimmed) || target.startsWith(rawTrimmed) ? 1 : 2;
        } else if (queryDigits.length >= 3 && targetDigits.includes(queryDigits)) {
          rank = targetDigits.endsWith(queryDigits) ? 1 : 2;
        }
      } else {
        if (target === queryLower) rank = 0;
        else if (target.startsWith(queryLower)) rank = 1;
        else if (target.includes(queryLower)) rank = 2;
      }

      if (rank >= 0) {
        scored.push({ user: u, rank });
      }
    }

    scored.sort((a, b) => a.rank - b.rank);
    totalRecords = scored.length;
    const start = (page - 1) * limit;
    users = scored.slice(start, start + limit).map((s) => s.user);
  }

  // Audit sensitive search without logging the raw search value
  await prisma.auditLog.create({
    data: {
      actorUserId,
      actorRole: 'VB_ADMIN',
      applicationId,
      action: 'SENSITIVE_USER_SEARCH',
      moduleName: 'vbAdmin',
      eventDetails: { field, resultCount: users.length },
      requestId: requestId || randomUUID(),
      ipAddress: ipAddress || null,
    },
  });

  return {
    data: users.map(formatAdminUserSummary),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function getUserProfileHistory({ userId, applicationId, page, limit }) {
  const exists = await prisma.userRole.findFirst({
    where: { userId, applicationId, role: { roleCode: 'CLIENT' } },
  });
  if (!exists) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

  const where = { userId };
  const [totalRecords, rows] = await Promise.all([
    prisma.profileChangeHistory.count({ where }),
    prisma.profileChangeHistory.findMany({
      where,
      include: { changer: { select: { userCode: true } } },
      orderBy: [{ changedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((r) => ({
      fieldName: r.fieldName,
      oldValueMasked: r.oldValueMasked,
      newValueMasked: r.newValueMasked,
      changedAt: r.changedAt,
      actorCode: r.changer?.userCode || null,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function getUserDevices({ userId, applicationId, page, limit }) {
  const where = { userId, applicationId };
  const [totalRecords, rows] = await Promise.all([
    prisma.userDevice.count({ where }),
    prisma.userDevice.findMany({
      where,
      orderBy: [{ lastSeenAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((d) => ({
      deviceId: d.id,
      platform: d.platform,
      appVersion: d.appVersion,
      osVersion: d.osVersion,
      lastSeenAt: d.lastSeenAt,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function getUserLoginHistory({ userId, applicationId, page, limit, from, to }) {
  const where = {
    userId,
    applicationId,
    ...(from || to
      ? { loggedAt: { ...(from && { gte: from }), ...(to && { lte: to }) } }
      : {}),
  };

  const [totalRecords, rows] = await Promise.all([
    prisma.loginHistory.count({ where }),
    prisma.loginHistory.findMany({
      where,
      include: { device: { select: { platform: true } } },
      orderBy: [{ loggedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((l) => ({
      occurredAt: l.loggedAt,
      method: l.loginMethod,
      success: l.loginSuccess,
      platform: l.device?.platform || null,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function getUserUsageSummary({ userId, applicationId, from, to }) {
  const events = await prisma.userActivityEvent.findMany({
    where: {
      userId,
      applicationId,
      occurredAt: { gte: from, lte: to },
    },
    select: { sessionId: true, occurredAt: true, eventMetadata: true },
    orderBy: { occurredAt: 'desc' },
  });

  const sessions = new Set(events.map((e) => e.sessionId).filter(Boolean));
  const days = new Set(
    events.map((e) =>
      new Date(e.occurredAt.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10),
    ),
  );

  let totalDurationSeconds = 0;
  for (const e of events) {
    if (typeof e.eventMetadata?.durationSeconds === 'number') {
      totalDurationSeconds += e.eventMetadata.durationSeconds;
    }
  }

  return {
    sessionCount: sessions.size,
    daysUsed: days.size,
    lastSeenAt: events[0]?.occurredAt || null,
    totalDurationSeconds,
  };
}

// ---------------------------------------------------------------------------
// 42–45. Aggregate Analytics
// ---------------------------------------------------------------------------

export async function getAnalyticsOverview({ applicationId, from, to }) {
  return getDashboardSummary({ applicationId, from, to });
}

export async function getPlatformDistribution({ applicationId, from, to }) {
  const rows = await prisma.$queryRaw`
    SELECT COALESCE(platform, 'UNKNOWN') AS platform,
           count(DISTINCT user_id)::int AS unique_users
    FROM analytics.user_activity_events
    WHERE application_id = ${applicationId}::uuid
      AND occurred_at >= ${from}
      AND occurred_at <= ${to}
    GROUP BY platform
    ORDER BY unique_users DESC
  `;

  return rows.map((r) => ({
    platform: r.platform,
    uniqueUsers: Number(r.unique_users),
  }));
}

export async function getFeatureUsage({ applicationId, from, to }) {
  const [totalUsersRows, featureRows] = await Promise.all([
    prisma.userActivityEvent.findMany({
      where: { applicationId, occurredAt: { gte: from, lte: to } },
      distinct: ['userId'],
      select: { userId: true },
    }),
    prisma.$queryRaw`
      SELECT event_name AS feature_name,
             count(*)::int AS views,
             count(DISTINCT user_id)::int AS unique_users
      FROM analytics.user_activity_events
      WHERE application_id = ${applicationId}::uuid
        AND occurred_at >= ${from}
        AND occurred_at <= ${to}
      GROUP BY event_name
      ORDER BY views DESC
    `,
  ]);

  const denominator = totalUsersRows.length || 1;
  return featureRows.map((r) => ({
    featureName: r.feature_name,
    views: Number(r.views),
    uniqueUsers: Number(r.unique_users),
    engagementPercent: Number(((Number(r.unique_users) / denominator) * 100).toFixed(2)),
  }));
}

// ---------------------------------------------------------------------------
// 46–47, 95. Reports (CSV / XLSX / PDF)
// ---------------------------------------------------------------------------

async function buildReportRows({ applicationId, reportType, from, to }) {
  if (reportType === 'directory') {
    const users = await prisma.user.findMany({
      where: { userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } } },
      include: {
        profile: { select: { fullName: true, panLastFour: true } },
        devices: { select: { platform: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });
    return users.map((u) => {
      const s = formatAdminUserSummary(u);
      return {
        userCode: s.userCode,
        fullName: s.fullName,
        panMasked: s.panNumberMasked,
        mobileMasked: s.mobileMasked,
        emailMasked: s.emailMasked,
        registeredAt: s.registeredAt.toISOString(),
        platforms: s.platforms.join(', '),
      };
    });
  }

  const start = from || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const end = to || new Date();

  if (reportType === 'registrations' || reportType === 'growth') {
    return getRegistrationTrends({ applicationId, from: start, to: end, grain: 'day' });
  }
  if (reportType === 'platform') {
    return getPlatformDistribution({ applicationId, from: start, to: end });
  }
  if (reportType === 'features') {
    return getFeatureUsage({ applicationId, from: start, to: end });
  }

  const summary = await getDashboardSummary({ applicationId, from: start, to: end });
  return [summary];
}

async function writeReportFile({ filePath, format, reportType, rows }) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const headers = rows.length > 0 ? Object.keys(rows[0]) : ['info'];

  if (format === 'CSV') {
    const lines = [headers.join(',')];
    for (const row of rows) {
      const vals = headers.map((h) => {
        const safe = sanitizeSpreadsheetCell(row[h]);
        return `"${safe.replace(/"/g, '""')}"`;
      });
      lines.push(vals.join(','));
    }
    await fs.writeFile(filePath, lines.join('\n'), 'utf8');
    return;
  }

  if (format === 'XLSX') {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(reportType);
    ws.addRow(headers);
    for (const row of rows) {
      ws.addRow(headers.map((h) => sanitizeSpreadsheetCell(row[h])));
    }
    await wb.xlsx.writeFile(filePath);
    return;
  }

  // PDF
  await new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', async () => {
      try {
        await fs.writeFile(filePath, Buffer.concat(chunks));
        resolve();
      } catch (err) {
        reject(err);
      }
    });
    doc.on('error', reject);
    doc.fontSize(16).text(`SIFGuru Report: ${reportType.toUpperCase()}`);
    doc.moveDown();
    doc.fontSize(10).text(`Generated: ${new Date().toISOString()}`);
    doc.moveDown();
    for (const row of rows.slice(0, 200)) {
      doc.text(JSON.stringify(row));
    }
    doc.end();
  });
}

export async function generateReport({
  applicationId,
  actorUserId,
  reportType,
  format,
  from,
  to,
  filters,
  ipAddress,
  requestId,
}) {
  const reportId = randomUUID();
  const ext = format.toLowerCase();
  const storageKey = `${reportId}.${ext}`;
  const filePath = path.join(REPORT_STORAGE_DIR, storageKey);
  const expiresAt = new Date(Date.now() + REPORT_TTL_HOURS * 60 * 60 * 1000);

  await prisma.reportJob.create({
    data: {
      id: reportId,
      applicationId,
      requestedBy: actorUserId,
      reportType,
      format,
      sanitizedFilters: filters || {},
      jobState: 'PROCESSING',
      storageKey,
      expiresAt,
    },
  });

  try {
    const rows = await buildReportRows({ applicationId, reportType, from, to });
    await writeReportFile({ filePath, format, reportType, rows });

    await prisma.$transaction([
      prisma.reportJob.update({
        where: { id: reportId },
        data: { jobState: 'COMPLETED', completedAt: new Date() },
      }),
      prisma.auditLog.create({
        data: {
          actorUserId,
          actorRole: 'VB_ADMIN',
          applicationId,
          action: 'REPORT_GENERATED',
          moduleName: 'reports',
          entityType: 'report_job',
          entityId: reportId,
          eventDetails: { reportType, format, rowCount: rows.length },
          requestId: requestId || randomUUID(),
          ipAddress: ipAddress || null,
        },
      }),
    ]);

    return { reportId, jobState: 'ready', expiresAt };
  } catch (err) {
    await prisma.reportJob.update({
      where: { id: reportId },
      data: { jobState: 'FAILED', failureCode: 'GENERATION_FAILED' },
    });
    throw err;
  }
}

export async function getReportJob({ reportId, applicationId, actorUserId }) {
  const job = await prisma.reportJob.findFirst({
    where: { id: reportId, applicationId, requestedBy: actorUserId },
  });
  if (!job) throw new AppError('Report not found.', 404, 'REPORT_NOT_FOUND');

  const stateMap = {
    QUEUED: 'queued',
    PROCESSING: 'running',
    COMPLETED: 'ready',
    FAILED: 'failed',
    EXPIRED: 'failed',
  };

  return {
    reportId: job.id,
    jobState: stateMap[job.jobState] || 'failed',
    format: job.format,
    createdAt: job.createdAt,
    expiresAt: job.expiresAt,
    failureCode: job.failureCode,
  };
}

export async function downloadReport({
  reportId,
  applicationId,
  actorUserId,
  effectivePermissions,
  ipAddress,
  requestId,
}) {
  const job = await prisma.reportJob.findFirst({
    where: { id: reportId, applicationId, requestedBy: actorUserId },
  });
  if (!job) throw new AppError('Report not found.', 404, 'REPORT_NOT_FOUND');

  if (job.reportType === 'directory' && !hasPermission(effectivePermissions, 'users.export')) {
    throw new AppError('Forbidden: users.export required for directory export.', 403, 'PERMISSION_DENIED');
  }

  if (job.expiresAt <= new Date() || job.jobState === 'EXPIRED') {
    throw new AppError('Report has expired.', 404, 'REPORT_EXPIRED');
  }
  if (job.jobState !== 'COMPLETED') {
    throw new AppError('Report is not ready yet.', 409, 'REPORT_NOT_READY');
  }

  const filePath = path.join(REPORT_STORAGE_DIR, job.storageKey);
  const buffer = await fs.readFile(filePath).catch(() => {
    throw new AppError('Report file not found or expired.', 404, 'REPORT_EXPIRED');
  });

  await prisma.auditLog.create({
    data: {
      actorUserId,
      actorRole: 'VB_ADMIN',
      applicationId,
      action: 'REPORT_DOWNLOADED',
      moduleName: 'reports',
      entityType: 'report_job',
      entityId: reportId,
      eventDetails: { reportType: job.reportType, format: job.format },
      requestId: requestId || randomUUID(),
      ipAddress: ipAddress || null,
    },
  });

  const mimeMap = {
    CSV: 'text/csv; charset=utf-8',
    XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    PDF: 'application/pdf',
  };

  return {
    buffer,
    contentType: mimeMap[job.format],
    filename: `sifguru-${job.reportType}-${job.id}.${job.format.toLowerCase()}`,
  };
}

// ---------------------------------------------------------------------------
// 48–51. Support & Recovery Assistance
// ---------------------------------------------------------------------------

export async function listSupportRecords({ applicationId, page, limit, from, to, category }) {
  const where = {
    applicationId,
    ...(category && { issueCategory: category }),
    ...(from || to
      ? { createdAt: { ...(from && { gte: from }), ...(to && { lte: to }) } }
      : {}),
  };

  const [totalRecords, rows] = await Promise.all([
    prisma.supportRecord.count({ where }),
    prisma.supportRecord.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((r) => ({
      supportId: r.id,
      userId: r.userId,
      category: r.issueCategory,
      description: r.issueDescription,
      createdAt: r.createdAt,
      resolvedAt: r.resolvedAt,
      resolutionNotes: r.resolutionNotes,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function createUserSupport({
  userId,
  applicationId,
  actorUserId,
  category,
  description,
}) {
  const exists = await prisma.userRole.findFirst({
    where: { userId, applicationId, role: { roleCode: 'CLIENT' } },
  });
  if (!exists) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

  const record = await prisma.supportRecord.create({
    data: {
      userId,
      applicationId,
      createdBy: actorUserId,
      handledBy: actorUserId,
      issueCategory: category,
      issueDescription: description,
    },
  });

  return {
    supportId: record.id,
    category: record.issueCategory,
    description: record.issueDescription,
    createdAt: record.createdAt,
    resolvedAt: record.resolvedAt,
    resolutionNotes: record.resolutionNotes,
  };
}

export async function updateSupportRecord({
  supportId,
  applicationId,
  actorUserId,
  resolutionNotes,
  resolved,
}) {
  const existing = await prisma.supportRecord.findFirst({
    where: { id: supportId, applicationId },
  });
  if (!existing) throw new AppError('Support record not found.', 404, 'SUPPORT_NOT_FOUND');

  const updated = await prisma.supportRecord.update({
    where: { id: supportId },
    data: {
      handledBy: actorUserId,
      ...(resolutionNotes !== undefined && { resolutionNotes }),
      ...(resolved !== undefined && { resolvedAt: resolved ? new Date() : null }),
    },
  });

  return {
    supportId: updated.id,
    category: updated.issueCategory,
    description: updated.issueDescription,
    createdAt: updated.createdAt,
    resolvedAt: updated.resolvedAt,
    resolutionNotes: updated.resolutionNotes,
  };
}

export async function sendRecoveryAssistance({
  userId,
  applicationId,
  actorUserId,
  reason,
  ipAddress,
  requestId,
}) {
  const user = await prisma.user.findFirst({
    where: {
      id: userId,
      userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
    },
    select: { id: true, emailEncrypted: true, emailVerifiedAt: true },
  });
  if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

  const email = decrypt(user.emailEncrypted);
  await sendEmail({
    to: email,
    subject: 'SIFGuru — Account Recovery Instructions',
    text: 'If you requested account recovery assistance, please use the Forgot Password flow in the SIFGuru mobile app or contact official support.',
    html: '<p>Please use the <strong>Forgot Password</strong> flow in the SIFGuru mobile app to recover your account.</p>',
    purpose: 'RECOVERY_ASSISTANCE',
    requestId,
  });

  await prisma.auditLog.create({
    data: {
      actorUserId,
      actorRole: 'VB_ADMIN',
      targetUserId: userId,
      applicationId,
      action: 'RECOVERY_ASSISTANCE_SENT',
      moduleName: 'vbAdmin',
      entityType: 'user',
      entityId: userId,
      eventDetails: { reason, emailMasked: maskEmail(email) },
      requestId: requestId || randomUUID(),
      ipAddress: ipAddress || null,
    },
  });

  return { accepted: true };
}

// ---------------------------------------------------------------------------
// 96–97. Privacy Request Handling
// ---------------------------------------------------------------------------

const DB_TO_API_PRIVACY = {
  ACCESS: 'ACCESS',
  CORRECTION: 'CORRECTION',
  DELETION: 'ERASURE',
  WITHDRAW_CONSENT: 'WITHDRAWAL',
};

const API_TO_DB_PRIVACY = {
  ACCESS: 'ACCESS',
  CORRECTION: 'CORRECTION',
  ERASURE: 'DELETION',
  WITHDRAWAL: 'WITHDRAW_CONSENT',
};

export async function listAdminPrivacyRequests({ applicationId, page, limit, requestType }) {
  const where = {
    applicationId,
    ...(requestType && { requestType: API_TO_DB_PRIVACY[requestType] }),
  };

  const [totalRecords, rows] = await Promise.all([
    prisma.privacyRequest.count({ where }),
    prisma.privacyRequest.findMany({
      where,
      orderBy: [{ requestedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((r) => ({
      requestId: r.id,
      userId: r.userId,
      requestType: DB_TO_API_PRIVACY[r.requestType],
      requestedAt: r.requestedAt,
      completedAt: r.completedAt,
      sanitizedResolution: r.resolutionNotes,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function resolvePrivacyRequest({
  requestId: privacyRequestId,
  applicationId,
  actorUserId,
  actorSessionId,
  resolution,
  notes,
  recentMfaProof,
  ipAddress,
  requestId,
}) {
  await consumeRecentMfaProof({
    proofToken: recentMfaProof,
    userId: actorUserId,
    sessionId: actorSessionId,
  });

  const existing = await prisma.privacyRequest.findFirst({
    where: { id: privacyRequestId, applicationId },
  });
  if (!existing) throw new AppError('Privacy request not found.', 404, 'PRIVACY_REQUEST_NOT_FOUND');

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    // Match the user -> session lock order used by login and refresh. Lock the
    // request too, so concurrent administrators cannot resolve it twice.
    if (existing.userId) await lockClientIdentity(tx, existing.userId);
    await tx.$queryRaw`SELECT id FROM privacy.privacy_requests WHERE id = ${privacyRequestId}::uuid FOR UPDATE`;
    const current = await tx.privacyRequest.findFirst({
      where: { id: privacyRequestId, applicationId },
    });
    if (!current) throw new AppError('Privacy request not found.', 404, 'PRIVACY_REQUEST_NOT_FOUND');
    if (current.completedAt) {
      throw new AppError('Privacy request has already been resolved.', 409, 'PRIVACY_REQUEST_ALREADY_RESOLVED');
    }
    const erasing = current.requestType === 'DELETION' &&
      (resolution === 'APPROVED' || resolution === 'COMPLETED');
    if (erasing) {
      if (!current.identityVerifiedAt || !current.userId) {
        throw new AppError('Verified account ownership is required for erasure.', 409, 'ERASURE_NOT_VERIFIED');
      }
      await eraseClientIdentity(tx, { userId: current.userId, applicationId, now });
    }
    const res = await tx.privacyRequest.update({
      where: { id: privacyRequestId },
      data: {
        processedBy: actorUserId,
        completedAt: now,
        resolutionNotes: erasing ? 'COMPLETED: Account data erased.' : `${resolution}: ${notes}`,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'VB_ADMIN',
        targetUserId: erasing ? null : current.userId,
        applicationId,
        action: 'PRIVACY_REQUEST_RESOLVED',
        moduleName: 'privacy',
        entityType: 'privacy_request',
        entityId: privacyRequestId,
        eventDetails: { resolution, requestType: current.requestType },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    return res;
  });

  return {
    requestId: updated.id,
    requestType: DB_TO_API_PRIVACY[updated.requestType],
    requestedAt: updated.requestedAt,
    completedAt: updated.completedAt,
    sanitizedResolution: updated.resolutionNotes,
  };
}

