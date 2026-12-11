import Decimal from 'decimal.js';
import { prisma } from '../../config/database.js';
import { getIngestionDashboard, listImportJobs } from '../ingestion/ingestion.service.js';

/**
 * Security invariant:
 * Client investment APIs MUST strictly filter by:
 *   userId === authenticated userId AND ownershipVerified === true
 * PAN matching alone never unlocks investment visibility.
 */
function verifiedFolioWhere(userId, applicationId) {
  return {
    applicationId,
    userId,
    ownershipVerified: true,
    isSif: true,
  };
}

export async function getClientInvestmentsSummary({ userId, applicationId }) {
  const folios = await prisma.investmentFolio.findMany({
    where: verifiedFolioWhere(userId, applicationId),
    select: {
      id: true,
      folioNumber: true,
      amcCode: true,
      amcName: true,
      lastSyncedAt: true,
    },
  });

  if (folios.length === 0) {
    return {
      hasVerifiedInvestments: false,
      folioCount: 0,
      amcCount: 0,
      schemeCount: 0,
      transactionCount: 0,
      netInvestedAmount: '0.00',
      lastSyncedAt: null,
      amcBreakdown: [],
      schemeBreakdown: [],
      dataNotice:
        'Investment records shown are derived from verified SIF transaction statements and may not represent complete live holdings or valuation.',
    };
  }

  const folioIds = folios.map((f) => f.id);
  const txns = await prisma.investmentTransaction.findMany({
    where: {
      applicationId,
      folioId: { in: folioIds },
      investmentCategory: 'SIF',
    },
    select: {
      folioId: true,
      schemeCode: true,
      schemeName: true,
      amount: true,
      units: true,
      txnDate: true,
      folio: { select: { amcCode: true, amcName: true } },
    },
  });

  let totalNet = new Decimal(0);
  const amcMap = new Map();
  const schemeMap = new Map();
  let lastSyncedAt = null;

  for (const f of folios) {
    if (f.lastSyncedAt && (!lastSyncedAt || f.lastSyncedAt > lastSyncedAt)) {
      lastSyncedAt = f.lastSyncedAt;
    }
  }

  for (const t of txns) {
    const amt = new Decimal(t.amount.toString());
    const units = new Decimal(t.units.toString());
    totalNet = totalNet.plus(amt);

    const amcKey = t.folio.amcCode;
    const amcEntry = amcMap.get(amcKey) || {
      amcCode: t.folio.amcCode,
      amcName: t.folio.amcName,
      transactionCount: 0,
      netAmount: new Decimal(0),
    };
    amcEntry.transactionCount += 1;
    amcEntry.netAmount = amcEntry.netAmount.plus(amt);
    amcMap.set(amcKey, amcEntry);

    const schemeKey = `${t.folio.amcCode}:${t.schemeCode}`;
    const schemeEntry = schemeMap.get(schemeKey) || {
      amcCode: t.folio.amcCode,
      amcName: t.folio.amcName,
      schemeCode: t.schemeCode,
      schemeName: t.schemeName,
      transactionCount: 0,
      netAmount: new Decimal(0),
      netUnits: new Decimal(0),
    };
    schemeEntry.transactionCount += 1;
    schemeEntry.netAmount = schemeEntry.netAmount.plus(amt);
    schemeEntry.netUnits = schemeEntry.netUnits.plus(units);
    schemeMap.set(schemeKey, schemeEntry);
  }

  return {
    hasVerifiedInvestments: true,
    folioCount: folios.length,
    amcCount: new Set(folios.map((f) => f.amcCode)).size,
    schemeCount: schemeMap.size,
    transactionCount: txns.length,
    netInvestedAmount: totalNet.toFixed(2),
    lastSyncedAt,
    amcBreakdown: Array.from(amcMap.values()).map((a) => ({
      ...a,
      netAmount: a.netAmount.toFixed(2),
    })),
    schemeBreakdown: Array.from(schemeMap.values()).map((s) => ({
      ...s,
      netAmount: s.netAmount.toFixed(2),
      netUnits: s.netUnits.toFixed(4),
    })),
    dataNotice:
      'Investment records shown are derived from verified SIF transaction statements and may not represent complete live holdings or valuation.',
  };
}

export async function listClientFolios({ userId, applicationId }) {
  const folios = await prisma.investmentFolio.findMany({
    where: verifiedFolioWhere(userId, applicationId),
    select: {
      id: true,
      folioNumber: true,
      amcCode: true,
      amcName: true,
      panLastFour: true,
      lastSyncedAt: true,
      _count: { select: { transactions: true } },
    },
    orderBy: [{ amcName: 'asc' }, { folioNumber: 'asc' }],
  });

  return folios.map((f) => ({
    id: f.id,
    folioNumber: f.folioNumber,
    amcCode: f.amcCode,
    amcName: f.amcName,
    panLastFour: f.panLastFour,
    transactionCount: f._count.transactions,
    lastSyncedAt: f.lastSyncedAt,
  }));
}

export async function listClientTransactions({
  userId,
  applicationId,
  page = 1,
  limit = 25,
  amcCode,
  schemeCode,
  folioId,
  txnType,
  fromDate,
  toDate,
  sortOrder = 'desc',
}) {
  const where = {
    applicationId,
    investmentCategory: 'SIF',
    folio: {
      userId,
      ownershipVerified: true,
      isSif: true,
      ...(amcCode ? { amcCode } : {}),
    },
    ...(folioId ? { folioId } : {}),
    ...(schemeCode ? { schemeCode } : {}),
    ...(txnType ? { txnType } : {}),
    ...(fromDate || toDate
      ? {
          txnDate: {
            ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
            ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
          },
        }
      : {}),
  };

  const [totalRecords, rows] = await Promise.all([
    prisma.investmentTransaction.count({ where }),
    prisma.investmentTransaction.findMany({
      where,
      select: {
        id: true,
        folioId: true,
        sourceTxnRef: true,
        schemeCode: true,
        schemeName: true,
        strategyCode: true,
        isin: true,
        txnType: true,
        txnDate: true,
        postingDate: true,
        amount: true,
        units: true,
        nav: true,
        txnStatus: true,
        isReversal: true,
        folio: {
          select: {
            folioNumber: true,
            amcCode: true,
            amcName: true,
          },
        },
      },
      orderBy: [{ txnDate: sortOrder }, { createdAt: sortOrder }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: rows.map((r) => ({
      id: r.id,
      folioId: r.folioId,
      folioNumber: r.folio.folioNumber,
      amcCode: r.folio.amcCode,
      amcName: r.folio.amcName,
      sourceTxnRef: r.sourceTxnRef,
      schemeCode: r.schemeCode,
      schemeName: r.schemeName,
      strategyCode: r.strategyCode,
      isin: r.isin,
      txnType: r.txnType,
      txnDate: r.txnDate,
      postingDate: r.postingDate,
      amount: r.amount.toString(),
      units: r.units.toString(),
      nav: r.nav ? r.nav.toString() : null,
      txnStatus: r.txnStatus,
      isReversal: r.isReversal,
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
 * Sanitized VB Admin investment import status summary.
 * Exposes operational counts only — never credentials, raw DBF rows, or unmatched PANs.
 */
export async function getVbImportSummary(applicationId) {
  const dash = await getIngestionDashboard(applicationId);
  return {
    activeReportSources: dash.activeReportSources,
    lastSuccessfulSyncAt: dash.lastSuccessfulSyncAt,
    importedRecords: dash.importedRecords,
    duplicateRecords: dash.duplicateRecords,
    quarantinedRecords: dash.quarantinedRecords,
    unmatchedInvestorCount: dash.unmatchedInvestorCount,
    failedImportJobs: dash.failedImportJobs,
  };
}

export async function getVbImportJobs({ applicationId, page = 1, limit = 25 }) {
  const result = await listImportJobs({ applicationId, page, limit });
  return {
    data: result.data.map((j) => ({
      id: j.id,
      sourceName: j.source?.sourceName || null,
      providerName: j.source?.providerName || null,
      reportType: j.source?.reportType || null,
      triggerType: j.triggerType,
      status: j.status,
      emailsScanned: j.emailsScanned,
      attachmentsDownloaded: j.attachmentsDownloaded,
      recordsExtracted: j.recordsExtracted,
      validSifRecords: j.validSifRecords,
      recordsImported: j.recordsImported,
      recordsDuplicate: j.recordsDuplicate,
      recordsExcludedMf: j.recordsExcludedMf,
      recordsQuarantined: j.recordsQuarantined,
      recordsUnmatched: j.recordsUnmatched,
      failureCategory: j.failureCategory,
      startedAt: j.startedAt,
      completedAt: j.completedAt,
    })),
    pagination: result.pagination,
  };
}
