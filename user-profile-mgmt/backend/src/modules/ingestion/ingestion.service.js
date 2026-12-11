import crypto from 'node:crypto';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import { decrypt, encrypt } from '../../security/encryption.js';
import { createGmailConnector } from './connectors/gmail-connector.interface.js';
import { extractDbfFromZip } from './extractor.bridge.js';
import { mapDbfRecord, verifyMappingCompatibility } from './mapper.service.js';
import { classifyInvestmentScheme, getSifCatalog } from './classifier.service.js';
import { validateMappedRecord } from './validator.service.js';
import { persistValidatedTransaction, quarantineRecord } from './reconciliation.service.js';

function sanitizeAccount(account) {
  return {
    id: account.id,
    accountName: account.accountName,
    gmailAddress: account.gmailAddress,
    authMethod: account.authMethod,
    hasCredential: Boolean(account.credentialEncrypted),
    connectionStatus: account.connectionStatus,
    isActive: account.isActive,
    lastConnectionTestAt: account.lastConnectionTestAt,
    lastSyncedAt: account.lastSyncedAt,
    lastErrorSummary: account.lastErrorSummary,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
  };
}

function sanitizeSource(source) {
  return {
    id: source.id,
    gmailAccountId: source.gmailAccountId,
    gmailAddress: source.gmailAccount?.gmailAddress || null,
    sourceName: source.sourceName,
    providerName: source.providerName,
    authorizedSenders: source.authorizedSenders,
    subjectPattern: source.subjectPattern,
    attachmentPattern: source.attachmentPattern,
    expectedAttachmentFormat: source.expectedAttachmentFormat,
    expectedInternalFormat: source.expectedInternalFormat,
    reportType: source.reportType,
    hasZipPassword: Boolean(source.zipPasswordEncrypted),
    passwordVersion: source.passwordVersion,
    mappingProfileId: source.mappingProfileId,
    mappingProfileName: source.mappingProfile?.profileName || null,
    syncIntervalMinutes: source.syncIntervalMinutes,
    historicalStartDate: source.historicalStartDate,
    isActive: source.isActive,
    lastSyncedAt: source.lastSyncedAt,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  };
}

export async function listGmailAccounts(applicationId) {
  const rows = await prisma.gmailAccount.findMany({
    where: { applicationId },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(sanitizeAccount);
}

export async function createGmailAccount({
  applicationId,
  actorUserId,
  accountName,
  gmailAddress,
  authMethod = 'IMAP_APP_PASSWORD',
  appPassword,
  isActive = false,
  requestId,
  ipAddress,
}) {
  const created = await prisma.$transaction(async (tx) => {
    const acc = await tx.gmailAccount.create({
      data: {
        applicationId,
        accountName,
        gmailAddress: gmailAddress.trim().toLowerCase(),
        authMethod,
        credentialEncrypted: encrypt(appPassword),
        isActive,
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        applicationId,
        action: 'INGEST_GMAIL_ACCOUNT_CREATED',
        moduleName: 'ingestion',
        entityType: 'gmail_account',
        entityId: acc.id,
        eventDetails: { gmailAddress: acc.gmailAddress, authMethod, isActive },
        requestId,
        ipAddress,
      },
    });
    return acc;
  });
  return sanitizeAccount(created);
}

export async function updateGmailAccount({
  applicationId,
  accountId,
  actorUserId,
  accountName,
  appPassword,
  isActive,
  requestId,
  ipAddress,
}) {
  const existing = await prisma.gmailAccount.findFirst({
    where: { id: accountId, applicationId },
  });
  if (!existing) throw new AppError('Gmail account not found.', 404, 'NOT_FOUND');

  const updated = await prisma.$transaction(async (tx) => {
    const acc = await tx.gmailAccount.update({
      where: { id: accountId },
      data: {
        ...(accountName !== undefined ? { accountName } : {}),
        ...(appPassword ? { credentialEncrypted: encrypt(appPassword) } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        applicationId,
        action: 'INGEST_GMAIL_ACCOUNT_UPDATED',
        moduleName: 'ingestion',
        entityType: 'gmail_account',
        entityId: acc.id,
        eventDetails: {
          updatedFields: [
            ...(accountName !== undefined ? ['accountName'] : []),
            ...(appPassword ? ['credential'] : []),
            ...(isActive !== undefined ? ['isActive'] : []),
          ],
        },
        requestId,
        ipAddress,
      },
    });
    return acc;
  });
  return sanitizeAccount(updated);
}

export async function testGmailAccountConnection({
  applicationId,
  accountId,
  connectorFactory = createGmailConnector,
}) {
  const account = await prisma.gmailAccount.findFirst({
    where: { id: accountId, applicationId },
  });
  if (!account) throw new AppError('Gmail account not found.', 404, 'NOT_FOUND');

  const secret = decrypt(account.credentialEncrypted);
  const connector = connectorFactory({
    authMethod: account.authMethod,
    gmailAddress: account.gmailAddress,
    secret,
  });

  const now = new Date();
  try {
    const result = await connector.testConnection();
    const updated = await prisma.gmailAccount.update({
      where: { id: account.id },
      data: {
        connectionStatus: 'CONNECTED',
        lastConnectionTestAt: now,
        lastErrorSummary: null,
      },
    });
    return { ok: true, account: sanitizeAccount(updated), details: result };
  } catch (err) {
    const msg = String(err?.message || 'Connection failed').slice(0, 450);
    const isAuthErr = /auth|invalid credentials|login|password/i.test(msg);
    const updated = await prisma.gmailAccount.update({
      where: { id: account.id },
      data: {
        connectionStatus: isAuthErr ? 'AUTH_FAILED' : 'ERROR',
        lastConnectionTestAt: now,
        lastErrorSummary: msg,
      },
    });
    return { ok: false, account: sanitizeAccount(updated), error: msg };
  }
}

export async function listReportSources(applicationId) {
  const rows = await prisma.reportSource.findMany({
    where: { applicationId },
    include: {
      gmailAccount: { select: { gmailAddress: true } },
      mappingProfile: { select: { profileName: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map(sanitizeSource);
}

export async function createReportSource({
  applicationId,
  actorUserId,
  gmailAccountId,
  sourceName,
  providerName,
  authorizedSenders,
  subjectPattern = '',
  attachmentPattern = '*.zip',
  reportType,
  zipPassword,
  mappingProfileId,
  syncIntervalMinutes = 5,
  historicalStartDate,
  isActive = false,
  requestId,
  ipAddress,
}) {
  const account = await prisma.gmailAccount.findFirst({
    where: { id: gmailAccountId, applicationId },
  });
  if (!account) throw new AppError('Gmail account not found.', 404, 'NOT_FOUND');

  const created = await prisma.$transaction(async (tx) => {
    const src = await tx.reportSource.create({
      data: {
        applicationId,
        gmailAccountId,
        sourceName,
        providerName,
        authorizedSenders: authorizedSenders.map((s) => s.trim().toLowerCase()),
        subjectPattern,
        attachmentPattern,
        reportType,
        zipPasswordEncrypted: zipPassword ? encrypt(zipPassword) : null,
        mappingProfileId: mappingProfileId || null,
        syncIntervalMinutes,
        historicalStartDate: historicalStartDate ? new Date(historicalStartDate) : null,
        isActive,
      },
      include: {
        gmailAccount: { select: { gmailAddress: true } },
        mappingProfile: { select: { profileName: true } },
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        applicationId,
        action: 'INGEST_SOURCE_CREATED',
        moduleName: 'ingestion',
        entityType: 'report_source',
        entityId: src.id,
        eventDetails: { sourceName, providerName, reportType, isActive },
        requestId,
        ipAddress,
      },
    });
    return src;
  });
  return sanitizeSource(created);
}

export async function updateReportSource({
  applicationId,
  sourceId,
  actorUserId,
  updates,
  requestId,
  ipAddress,
}) {
  const existing = await prisma.reportSource.findFirst({
    where: { id: sourceId, applicationId },
  });
  if (!existing) throw new AppError('Report source not found.', 404, 'NOT_FOUND');

  const data = {};
  if (updates.sourceName !== undefined) data.sourceName = updates.sourceName;
  if (updates.authorizedSenders !== undefined) {
    data.authorizedSenders = updates.authorizedSenders.map((s) => s.trim().toLowerCase());
  }
  if (updates.subjectPattern !== undefined) data.subjectPattern = updates.subjectPattern;
  if (updates.attachmentPattern !== undefined) data.attachmentPattern = updates.attachmentPattern;
  if (updates.mappingProfileId !== undefined) data.mappingProfileId = updates.mappingProfileId;
  if (updates.syncIntervalMinutes !== undefined) data.syncIntervalMinutes = updates.syncIntervalMinutes;
  if (updates.isActive !== undefined) data.isActive = updates.isActive;
  if (updates.zipPassword) {
    data.zipPasswordEncrypted = encrypt(updates.zipPassword);
    data.passwordVersion = existing.passwordVersion + 1;
  }

  const updated = await prisma.$transaction(async (tx) => {
    const src = await tx.reportSource.update({
      where: { id: sourceId },
      data,
      include: {
        gmailAccount: { select: { gmailAddress: true } },
        mappingProfile: { select: { profileName: true } },
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        applicationId,
        action: 'INGEST_SOURCE_UPDATED',
        moduleName: 'ingestion',
        entityType: 'report_source',
        entityId: src.id,
        eventDetails: { updatedFields: Object.keys(data) },
        requestId,
        ipAddress,
      },
    });
    return src;
  });
  return sanitizeSource(updated);
}

export async function listMappingProfiles(applicationId) {
  return prisma.mappingProfile.findMany({
    where: { applicationId },
    orderBy: [{ providerCode: 'asc' }, { reportType: 'asc' }, { version: 'desc' }],
  });
}

export async function createMappingProfile({
  applicationId,
  actorUserId,
  providerCode,
  reportType,
  profileName,
  dbfColumnSignature,
  fieldMappings,
  requiredFields = [],
  normalizationRules = {},
  allowedTxnTypes = [],
  isActive = true,
  requestId,
  ipAddress,
}) {
  const latest = await prisma.mappingProfile.findFirst({
    where: { applicationId, providerCode, reportType },
    orderBy: { version: 'desc' },
    select: { version: true },
  });
  const version = (latest?.version || 0) + 1;

  return prisma.$transaction(async (tx) => {
    const created = await tx.mappingProfile.create({
      data: {
        applicationId,
        providerCode,
        reportType,
        profileName,
        version,
        dbfColumnSignature: dbfColumnSignature || null,
        fieldMappings,
        requiredFields,
        normalizationRules,
        allowedTxnTypes,
        isActive,
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId,
        actorRole: 'SUPER_ADMIN',
        applicationId,
        action: 'INGEST_MAPPING_CREATED',
        moduleName: 'ingestion',
        entityType: 'mapping_profile',
        entityId: created.id,
        eventDetails: { providerCode, reportType, version },
        requestId,
        ipAddress,
      },
    });
    return created;
  });
}

/**
 * Process a single downloaded ZIP buffer through decryption, DBF parsing, mapping,
 * validation, SIF classification, duplicate prevention, and persistence/quarantine.
 */
export async function processAttachmentBuffer({
  source,
  attachmentRecord,
  zipBuffer,
  jobId,
  extractor = extractDbfFromZip,
  sifCatalog = null,
}) {
  const password = source.zipPasswordEncrypted ? decrypt(source.zipPasswordEncrypted) : '';
  const extraction = await extractor({ zipBuffer, password });

  if (!extraction.ok) {
    const nonRetryable = new Set([
      'WRONG_PASSWORD',
      'CORRUPT_ARCHIVE',
      'PATH_TRAVERSAL',
      'ZIP_BOMB',
      'UNSAFE_ENTRY',
      'NO_DBF_FOUND',
    ]);
    const isDecryptErr = extraction.errorCode === 'WRONG_PASSWORD';
    await prisma.processedAttachment.update({
      where: { id: attachmentRecord.id },
      data: {
        status: isDecryptErr ? 'DECRYPT_FAILED' : 'PARSE_FAILED',
        failureCategory: extraction.errorCode || 'EXTRACTION_FAILED',
        errorSummary: String(extraction.message || 'Extraction failed').slice(0, 480),
        retryCount: { increment: 1 },
        nextRetryAt: nonRetryable.has(extraction.errorCode)
          ? null
          : new Date(Date.now() + 5 * 60 * 1000),
      },
    });
    return {
      ok: false,
      failureCategory: extraction.errorCode,
      errorSummary: extraction.message,
      filesDecrypted: 0,
      recordsExtracted: 0,
      validSifRecords: 0,
      recordsImported: 0,
      recordsDuplicate: 0,
      recordsExcludedMf: 0,
      recordsQuarantined: 0,
      recordsUnmatched: 0,
    };
  }

  const catalog = sifCatalog ?? (await getSifCatalog());
  const mappingProfile = source.mappingProfile;
  const stats = {
    ok: true,
    filesDecrypted: extraction.files?.length || 0,
    recordsExtracted: 0,
    validSifRecords: 0,
    recordsImported: 0,
    recordsDuplicate: 0,
    recordsExcludedMf: 0,
    recordsQuarantined: 0,
    recordsUnmatched: 0,
  };

  for (const file of extraction.files || []) {
    const compat = verifyMappingCompatibility(file, mappingProfile);
    if (!compat.ok) {
      await quarantineRecord({
        applicationId: source.applicationId,
        attachmentId: attachmentRecord.id,
        jobId,
        rowNumber: 0,
        internalFilename: file.filename,
        failureStage: 'SCHEMA',
        rawPayload: {
          filename: file.filename,
          schemaSignature: file.schemaSignature,
          fieldNames: (file.fields || []).map((f) => f.name),
        },
        validationErrors: [{ field: '_schema', message: compat.reason }],
      });
      stats.recordsQuarantined += 1;
      continue;
    }

    for (const rec of file.records || []) {
      stats.recordsExtracted += 1;
      const mapped = mapDbfRecord(rec.data, mappingProfile);
      const validation = validateMappedRecord(mapped, mappingProfile);

      if (!validation.valid) {
        await quarantineRecord({
          applicationId: source.applicationId,
          attachmentId: attachmentRecord.id,
          jobId,
          rowNumber: rec.rowNumber,
          internalFilename: file.filename,
          failureStage: 'VALIDATION',
          rawPayload: rec.data,
          validationErrors: validation.errors,
        });
        stats.recordsQuarantined += 1;
        continue;
      }

      const classification = classifyInvestmentScheme(mapped, catalog);
      if (classification.category === 'MUTUAL_FUND') {
        stats.recordsExcludedMf += 1;
        continue;
      }
      if (classification.category !== 'SIF') {
        await quarantineRecord({
          applicationId: source.applicationId,
          attachmentId: attachmentRecord.id,
          jobId,
          rowNumber: rec.rowNumber,
          internalFilename: file.filename,
          failureStage: 'CLASSIFICATION',
          rawPayload: rec.data,
          validationErrors: [
            {
              field: 'scheme_code',
              message: 'Scheme could not be verified as a registered SIF strategy.',
            },
          ],
        });
        stats.recordsQuarantined += 1;
        continue;
      }

      stats.validSifRecords += 1;
      const persisted = await persistValidatedTransaction({
        applicationId: source.applicationId,
        attachmentId: attachmentRecord.id,
        sourceProvider: source.providerName,
        sourceReportType: source.reportType,
        mappingVersion: mappingProfile.version,
        rowNumber: rec.rowNumber,
        record: validation.record,
      });

      if (persisted.outcome === 'IMPORTED') {
        stats.recordsImported += 1;
        if (persisted.unmatched) stats.recordsUnmatched += 1;
      } else if (persisted.outcome === 'DUPLICATE') {
        stats.recordsDuplicate += 1;
      }
    }
  }

  await prisma.processedAttachment.update({
    where: { id: attachmentRecord.id },
    data: { status: 'PROCESSED', failureCategory: null, errorSummary: null, nextRetryAt: null },
  });

  return stats;
}

/**
 * Execute an end-to-end synchronization run for a single ReportSource.
 */
export async function syncReportSource({
  applicationId,
  sourceId,
  triggerType = 'MANUAL',
  forceWhenDisabled = false,
  connectorFactory = createGmailConnector,
  extractor = extractDbfFromZip,
  sifCatalog = null,
}) {
  if (!forceWhenDisabled && !env.INGESTION_ENABLED) {
    throw new AppError(
      'Automated ingestion is disabled (INGESTION_ENABLED=false).',
      403,
      'INGESTION_DISABLED',
    );
  }

  const source = await prisma.reportSource.findFirst({
    where: { id: sourceId, applicationId },
    include: { gmailAccount: true, mappingProfile: true },
  });
  if (!source) throw new AppError('Report source not found.', 404, 'NOT_FOUND');
  if (!source.gmailAccount?.isActive && triggerType === 'SCHEDULED') {
    return null;
  }

  const job = await prisma.importJob.create({
    data: {
      applicationId,
      sourceId: source.id,
      triggerType,
      status: 'PROCESSING',
      startedAt: new Date(),
    },
  });

  const totals = {
    emailsScanned: 0,
    attachmentsDownloaded: 0,
    filesDecrypted: 0,
    recordsExtracted: 0,
    validSifRecords: 0,
    recordsImported: 0,
    recordsDuplicate: 0,
    recordsExcludedMf: 0,
    recordsQuarantined: 0,
    recordsUnmatched: 0,
  };

  try {
    const secret = decrypt(source.gmailAccount.credentialEncrypted);
    const connector = connectorFactory({
      authMethod: source.gmailAccount.authMethod,
      gmailAddress: source.gmailAccount.gmailAddress,
      secret,
    });

    const fetched = await connector.fetchMatchingMessages({
      authorizedSenders: source.authorizedSenders,
      subjectPattern: source.subjectPattern,
      attachmentPattern: source.attachmentPattern,
      lastUidValidity: source.lastUidValidity,
      lastProcessedUid: source.lastProcessedUid,
      sinceDate: source.historicalStartDate,
      maxAttachmentBytes: env.INGESTION_MAX_ATTACHMENT_BYTES,
    });

    totals.emailsScanned = fetched.scannedCount || 0;
    let hasFailure = false;
    let firstFailureCategory = null;
    let firstErrorSummary = null;

    for (const msg of fetched.messages || []) {
      const emailRecord = await prisma.processedEmail.upsert({
        where: {
          sourceId_mailbox_uidValidity_emailUid: {
            sourceId: source.id,
            mailbox: 'INBOX',
            uidValidity: msg.uidValidity,
            emailUid: msg.uid,
          },
        },
        update: {},
        create: {
          sourceId: source.id,
          jobId: job.id,
          mailbox: 'INBOX',
          uidValidity: msg.uidValidity,
          emailUid: msg.uid,
          messageId: msg.messageId,
          senderEmail: msg.senderEmail,
          emailSubject: msg.subject?.slice(0, 490) || null,
          receivedAt: msg.receivedAt,
          status: 'PROCESSED',
        },
      });

      for (const att of msg.attachments || []) {
        if (att.oversized || !att.buffer) {
          hasFailure = true;
          firstFailureCategory ||= 'ATTACHMENT_OVERSIZED';
          firstErrorSummary ||= `Attachment '${att.filename}' exceeded size limit.`;
          continue;
        }
        totals.attachmentsDownloaded += 1;
        const sha256Hash = crypto.createHash('sha256').update(att.buffer).digest('hex');

        const existingAtt = await prisma.processedAttachment.findUnique({
          where: {
            sourceId_sha256Hash: { sourceId: source.id, sha256Hash },
          },
        });

        if (existingAtt && existingAtt.status === 'PROCESSED') {
          totals.recordsDuplicate += 1;
          continue;
        }

        const attRecord =
          existingAtt ||
          (await prisma.processedAttachment.create({
            data: {
              sourceId: source.id,
              processedEmailId: emailRecord.id,
              jobId: job.id,
              mimePartId: att.partId,
              attachmentFilename: att.filename,
              sha256Hash,
              byteSize: att.byteSize,
              status: 'DOWNLOADED',
            },
          }));

        const res = await processAttachmentBuffer({
          source,
          attachmentRecord: attRecord,
          zipBuffer: att.buffer,
          jobId: job.id,
          extractor,
          sifCatalog,
        });

        totals.filesDecrypted += res.filesDecrypted;
        totals.recordsExtracted += res.recordsExtracted;
        totals.validSifRecords += res.validSifRecords;
        totals.recordsImported += res.recordsImported;
        totals.recordsDuplicate += res.recordsDuplicate;
        totals.recordsExcludedMf += res.recordsExcludedMf;
        totals.recordsQuarantined += res.recordsQuarantined;
        totals.recordsUnmatched += res.recordsUnmatched;

        if (!res.ok) {
          hasFailure = true;
          firstFailureCategory ||= res.failureCategory;
          firstErrorSummary ||= res.errorSummary;
        }
      }
    }

    const now = new Date();
    await prisma.reportSource.update({
      where: { id: source.id },
      data: {
        lastSyncedAt: now,
        lastUidValidity: fetched.uidValidity || source.lastUidValidity,
        lastProcessedUid: fetched.highestUid || source.lastProcessedUid,
      },
    });
    await prisma.gmailAccount.update({
      where: { id: source.gmailAccount.id },
      data: { connectionStatus: 'CONNECTED', lastSyncedAt: now, lastErrorSummary: null },
    });

    return prisma.importJob.update({
      where: { id: job.id },
      data: {
        ...totals,
        status: hasFailure ? 'PARTIAL' : 'COMPLETED',
        failureCategory: firstFailureCategory,
        errorSummary: firstErrorSummary ? String(firstErrorSummary).slice(0, 480) : null,
        completedAt: now,
      },
    });
  } catch (err) {
    const msg = String(err?.message || 'Synchronization failed').slice(0, 480);
    return prisma.importJob.update({
      where: { id: job.id },
      data: {
        ...totals,
        status: 'FAILED',
        failureCategory: err?.errorCode || 'SYNC_FAILED',
        errorSummary: msg,
        completedAt: new Date(),
      },
    });
  }
}

export async function getIngestionDashboard(applicationId) {
  const [
    activeGmailAccounts,
    activeReportSources,
    lastJob,
    agg,
    quarantinedCount,
    unmatchedCount,
    failedJobs,
  ] = await Promise.all([
    prisma.gmailAccount.count({ where: { applicationId, isActive: true } }),
    prisma.reportSource.count({ where: { applicationId, isActive: true } }),
    prisma.importJob.findFirst({
      where: { applicationId, status: { in: ['COMPLETED', 'PARTIAL'] } },
      orderBy: { completedAt: 'desc' },
      select: { completedAt: true },
    }),
    prisma.importJob.aggregate({
      where: { applicationId },
      _sum: {
        emailsScanned: true,
        attachmentsDownloaded: true,
        filesDecrypted: true,
        recordsExtracted: true,
        validSifRecords: true,
        recordsImported: true,
        recordsDuplicate: true,
        recordsExcludedMf: true,
        recordsQuarantined: true,
      },
    }),
    prisma.quarantinedRecord.count({ where: { applicationId, resolutionStatus: 'OPEN' } }),
    prisma.investmentFolio.count({ where: { applicationId, userId: null } }),
    prisma.importJob.count({ where: { applicationId, status: 'FAILED' } }),
  ]);

  return {
    ingestionEnabled: env.INGESTION_ENABLED,
    schedulerEnabled: env.INGESTION_SCHEDULER_ENABLED,
    activeGmailAccounts,
    activeReportSources,
    lastSuccessfulSyncAt: lastJob?.completedAt || null,
    emailsProcessed: agg._sum.emailsScanned || 0,
    attachmentsDownloaded: agg._sum.attachmentsDownloaded || 0,
    filesDecrypted: agg._sum.filesDecrypted || 0,
    recordsExtracted: agg._sum.recordsExtracted || 0,
    validSifRecords: agg._sum.validSifRecords || 0,
    importedRecords: agg._sum.recordsImported || 0,
    duplicateRecords: agg._sum.recordsDuplicate || 0,
    excludedMutualFundRecords: agg._sum.recordsExcludedMf || 0,
    quarantinedRecords: quarantinedCount,
    unmatchedInvestorCount: unmatchedCount,
    failedImportJobs: failedJobs,
  };
}

export async function listImportJobs({ applicationId, page = 1, limit = 25, status }) {
  const where = { applicationId, ...(status ? { status } : {}) };
  const [totalRecords, rows] = await Promise.all([
    prisma.importJob.count({ where }),
    prisma.importJob.findMany({
      where,
      include: { source: { select: { sourceName: true, providerName: true, reportType: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);
  return {
    data: rows,
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

export async function listSanitizedErrors({ applicationId, page = 1, limit = 25 }) {
  const [attachments, quarantine] = await Promise.all([
    prisma.processedAttachment.findMany({
      where: {
        source: { applicationId },
        status: { in: ['DECRYPT_FAILED', 'PARSE_FAILED'] },
      },
      include: { source: { select: { sourceName: true, providerName: true } } },
      orderBy: { updatedAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.quarantinedRecord.findMany({
      where: { applicationId, resolutionStatus: 'OPEN' },
      select: {
        id: true,
        rowNumber: true,
        internalFilename: true,
        failureStage: true,
        validationErrors: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return { attachmentErrors: attachments, quarantinedSummary: quarantine };
}
