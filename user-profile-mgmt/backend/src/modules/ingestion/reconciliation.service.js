import { prisma } from '../../config/database.js';
import { encrypt, hmac } from '../../security/encryption.js';
import { hasPendingErasure } from '../../security/clientAccess.js';
import { normalizePan } from '../../utils/normalizers.js';

/**
 * Quarantine an invalid, unmapped, or unknown-scheme record with encrypted raw payload.
 */
export async function quarantineRecord({
  applicationId,
  attachmentId,
  jobId = null,
  rowNumber,
  internalFilename,
  failureStage,
  rawPayload,
  validationErrors,
}) {
  return prisma.quarantinedRecord.create({
    data: {
      applicationId,
      attachmentId,
      jobId,
      rowNumber,
      internalFilename,
      failureStage,
      rawPayloadEncrypted: encrypt(JSON.stringify(rawPayload ?? {})),
      validationErrors,
      resolutionStatus: 'OPEN',
    },
  });
}

/**
 * Resolve candidate UPM user by PAN HMAC lookup.
 * PAN matching alone is NEVER treated as verified ownership: ownershipVerified stays false
 * until explicit KYC/ownership verification is recorded.
 */
export async function resolveCandidateInvestor({ applicationId, pan }) {
  const normalizedPan = normalizePan(pan);
  const panHash = hmac(normalizedPan);

  const profile = await prisma.userProfile.findUnique({
    where: { panLookupHash: panHash },
    include: {
      user: {
        include: {
          userRoles: {
            where: { applicationId },
            include: { role: true },
          },
        },
      },
    },
  });

  if (!profile?.user) {
    return { matched: false, userId: null, ownershipVerified: false, panHash, normalizedPan };
  }

  const isClient = profile.user.userRoles.some((ur) => ur.role.roleCode === 'CLIENT');
  if (!isClient || (await hasPendingErasure(prisma, profile.user.id, applicationId))) {
    return { matched: false, userId: null, ownershipVerified: false, panHash, normalizedPan };
  }

  return {
    matched: true,
    userId: profile.user.id,
    // UPM registration only verifies email OTP + PAN format, not PAN ownership.
    // Ownership remains unverified until an explicit KYC/ownership gate confirms it.
    ownershipVerified: false,
    panHash,
    normalizedPan,
  };
}

/**
 * Atomically persist a validated SIF transaction and its folio.
 * Prevents duplicates by (folioId, sourceProvider, sourceTxnRef, txnStatus)
 * while allowing reversals and status transitions.
 */
export async function persistValidatedTransaction({
  applicationId,
  attachmentId,
  sourceProvider,
  sourceReportType,
  mappingVersion = 1,
  rowNumber,
  record,
}) {
  const candidate = await resolveCandidateInvestor({
    applicationId,
    pan: record.investor_pan,
  });

  return prisma.$transaction(async (tx) => {
    const folio = await tx.investmentFolio.upsert({
      where: {
        applicationId_amcCode_folioNumber_panLookupHash: {
          applicationId,
          amcCode: record.amc_code,
          folioNumber: record.folio_number,
          panLookupHash: candidate.panHash,
        },
      },
      update: {
        lastSyncedAt: new Date(),
        ...(candidate.userId ? { userId: candidate.userId } : {}),
        ...(record.investor_name ? { investorName: record.investor_name } : {}),
      },
      create: {
        applicationId,
        userId: candidate.userId,
        ownershipVerified: false,
        panLookupHash: candidate.panHash,
        panEncrypted: encrypt(candidate.normalizedPan),
        panLastFour: candidate.normalizedPan.slice(-4),
        investorName: record.investor_name || null,
        folioNumber: record.folio_number,
        amcCode: record.amc_code,
        amcName: record.amc_name,
        isSif: true,
        lastSyncedAt: new Date(),
      },
    });

    const existing = await tx.investmentTransaction.findUnique({
      where: {
        folioId_sourceProvider_sourceTxnRef_txnStatus: {
          folioId: folio.id,
          sourceProvider,
          sourceTxnRef: record.transaction_reference,
          txnStatus: record.transaction_status,
        },
      },
      select: { id: true },
    });

    if (existing) {
      return {
        outcome: 'DUPLICATE',
        unmatched: !candidate.matched,
        folioId: folio.id,
        transactionId: existing.id,
      };
    }

    let reversesTxnId = null;
    if (record.isReversal && record.reversal_reference) {
      const original = await tx.investmentTransaction.findFirst({
        where: {
          folioId: folio.id,
          sourceProvider,
          sourceTxnRef: record.reversal_reference,
        },
        select: { id: true },
      });
      reversesTxnId = original?.id || null;
    }

    const created = await tx.investmentTransaction.create({
      data: {
        applicationId,
        folioId: folio.id,
        attachmentId,
        sourceProvider,
        sourceReportType,
        sourceTxnRef: record.transaction_reference,
        sourceRecordNumber: rowNumber,
        mappingVersion,
        schemeCode: record.scheme_code,
        schemeName: record.scheme_name,
        strategyCode: record.strategy_code || null,
        isin: record.isin || null,
        investmentCategory: 'SIF',
        txnType: record.transaction_type,
        txnDate: new Date(`${record.transaction_date}T00:00:00.000Z`),
        postingDate: record.posting_date
          ? new Date(`${record.posting_date}T00:00:00.000Z`)
          : null,
        amount: record.amount,
        units: record.units,
        nav: record.nav,
        txnStatus: record.transaction_status,
        isReversal: record.isReversal,
        reversalReference: record.reversal_reference || null,
        reversesTxnId,
      },
    });

    return {
      outcome: 'IMPORTED',
      unmatched: !candidate.matched,
      folioId: folio.id,
      transactionId: created.id,
    };
  });
}

/**
 * Link previously unmatched folios when a user later registers with a matching PAN.
 * Keeps ownershipVerified=false until explicit ownership verification completes.
 */
export async function linkUnmatchedFoliosForUser({ applicationId, userId, panLookupHash }) {
  if (!panLookupHash) return { count: 0 };
  return prisma.investmentFolio.updateMany({
    where: {
      applicationId,
      userId: null,
      panLookupHash,
    },
    data: {
      userId,
      ownershipVerified: false,
    },
  });
}
