import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  encrypt,
  decrypt,
  hmac,
  maskEmail,
  maskMobile,
  generateOpaqueToken,
  hashOpaqueToken,
} from '../../security/encryption.js';
import {
  SUPER_ADMIN_ONLY_PERMISSIONS,
  resolveEffectivePermissions,
  invalidatePermissionCache,
} from '../rbac/rbac.service.js';
import { formatAdminUserSummary } from '../rbac/fieldFilter.js';
import { consumeRecentMfaProof } from '../adminAuth/adminAuth.service.js';
import { sendEmail, verifySmtpConnection } from '../../integrations/email/index.js';

const INVITATION_TTL_HOURS = 24;

function formatAdminSummary(user, roleCode = 'VB_ADMIN') {
  return {
    adminId: user.id,
    fullName: user.profile?.fullName || '',
    emailMasked: maskEmail(decrypt(user.emailEncrypted)),
    mobileMasked: maskMobile(decrypt(user.mobileEncrypted)),
    role: roleCode,
    mfaEnrolled: Array.isArray(user.mfaCredentials)
      ? user.mfaCredentials.some((m) => m.verifiedAt && !m.revokedAt)
      : false,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

// ---------------------------------------------------------------------------
// 52–54. Technical Dashboard
// ---------------------------------------------------------------------------

export async function getDashboardSummary(applicationId) {
  const now = new Date();
  const [userCount, adminCount, activeSessionCount] = await Promise.all([
    prisma.userRole.count({
      where: { applicationId, role: { roleCode: 'CLIENT' } },
    }),
    prisma.userRole.count({
      where: { applicationId, role: { roleCode: 'VB_ADMIN' } },
    }),
    prisma.userSession.count({
      where: { applicationId, revokedAt: null, expiresAt: { gt: now } },
    }),
  ]);

  return {
    userCount,
    adminCount,
    activeSessionCount,
    uptimeSeconds: Math.floor(process.uptime()),
    lastSuccessfulBackupAt: null, // Populated when backup telemetry is integrated
  };
}

export async function getAuthMetrics({ applicationId, from, to }) {
  const loggedAt = {
    ...(from && { gte: from }),
    ...(to && { lte: to }),
  };
  const createdAt = {
    ...(from && { gte: from }),
    ...(to && { lte: to }),
  };

  const [successfulLogins, failedLogins, otpSent, otpVerified] = await Promise.all([
    prisma.loginHistory.count({
      where: { applicationId, loginSuccess: true, ...(from || to ? { loggedAt } : {}) },
    }),
    prisma.loginHistory.count({
      where: { applicationId, loginSuccess: false, ...(from || to ? { loggedAt } : {}) },
    }),
    prisma.otpRequest.count({
      where: { applicationId, ...(from || to ? { createdAt } : {}) },
    }),
    prisma.otpRequest.count({
      where: { applicationId, verifiedAt: { not: null }, ...(from || to ? { createdAt } : {}) },
    }),
  ]);

  return { successfulLogins, failedLogins, otpSent, otpVerified };
}

export async function getSecurityMetrics({ applicationId, from, to }) {
  const createdAt = {
    ...(from && { gte: from }),
    ...(to && { lte: to }),
  };

  const [failedLogins, sessionRevocations] = await Promise.all([
    prisma.loginHistory.count({
      where: {
        applicationId,
        loginSuccess: false,
        ...(from || to ? { loggedAt: createdAt } : {}),
      },
    }),
    prisma.userSession.count({
      where: {
        applicationId,
        revokedAt: { not: null },
        ...(from || to ? { revokedAt: createdAt } : {}),
      },
    }),
  ]);

  return {
    failedLogins,
    rateLimitHits: 0, // Derived from Redis/logs when metric sink is added
    sessionRevocations,
  };
}

// ---------------------------------------------------------------------------
// 55–59, 88. VB Admin Provisioning & Management
// ---------------------------------------------------------------------------

export async function listVbAdmins({ applicationId, page, limit }) {
  const where = {
    userRoles: {
      some: { applicationId, role: { roleCode: 'VB_ADMIN' } },
    },
  };

  const [totalRecords, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      include: {
        profile: { select: { fullName: true } },
        mfaCredentials: { where: { revokedAt: null } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: users.map((u) => formatAdminSummary(u, 'VB_ADMIN')),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function createVbAdmin({
  applicationId,
  actorUserId,
  fullName,
  emailAddress,
  mobileNumber,
  permissionOverrides = [],
  ipAddress,
  requestId,
}) {
  // Enforce role ceiling: never allow SUPER_ADMIN-only permissions on VB_ADMIN
  for (const ov of permissionOverrides) {
    if (SUPER_ADMIN_ONLY_PERMISSIONS.has(ov.code)) {
      throw new AppError(
        `Permission '${ov.code}' cannot be granted to VB_ADMIN.`,
        403,
        'PERMISSION_CEILING_EXCEEDED',
      );
    }
  }

  const vbRole = await prisma.role.findUnique({
    where: { roleCode: 'VB_ADMIN' },
    select: { id: true },
  });
  if (!vbRole) throw new AppError('VB_ADMIN role not seeded.', 500, 'ROLE_NOT_CONFIGURED');

  const rawInvitationToken = generateOpaqueToken(32);
  const invitationExpiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60 * 1000);
  const adminId = randomUUID();
  const userCode = `VBA-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;

  await prisma.$transaction(async (tx) => {
    await tx.user.create({
      data: {
        id: adminId,
        userCode,
        mobileEncrypted: encrypt(mobileNumber),
        mobileLookupHash: hmac(mobileNumber),
        mobileLastFour: mobileNumber.slice(-4),
        emailEncrypted: encrypt(emailAddress),
        emailLookupHash: hmac(emailAddress),
      },
    });

    await tx.userProfile.create({
      data: { userId: adminId, fullName },
    });

    await tx.userRole.create({
      data: {
        userId: adminId,
        applicationId,
        roleId: vbRole.id,
        assignedBy: actorUserId,
      },
    });

    if (permissionOverrides.length > 0) {
      const codes = permissionOverrides.map((o) => o.code);
      const perms = await tx.permission.findMany({
        where: { permissionCode: { in: codes } },
        select: { id: true, permissionCode: true },
      });
      const permByCode = new Map(perms.map((p) => [p.permissionCode, p.id]));

      for (const ov of permissionOverrides) {
        const permId = permByCode.get(ov.code);
        if (!permId) {
          throw new AppError(`Unknown permission code: ${ov.code}`, 422, 'UNKNOWN_PERMISSION');
        }
        await tx.userPermission.create({
          data: {
            userId: adminId,
            applicationId,
            permissionId: permId,
            isAllowed: ov.allowed,
            assignedBy: actorUserId,
          },
        });
      }
    }

    await tx.adminInvitation.create({
      data: {
        adminUserId: adminId,
        purpose: 'INVITATION',
        tokenHash: hashOpaqueToken(rawInvitationToken),
        createdBy: actorUserId,
        expiresAt: invitationExpiresAt,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        targetUserId: adminId,
        applicationId,
        action: 'VB_ADMIN_PROVISIONED',
        moduleName: 'superAdmin',
        entityType: 'user',
        entityId: adminId,
        eventDetails: { userCode },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });
  });

  await sendEmail({
    to: emailAddress,
    subject: 'SIFGuru Admin Portal — Invitation',
    text: `You have been invited as a VB Administrator. Use this single-use invitation token to set your password and enroll MFA: ${rawInvitationToken}. Expires in ${INVITATION_TTL_HOURS} hours.`,
    html: `<p>You have been invited as a VB Administrator on SIFGuru.</p><p>Invitation token: <code>${rawInvitationToken}</code></p><p>Expires in ${INVITATION_TTL_HOURS} hours.</p>`,
    purpose: 'VB_ADMIN_INVITATION',
    requestId,
  });

  return { adminId, invitationExpiresAt };
}

export async function getVbAdmin({ adminId, applicationId }) {
  const user = await prisma.user.findFirst({
    where: {
      id: adminId,
      userRoles: { some: { applicationId, role: { roleCode: 'VB_ADMIN' } } },
    },
    include: {
      profile: { select: { fullName: true } },
      mfaCredentials: { where: { revokedAt: null } },
    },
  });
  if (!user) throw new AppError('VB Admin not found.', 404, 'ADMIN_NOT_FOUND');

  const { permissions } = await resolveEffectivePermissions(adminId, applicationId);
  return {
    ...formatAdminSummary(user, 'VB_ADMIN'),
    permissions,
  };
}

export async function updateVbAdmin({
  adminId,
  applicationId,
  actorUserId,
  fullName,
  reason,
  ipAddress,
  requestId,
}) {
  const user = await prisma.user.findFirst({
    where: {
      id: adminId,
      userRoles: { some: { applicationId, role: { roleCode: 'VB_ADMIN' } } },
    },
    include: { profile: true, mfaCredentials: { where: { revokedAt: null } } },
  });
  if (!user) throw new AppError('VB Admin not found.', 404, 'ADMIN_NOT_FOUND');

  if (fullName) {
    await prisma.$transaction([
      prisma.userProfile.update({
        where: { userId: adminId },
        data: { fullName },
      }),
      prisma.auditLog.create({
        data: {
          actorUserId,
          actorRole: 'SUPER_ADMIN',
          targetUserId: adminId,
          applicationId,
          action: 'VB_ADMIN_UPDATED',
          moduleName: 'superAdmin',
          entityType: 'user',
          entityId: adminId,
          eventDetails: { reason, updatedFields: ['fullName'] },
          requestId: requestId || randomUUID(),
          ipAddress: ipAddress || null,
        },
      }),
    ]);
  }

  return getVbAdmin({ adminId, applicationId });
}

export async function resetVbAdminMfa({
  adminId,
  applicationId,
  actorUserId,
  actorSessionId,
  reason,
  recentMfaProof,
  ipAddress,
  requestId,
}) {
  await consumeRecentMfaProof({
    proofToken: recentMfaProof,
    userId: actorUserId,
    sessionId: actorSessionId,
  });

  const user = await prisma.user.findFirst({
    where: {
      id: adminId,
      userRoles: { some: { applicationId, role: { roleCode: 'VB_ADMIN' } } },
    },
    select: { id: true, emailEncrypted: true },
  });
  if (!user) throw new AppError('VB Admin not found.', 404, 'ADMIN_NOT_FOUND');

  const rawToken = generateOpaqueToken(32);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60 * 1000);
  const now = new Date();

  await prisma.$transaction([
    prisma.mfaCredential.updateMany({
      where: { userId: adminId, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.userSession.updateMany({
      where: { userId: adminId, revokedAt: null },
      data: { revokedAt: now, revocationReason: 'ADMIN_MFA_RESET' },
    }),
    prisma.adminInvitation.create({
      data: {
        adminUserId: adminId,
        purpose: 'INVITATION',
        tokenHash: hashOpaqueToken(rawToken),
        createdBy: actorUserId,
        expiresAt,
      },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        targetUserId: adminId,
        applicationId,
        action: 'VB_ADMIN_MFA_RESET',
        moduleName: 'superAdmin',
        entityType: 'user',
        entityId: adminId,
        eventDetails: { reason },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);

  await sendEmail({
    to: decrypt(user.emailEncrypted),
    subject: 'SIFGuru Admin — MFA Recovery Invitation',
    text: `Your administrator MFA has been reset. Use this single-use token to re-enroll MFA: ${rawToken}.`,
    html: `<p>Your administrator MFA has been reset. Token: <code>${rawToken}</code></p>`,
    purpose: 'ADMIN_MFA_RESET',
    requestId,
  });

  return { accepted: true };
}

export async function resendVbAdminInvitation({
  adminId,
  applicationId,
  actorUserId,
  reason,
  ipAddress,
  requestId,
}) {
  const user = await prisma.user.findFirst({
    where: {
      id: adminId,
      userRoles: { some: { applicationId, role: { roleCode: 'VB_ADMIN' } } },
    },
    select: { id: true, emailEncrypted: true },
  });
  if (!user) throw new AppError('VB Admin not found.', 404, 'ADMIN_NOT_FOUND');

  const rawToken = generateOpaqueToken(32);
  const expiresAt = new Date(Date.now() + INVITATION_TTL_HOURS * 60 * 60 * 1000);
  const now = new Date();

  await prisma.$transaction([
    prisma.adminInvitation.updateMany({
      where: { adminUserId: adminId, purpose: 'INVITATION', consumedAt: null, revokedAt: null },
      data: { revokedAt: now },
    }),
    prisma.adminInvitation.create({
      data: {
        adminUserId: adminId,
        purpose: 'INVITATION',
        tokenHash: hashOpaqueToken(rawToken),
        createdBy: actorUserId,
        expiresAt,
      },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        targetUserId: adminId,
        applicationId,
        action: 'VB_ADMIN_INVITATION_RESENT',
        moduleName: 'superAdmin',
        entityType: 'user',
        entityId: adminId,
        eventDetails: { reason },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);

  await sendEmail({
    to: decrypt(user.emailEncrypted),
    subject: 'SIFGuru Admin Portal — Invitation Resent',
    text: `Your invitation token: ${rawToken}. Expires in ${INVITATION_TTL_HOURS} hours.`,
    html: `<p>Invitation token: <code>${rawToken}</code></p>`,
    purpose: 'VB_ADMIN_INVITATION',
    requestId,
  });

  return { expiresAt };
}

// ---------------------------------------------------------------------------
// 60–63. Roles & Permissions
// ---------------------------------------------------------------------------

export async function listRoles() {
  const roles = await prisma.role.findMany({ orderBy: { roleCode: 'asc' } });
  return roles.map((r) => ({
    id: r.id,
    code: r.roleCode,
    name: r.roleName,
    description: r.description,
  }));
}

export async function listPermissions() {
  const perms = await prisma.permission.findMany({ orderBy: { permissionCode: 'asc' } });
  return perms.map((p) => ({
    id: p.id,
    code: p.permissionCode,
    name: p.permissionName,
    description: p.description,
  }));
}

export async function getAdminPermissions({ adminId, applicationId }) {
  const { roleCode, permissions } = await resolveEffectivePermissions(adminId, applicationId);
  if (!roleCode) throw new AppError('Admin not found.', 404, 'ADMIN_NOT_FOUND');
  return permissions;
}

export async function replaceAdminPermissions({
  adminId,
  applicationId,
  actorUserId,
  permissions: overrides,
  reason,
  ipAddress,
  requestId,
}) {
  const userRole = await prisma.userRole.findUnique({
    where: { userId_applicationId: { userId: adminId, applicationId } },
    include: { role: true },
  });

  if (!userRole || userRole.role.roleCode !== 'VB_ADMIN') {
    throw new AppError('Target must be a VB Admin in this application.', 404, 'ADMIN_NOT_FOUND');
  }

  for (const ov of overrides) {
    if (SUPER_ADMIN_ONLY_PERMISSIONS.has(ov.code)) {
      throw new AppError(
        `Permission '${ov.code}' cannot be delegated to VB_ADMIN.`,
        403,
        'PERMISSION_CEILING_EXCEEDED',
      );
    }
  }

  const codes = overrides.map((o) => o.code);
  const dbPerms = await prisma.permission.findMany({
    where: { permissionCode: { in: codes } },
    select: { id: true, permissionCode: true },
  });
  const permByCode = new Map(dbPerms.map((p) => [p.permissionCode, p.id]));

  await prisma.$transaction(async (tx) => {
    await tx.userPermission.deleteMany({
      where: { userId: adminId, applicationId },
    });

    for (const ov of overrides) {
      const permissionId = permByCode.get(ov.code);
      if (!permissionId) {
        throw new AppError(`Unknown permission code: ${ov.code}`, 422, 'UNKNOWN_PERMISSION');
      }
      await tx.userPermission.create({
        data: {
          userId: adminId,
          applicationId,
          permissionId,
          isAllowed: ov.allowed,
          assignedBy: actorUserId,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        targetUserId: adminId,
        applicationId,
        action: 'VB_ADMIN_PERMISSIONS_UPDATED',
        moduleName: 'superAdmin',
        entityType: 'user_permissions',
        entityId: adminId,
        eventDetails: { reason, overrides },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });
  });

  await invalidatePermissionCache(adminId, applicationId);
  const { permissions } = await resolveEffectivePermissions(adminId, applicationId);
  return permissions;
}

// ---------------------------------------------------------------------------
// 64–67. System Health & Telemetry
// ---------------------------------------------------------------------------

export async function getSystemHealth() {
  const checkedAt = new Date();
  const dbStart = Date.now();
  let dbOk = false;
  let dbLatency = null;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbOk = true;
    dbLatency = Date.now() - dbStart;
  } catch {
    dbOk = false;
  }

  const redisStart = Date.now();
  let redisOk = false;
  let redisLatency = null;
  try {
    const pong = await redis.ping();
    redisOk = pong === 'PONG';
    redisLatency = Date.now() - redisStart;
  } catch {
    redisOk = false;
  }

  const smtpStatus = await verifySmtpConnection();

  return [
    { service: 'api', operational: true, checkedAt, latencyMs: 0 },
    { service: 'postgresql', operational: dbOk, checkedAt, latencyMs: dbLatency },
    { service: 'redis', operational: redisOk, checkedAt, latencyMs: redisLatency },
    { service: 'smtp', operational: smtpStatus.operational, checkedAt, latencyMs: smtpStatus.latencyMs },
  ];
}

export async function getDatabaseMetrics() {
  const start = Date.now();
  try {
    const [connRows, sizeRows] = await Promise.all([
      prisma.$queryRaw`SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname = current_database()`,
      prisma.$queryRaw`SELECT pg_database_size(current_database())::bigint AS bytes`,
    ]);
    return {
      operational: true,
      activeConnections: connRows[0]?.active ?? 0,
      storageBytes: Number(sizeRows[0]?.bytes ?? 0),
      latencyMs: Date.now() - start,
    };
  } catch {
    return {
      operational: false,
      activeConnections: 0,
      storageBytes: 0,
      latencyMs: Date.now() - start,
    };
  }
}

export async function getRedisMetrics() {
  const start = Date.now();
  try {
    const info = await redis.info('memory');
    const match = info.match(/used_memory:(\d+)/);
    return {
      operational: true,
      usedMemoryBytes: match ? Number(match[1]) : 0,
      latencyMs: Date.now() - start,
    };
  } catch {
    return {
      operational: false,
      usedMemoryBytes: 0,
      latencyMs: Date.now() - start,
    };
  }
}

export async function getEmailMetrics({ applicationId, from, to }) {
  const createdAt = {
    ...(from && { gte: from }),
    ...(to && { lte: to }),
  };
  const baseWhere = {
    applicationId,
    channel: 'EMAIL',
    ...(from || to ? { createdAt } : {}),
  };
  const now = new Date();

  const [
    smtpStatus,
    totalRequests,
    acceptedCount,
    failedCount,
    verifiedCount,
    expiredCount,
    attemptAgg,
  ] = await Promise.all([
    verifySmtpConnection(),
    prisma.otpRequest.count({ where: baseWhere }),
    prisma.otpRequest.count({ where: { ...baseWhere, deliveryStatus: 'ACCEPTED' } }),
    prisma.otpRequest.count({ where: { ...baseWhere, deliveryStatus: 'FAILED' } }),
    prisma.otpRequest.count({ where: { ...baseWhere, verifiedAt: { not: null } } }),
    prisma.otpRequest.count({
      where: { ...baseWhere, verifiedAt: null, expiresAt: { lte: now } },
    }),
    prisma.otpRequest.aggregate({
      where: baseWhere,
      _sum: { attemptCount: true },
    }),
  ]);

  return {
    smtpOperational: smtpStatus.operational,
    smtpLatencyMs: smtpStatus.latencyMs,
    smtpErrorCategory: smtpStatus.errorCategory,
    totalRequests,
    acceptedCount,
    failedCount,
    verifiedCount,
    failedVerificationAttempts: attemptAgg._sum?.attemptCount ?? 0,
    expiredCount,
  };
}

export async function getSmsMetrics({ applicationId, from, to }) {
  const createdAt = {
    ...(from && { gte: from }),
    ...(to && { lte: to }),
  };
  const baseWhere = {
    applicationId,
    channel: 'SMS',
    ...(from || to ? { createdAt } : {}),
  };

  const [acceptedCount, failedCount, confirmedDeliveredCount, unknownCount] = await Promise.all([
    prisma.otpRequest.count({ where: { ...baseWhere, deliveryStatus: 'ACCEPTED' } }),
    prisma.otpRequest.count({ where: { ...baseWhere, deliveryStatus: 'FAILED' } }),
    prisma.otpRequest.count({ where: { ...baseWhere, deliveryStatus: 'DELIVERED' } }),
    prisma.otpRequest.count({ where: { ...baseWhere, deliveryStatus: { in: ['PENDING', 'UNKNOWN'] } } }),
  ]);

  return {
    acceptedCount,
    failedCount,
    confirmedDeliveredCount,
    unknownCount,
    balance: null,
  };
}

// ---------------------------------------------------------------------------
// 68–70. Audit Logs & Security History
// ---------------------------------------------------------------------------

export async function listAuditLogs({ applicationId, page, limit, actorId, action, from, to }) {
  const where = {
    applicationId,
    ...(actorId && { actorUserId: actorId }),
    ...(action && { action }),
    ...(from || to
      ? { createdAt: { ...(from && { gte: from }), ...(to && { lte: to }) } }
      : {}),
  };

  const [totalRecords, rows] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((a) => ({
      eventId: String(a.id),
      actorId: a.actorUserId,
      action: a.action,
      targetId: a.targetUserId,
      occurredAt: a.createdAt,
      requestId: a.requestId,
      sanitizedDetails: a.eventDetails,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function listLoginAttempts({ applicationId, page, limit, from, to, outcome }) {
  const where = {
    applicationId,
    ...(outcome && { loginSuccess: outcome === 'SUCCESS' }),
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
      failureCategory: l.failureReason,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function listSecurityEvents({ applicationId, page, limit, from, to, category }) {
  return listAuditLogs({
    applicationId,
    page,
    limit,
    action: category,
    from,
    to,
  });
}

// ---------------------------------------------------------------------------
// 71–74. Technical User Diagnostics & Support
// ---------------------------------------------------------------------------

export async function listTechnicalUsers({ applicationId, page, limit, userCode }) {
  const where = {
    userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
    ...(userCode && { userCode: { contains: userCode, mode: 'insensitive' } }),
  };

  const [totalRecords, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      include: {
        profile: { select: { fullName: true, panLastFour: true } },
        devices: { select: { platform: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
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

export async function getUserDiagnostics({ userId, applicationId }) {
  const user = await prisma.user.findFirst({
    where: {
      id: userId,
      userRoles: { some: { applicationId, role: { roleCode: 'CLIENT' } } },
    },
    include: {
      devices: { orderBy: { lastSeenAt: 'desc' } },
      sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } } },
      loginHistory: {
        where: { loginSuccess: false },
        orderBy: { loggedAt: 'desc' },
        take: 5,
      },
    },
  });

  if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

  return {
    userId: user.id,
    platforms: [...new Set(user.devices.map((d) => d.platform))],
    latestAppVersion: user.devices[0]?.appVersion || null,
    lastLoginAt: user.lastLoginAt,
    recentErrorCodes: user.loginHistory.map((l) => l.failureReason).filter(Boolean),
    activeSessionCount: user.sessions.length,
  };
}

export async function revokeUserSessions({
  userId,
  applicationId,
  actorUserId,
  actorSessionId,
  reason,
  recentMfaProof,
  ipAddress,
  requestId,
}) {
  await consumeRecentMfaProof({
    proofToken: recentMfaProof,
    userId: actorUserId,
    sessionId: actorSessionId,
  });

  const now = new Date();
  const [res] = await prisma.$transaction([
    prisma.userSession.updateMany({
      where: { userId, applicationId, revokedAt: null },
      data: { revokedAt: now, revocationReason: `SUPER_ADMIN: ${reason.slice(0, 80)}` },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        targetUserId: userId,
        applicationId,
        action: 'USER_SESSIONS_REVOKED_BY_ADMIN',
        moduleName: 'superAdmin',
        entityType: 'user',
        entityId: userId,
        eventDetails: { reason },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);

  return { revokedCount: res.count };
}

export async function listTechnicalSupport({ applicationId, page, limit, category }) {
  const where = {
    applicationId,
    isTechnicalEscalation: true,
    ...(category && { issueCategory: category }),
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

