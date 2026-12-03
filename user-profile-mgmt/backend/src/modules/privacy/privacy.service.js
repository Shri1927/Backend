import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { verifyPassword } from '../../security/password.js';
import { lockClientIdentity } from '../../security/clientAccess.js';

const API_TO_DB_REQUEST_TYPE = {
  ACCESS: 'ACCESS',
  CORRECTION: 'CORRECTION',
  ERASURE: 'DELETION',
  WITHDRAWAL: 'WITHDRAW_CONSENT',
};

const DB_TO_API_REQUEST_TYPE = {
  ACCESS: 'ACCESS',
  CORRECTION: 'CORRECTION',
  DELETION: 'ERASURE',
  WITHDRAW_CONSENT: 'WITHDRAWAL',
};

/**
 * 24. Submit a client privacy request (requires currentPassword re-auth).
 */
export async function createPrivacyRequest({
  userId,
  applicationId,
  requestType,
  details,
  currentPassword,
  ipAddress,
  requestId,
}) {
  const cred = await prisma.userCredential.findUnique({ where: { userId } });
  if (!cred || !(await verifyPassword(cred.passwordHash, currentPassword))) {
    throw new AppError('Current password is incorrect.', 401, 'INVALID_CREDENTIALS');
  }

  const dbType = API_TO_DB_REQUEST_TYPE[requestType];
  const now = new Date();

  const record = await prisma.$transaction(async (tx) => {
    if (requestType === 'ERASURE') await lockClientIdentity(tx, userId);
    const created = await tx.privacyRequest.create({
      data: {
        userId,
        applicationId,
        requestType: dbType,
        requestDetails: details || null,
        identityVerifiedAt: now,
      },
    });

    // If ERASURE, immediately revoke active sessions as part of deletion initiation
    if (requestType === 'ERASURE') {
      await tx.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now, revocationReason: 'ERASURE_INITIATED' },
      });
    }

    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'PRIVACY_REQUEST_CREATED',
        moduleName: 'privacy',
        entityType: 'privacy_request',
        entityId: created.id,
        eventDetails: { requestType },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    return created;
  });

  return {
    requestId: record.id,
    requestType: DB_TO_API_REQUEST_TYPE[record.requestType],
    requestedAt: record.requestedAt,
    completedAt: record.completedAt,
    sanitizedResolution: record.resolutionNotes,
  };
}

/**
 * 25. List own privacy requests.
 */
export async function listOwnPrivacyRequests({ userId, applicationId, page, limit }) {
  const where = { userId, applicationId };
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
      requestType: DB_TO_API_REQUEST_TYPE[r.requestType],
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

/**
 * 26. List own consent records.
 */
export async function listOwnConsents({ userId, applicationId, page, limit }) {
  const where = { userId, applicationId };
  const [totalRecords, rows] = await Promise.all([
    prisma.userConsent.count({ where }),
    prisma.userConsent.findMany({
      where,
      include: { legalDocument: { select: { version: true } } },
      orderBy: [{ acceptedAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((c) => ({
      documentId: c.legalDocumentId,
      documentVersion: c.legalDocument.version,
      purposeCode: c.purposeCode,
      decision: c.withdrawnAt ? 'WITHDRAWN' : c.recordType,
      recordedAt: c.withdrawnAt || c.acceptedAt,
    })),
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

/**
 * 98. Record versioned consent, notice acknowledgment, terms acceptance, or withdrawal.
 */
export async function recordConsent({
  userId,
  applicationId,
  documentId,
  purposeCode,
  decision,
  ipAddress,
  requestId,
}) {
  const doc = await prisma.legalDocument.findUnique({
    where: { id_applicationId: { id: documentId, applicationId } },
  });
  if (!doc) {
    throw new AppError('Legal document not found.', 404, 'DOCUMENT_NOT_FOUND');
  }

  const now = new Date();
  const recordType =
    decision === 'ACCEPTED'
      ? 'TERMS_ACCEPTANCE'
      : decision === 'ACKNOWLEDGED'
        ? 'NOTICE_ACKNOWLEDGMENT'
        : 'CONSENT';

  const consent = await prisma.$transaction(async (tx) => {
    const created = await tx.userConsent.create({
      data: {
        userId,
        applicationId,
        legalDocumentId: documentId,
        purposeCode,
        recordType,
        acceptedAt: now,
        withdrawnAt: decision === 'WITHDRAWN' ? now : null,
        captureSource: 'MOBILE_APP',
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'CONSENT_RECORDED',
        moduleName: 'privacy',
        entityType: 'user_consent',
        entityId: created.id,
        eventDetails: { documentId, purposeCode, decision },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    return created;
  });

  return {
    documentId: consent.legalDocumentId,
    documentVersion: doc.version,
    purposeCode: consent.purposeCode,
    decision,
    recordedAt: consent.withdrawnAt || consent.acceptedAt,
  };
}

/**
 * 86. Public endpoint: list published legal documents for SIFGuru.
 */
export async function listLegalDocuments() {
  const app = await prisma.application.findUnique({
    where: { applicationCode: 'SIFGURU' },
    select: { id: true },
  });
  if (!app) return [];

  const docs = await prisma.legalDocument.findMany({
    where: { applicationId: app.id, effectiveAt: { lte: new Date() } },
    orderBy: [{ effectiveAt: 'desc' }, { id: 'asc' }],
  });

  return docs.map((d) => ({
    documentId: d.id,
    documentType: d.documentType,
    version: d.version,
    documentUrl: d.documentUrl,
    effectiveAt: d.effectiveAt,
    contentHash: d.contentHash,
  }));
}

